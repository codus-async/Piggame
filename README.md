# Pig Game

A polished Pig dice game built with React, TypeScript, Vite, Tailwind CSS v4 and shadcn/ui primitives, with an optional live multiplayer backend on Cloudflare Workers and SQLite-backed Durable Objects.

Local two-player and vs-AI modes are fully offline. Online rooms share the same pure rules engine with the Worker, which is authoritative for dice, turns, Snake Eyes, Doubles, wins, settings locks and rematch starts.

## Features

- **Classic Pig rules** — first to 50 / 100 / 150 / 200; one or two dice; rolling a 1 busts the turn; Snake Eyes (`1 + 1` with two dice) wipes the player's entire bank; optional Doubles ×2 bonus.
- **Modes** — local two-player, vs AI (Easy / Medium / Hard), and online rooms for two players.
- **Turn timer** — off or 15 / 30 / 45 / 60 seconds; local auto-holds/skips on expiry, online uses server deadlines and Durable Object alarms.
- **Undo** — once per turn for safe rolls in local/AI play (not available online).
- **Interface** - seamless split board with centered floating 3D dice (Three.js with SVG fallback), Roll/Hold/Undo controls, inline editable names, Web Audio sound effects, confetti, light/dark themes, and four accents (Rose, Zinc, Blue, Emerald). The 3D stage adds a thick lit tabletop and beveled felt tray, glossy rounded dice with raised pips, soft contact shadows, layered studio lighting, and subtle pointer parallax. Rolls run on a real `cannon-es` rigid-body simulation: flicking the dice launches them in that direction and they bounce off the felt, tray walls and each other before a short guided landing onto the authoritative faces.
- **Activity dialog** — turn history, match + lifetime stats, and rules in one tabbed dialog.
- **Persistence** — local game state, preferences, history and stats survive refresh via `localStorage` (with migrations from older saved versions).
- **Keyboard shortcuts** — `R` roll, `Space` hold, `U` undo, `N` new game, `S` settings, `M` mute, `Esc` close overlays (plus `H`/`Enter` where applicable).
- **Online** — 5-character room codes, `?room=CODE` share links, anonymous per-tab guest IDs, reconnect after refresh, online/offline presence, rematch voting and automatic expiry of abandoned rooms.

## Quick start

Requires Node.js 20+ and npm.

```bash
npm install

# Offline frontend only (local + vs AI)
npm run dev            # http://localhost:5173

# Full stack locally: builds dist/ then serves app + Worker API on :8787
npm run worker:dev     # http://localhost:8787
```

To test multiplayer locally, run `npm run worker:dev` and open `http://localhost:8787` in two tabs. Create a room in the first tab, then open the invite link or **Open in new tab** in the second tab (it joins with a fresh guest identity).

When using `npm run dev` on `:5173`, Vite proxies `/api` (HTTP + WebSocket) to a Worker running on `:8787`; start `npm run worker:dev` (or `npm run worker:serve` after a build) in another terminal for online play. If creating a room reports HTTP 502, the Worker is not running on `:8787`.

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Vite dev server on port 5173. |
| `npm run build` | Typecheck (`tsc -b`) and build static assets to `dist/`. |
| `npm run preview` | Preview the production Vite build. |
| `npm run typecheck` | TypeScript project references for app, node and worker. |
| `npm run test:unit` | Unit tests for engine, AI, local game, storage and protocol. |
| `npm run test:worker` | Worker/Durable Object tests in workerd via `@cloudflare/vitest-plugin`. |
| `npm test` | Both test suites. |
| `npm run worker:dev` | Build, then run `wrangler dev --port 8787`. |
| `npm run worker:serve` | Run Wrangler on port 8787 without rebuilding. |
| `npm run deploy` | Build, then `wrangler deploy` to Cloudflare. |

## Deployment

1. Authenticate Wrangler once with `npx wrangler login` (or provide `CLOUDFLARE_API_TOKEN`).
2. Run `npm run deploy`.
3. Open the deployed `*.workers.dev` URL and create a room.

`wrangler.jsonc` configures the Worker, the `dist/` static assets with SPA fallback, and the `ROOMS` SQLite Durable Object binding. No secrets or extra bindings are required.

### Frontend on Vercel (separate origins)

The frontend defaults to same-origin `/api` calls. To keep the frontend on Vercel and run only the Worker on Cloudflare:

1. Deploy the Worker with `npm run deploy` and note its URL, e.g. `https://pig-game.<your-subdomain>.workers.dev`.
2. In the Vercel project, add the build-time environment variable `VITE_API_BASE_URL` set to that Worker URL (for Production, and Preview if desired), then redeploy the frontend. Vite bakes this into the bundle; `roomSocketUrl` automatically uses `wss://`.
3. In `wrangler.jsonc`, make sure `vars.ALLOWED_ORIGINS` includes the Vercel origin(s), for example `https://piggame-bice.vercel.app` (comma-separated; localhost origins are already listed for local development). Redeploy the Worker after changing it. Use `*` to allow any origin (the API is anonymous and does not use cookies).
4. Invite links are generated from the current page URL, so on Vercel they point back to the Vercel frontend while API and WebSocket traffic go to the Worker.

