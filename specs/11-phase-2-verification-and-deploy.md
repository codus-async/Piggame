# 11 — Phase 2 Verification and Deploy

## Goal

Prove the full offline + online application is type-safe, tested, buildable, runnable locally in two tabs and deployable to Cloudflare.

## Commands

| Command | Purpose |
| --- | --- |
| `npm install` | Install dependencies. |
| `npm run dev` | Vite dev server on `http://localhost:5173`, proxying `/api` (HTTP + WebSocket) to `127.0.0.1:8787`. Offline modes work without the Worker. |
| `npm run worker:dev` | Build the frontend (`npm run build`) then start Wrangler on `http://localhost:8787` serving `dist/` and the Worker API. |
| `npm run worker:serve` | Start Wrangler without rebuilding (fast Worker iteration). |
| `npm run typecheck` | `tsc -b` across app, node and worker projects. |
| `npm run test:unit` | Vitest unit suite (`vitest.config.ts`). |
| `npm run test:worker` | Worker suite (`vitest.worker.config.ts`, Cloudflare Vitest plugin with real workerd, DO and WebSockets). |
| `npm test` | Both suites. |
| `npm run build` | Typecheck + Vite production build to `dist/`. |
| `npm run deploy` | Build + `wrangler deploy`. Requires a Cloudflare account and `npx wrangler login` (or `CLOUDFLARE_API_TOKEN`). |

## Automated verification checklist

1. `npm run typecheck` passes with no errors.
2. `npm run test:unit` — 6 files, 54 tests passing:
   - `engine.test.ts`, `ai.test.ts`, `localGame.test.ts`, `storage.test.ts`, `protocol.test.ts`, `onlineEndpoints.test.ts`.
3. `npm run test:worker` — `tests/worker/room.test.ts` (10 tests) covering:
   - health endpoint, room creation validation, non-upgrade and invalid-code socket requests, unknown API routes;
   - create → join → start flow, host settings before the first roll, non-host `NOT_HOST`, settings lock after the first roll, out-of-turn `NOT_YOUR_TURN` with `requestId`, server-generated dice, `NOTHING_TO_HOLD`, malformed messages;
   - same-name guest disambiguation (`Player 2`) and explicit rename;
   - rename sanitization, presence drop/recovery, reconnect by guest ID, duplicate replacement close `4001`, room-full close `4003`, protocol mismatch fatal error;
   - server timer deadlines, rematch vote rejection before finish, DO alarm timeout auto-hold/win and skip, rematch voting and round 2 reset;
   - waiting-room expiry (30 min) with fatal `ROOM_EXPIRED` / close `4004` then `ROOM_NOT_FOUND` / `4002`, empty-room expiry (10 min), and synchronous expiry at `hello`.
4. `npm run build` emits `dist/index.html`, hashed CSS and hashed JS with no legacy asset references.
5. `npx wrangler deploy --dry-run --outdir .wrangler/dry-run` bundles the Worker and assets successfully (no Cloudflare account needed).
6. Legacy `script.js`, `style.css`, and `dice-*.png` are removed; only the React implementation remains.

## Manual two-tab test (`npm run worker:dev`)

1. Open `http://localhost:8787` in a normal browser window. Confirm the local board renders, Roll works, Settings changes theme/accent, and Activity → Stats/Rules opens.
2. Open Settings → Online. Enter a name and click **Create room**. Confirm a 5-character code, "Waiting for an opponent…" status, invite link containing `?room=CODE`, and **Open in new tab**.
3. Open the invite link (or **Open in new tab**) in a second tab. Confirm it auto-joins, the room starts, the guest panel shows `Player 2` when the same browser name is reused, both tabs show presence, and only the active seat can Roll.
4. Roll as host. Confirm the guest's Roll is disabled; if the turn is kept, Hold passes the turn and the guest's Roll becomes enabled. Confirm Undo is hidden in both tabs.
5. Open Settings as host after the first roll: gameplay controls are disabled with "Settings lock after the first roll". As guest, settings were never editable.
6. Refresh the guest tab. Confirm it reconnects to the same seat and board state and the host sees the guest presence dot return.
7. Leave from the host header icon → confirm. Confirm the URL no longer has `room=`, local play resumes and Roll is enabled.
8. Visit `/?room=ZZZZZ` and confirm the "no longer exists" alert appears and the URL is cleaned.
9. (Optional) Enable the timer, let a turn expire, and confirm the server auto-holds/skips and the next player's deadline starts. Finish a game and confirm both tabs vote rematch before round 2 starts.
10. Check the browser console for zero errors during the flow.

## Deployment

1. Ensure `dist/` is current (`npm run build`; `npm run deploy` also builds).
2. Authenticate Wrangler once: `npx wrangler login` (or export `CLOUDFLARE_API_TOKEN`).
3. Run `npm run deploy`. Wrangler uploads the Worker, static assets, and applies the `v1` SQLite Durable Object migration.
4. Open the deployed `*.workers.dev` URL (or custom domain), create a room, and verify a second device/tab can join over `wss://`.
5. If the Worker name is changed, update `name` in `wrangler.jsonc`; room codes and Durable Object ids are scoped to that Worker.

### Separate frontend on Vercel

The repository's Vercel frontend (`https://piggame-bice.vercel.app`) can use a Cloudflare-hosted Worker instead of the Worker's bundled assets:

1. Deploy the Worker (`npm run deploy`) and record its `https://...workers.dev` URL.
2. Set `VITE_API_BASE_URL` to that URL in Vercel's environment variables and redeploy the frontend. Without this variable the frontend calls its own origin (`/api/rooms`), which returns 404/502 on Vercel.
3. Keep `ALLOWED_ORIGINS` in `wrangler.jsonc` in sync with the Vercel origin(s). It currently contains `https://piggame-bice.vercel.app` plus the local Vite origins. The Worker handles CORS preflight (`OPTIONS`) and echoes the allowed origin on API responses; WebSocket upgrades work cross-origin without CORS headers.
4. Verify from the Vercel URL: create a room, join from a second browser, and confirm the WebSocket URL is `wss://<worker-host>/api/rooms/<CODE>/socket` with no CORS errors in the console.
5. On a second physical device, open the invite link and check the online roll/hold feedback: the dice should start tumbling and sounds should play immediately while the authoritative result arrives; higher network latency only delays the result, not the input feedback. Also open Settings and Activity once to confirm menus render and close quickly, and confirm focus/Escape behavior.

## 3D dice checks

- With WebGL enabled, the `.pig-dice-canvas[data-ready="true"]` canvas fades in over the SVG slots; the SVG dice stay in the DOM (with their `Die showing N` labels) for accessibility and stop animating once hidden. In a reduced-motion or WebGL-less browser the canvas is not mounted and the SVG fallback stays visible.
- Roll locally and online: every throw (including an opponent's) launches a physics tumble, then lands onto the authoritative face value (`1`–`6`) with the same result shown in the DOM labels. A flick nudges the launch direction; one-die and two-dice configurations, bust tint, light/dark themes and accent changes should update the scene; idle frames should not keep a `requestAnimationFrame` loop running.
- After switching away from the board the renderer is disposed without console errors or lingering WebGL contexts.

## Notes

- The installed Wrangler prints an advisory banner recommending Cloudflare's `cf` CLI; the project scripts intentionally continue to use Wrangler, which is already configured and does not require switching CLIs.
- `.wrangler/` (local Durable Object state and dry-run output) and `dist/` are ignored by git.
- No secrets or environment variables are required; rooms are anonymous and identified only by 5-character codes plus per-tab guest IDs.