### Online responsiveness on slower devices

- Roll/Hold are optimistic in the browser: dice start tumbling and the roll sound plays immediately, while the Worker remains authoritative for the result. No extra click is needed when the result arrives.
- The Online room lobby shows the measured WebSocket round-trip latency. A phone on another network can have noticeably higher latency than two tabs on the same laptop; this readout helps distinguish network distance from UI delay.
- The client pings every 20 seconds, refreshes its clock offset from the pong midpoint, and probes on focus/visibility changes. If a mobile socket goes stale after sleep, it reconnects automatically.
- The server broadcasts each action before waiting on alarm storage, and skips redundant alarm writes when no turn timer is enabled. Timers only re-render when the visible second changes.
- UI rendering is tuned for slower phones: Web Audio is warmed after the first gesture and created on a later task so it never blocks the tap; the Three.js dice chunk is loaded lazily and only renders while tumbling, settling or easing pointer parallax (static frames render on demand, DPR capped at 2, and the shadow map and studio environment are only drawn during those animation frames); the SVG fallback keeps static CSS shadows instead of animated filters; progress bars animate with `transform: scaleX`; confetti limits DPR/particle count; and Settings/dialogs use lightweight native controls and only mount their content when open.
- The 3D dice scene falls back to SVG when WebGL is unavailable or `prefers-reduced-motion` is set, and follows theme/accent changes through the existing CSS variables.
- Opening a dialog from touch/pointer skips synchronous focus movement (keyboard opens still move focus into the dialog), so the tap returns before an extra focus/layout pass; dialog transitions use cheap opacity/transform keyframes without blur filters.

## Architecture

```text
shared/
  types.ts        Shared game types and config unions
  engine.ts       Pure Pig rules, dice generation, config/name helpers
  protocol.ts     Wire messages, snapshot type, validators, room codes
src/
  App.tsx         Board orchestration for local/AI/online modes
  components/     Board, 3D dice stage, dialogs, settings, activity, victory, confetti
  three/
    dicePhysics.ts  Cannon-es rigid-body roll: flick launch, impacts, guided landing
    diceScene.ts    Imperative Three.js dice tray: physics sync, theme, dispose
  hooks/
    usePigGame.ts   Offline local/AI state machine + persistence + timers
    useOnlineGame.ts WebSocket session, reconnect, pending actions, clock sync
  lib/
    ai.ts, localGame.ts, storage.ts, audio.ts, confetti.ts, feedback.ts
    diceRoll.ts     Shared roll timing and flick direction types
    online/       Room HTTP client, guest identity, URL/clipboard helpers
worker/
  index.ts        Worker fetch handler: /api/health, /api/rooms, socket proxy
  room.ts         RoomDurableObject: SQLite state, WebSockets, alarms, rules
tests/
  unit/           Engine, AI, local game, storage, protocol, dice physics
  worker/         End-to-end Worker + Durable Object tests in workerd
specs/            One Markdown specification per implementation task
```

### Multiplayer design

- Each room is a single Durable Object addressed by `idFromName(CODE)`, with all room state stored as one JSON row in SQLite.
- Sockets use the WebSocket Hibernation API; presence is derived from live sockets and guest IDs are bound to seats 0/1 via socket attachments.
- The Worker exposes `POST /api/rooms` to allocate a room code and `GET /api/rooms/:code/socket` for WebSocket upgrades; the DO sends `welcome`, broadcasts `state` snapshots with monotonically increasing revisions, and returns correlated errors.
- Turn deadlines (`turnEndsAt`) are computed on the server and enforced by a single Durable Object alarm that also handles the 30-minute waiting expiry, 10-minute empty-room expiry and 24-hour hard expiry.
- Reconnecting with the same guest ID resumes the same seat; a newer connection for a seat replaces the older socket with close code `4001`.
- See `specs/07`–`specs/11` for the full backend, protocol and verification details.

## Testing

```bash
npm test
```

- Unit tests cover rules, Snake Eyes/Doubles/busts/wins, AI policy, local reducer/timer/undo/stats, storage migration and protocol validation.
- Worker tests run inside workerd with a real SQLite Durable Object and WebSocket upgrades, covering creation, joining, authoritative actions, settings locks, reconnects/replacements, presence, timers/timeouts, rematch voting and room expiry.

## Specs

Implementation notes live in `specs/`:

1. `01-project-foundation.md`
2. `02-shared-game-engine.md`
3. `03-offline-game-hook.md`
4. `04-game-board-and-ui.md`
5. `05-settings-activity-and-feedback.md`
6. `06-phase-1-verification.md`
7. `07-worker-and-room-durable-object.md`
8. `08-authoritative-multiplayer-protocol.md`
9. `09-reconnect-presence-timers-and-expiry.md`
10. `10-online-ui-and-rematch.md`
11. `11-phase-2-verification-and-deploy.md`
