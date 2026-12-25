# 07 — Worker and Room Durable Object

## Goal

Serve the built React app and a live multiplayer API from one Cloudflare Worker, with one SQLite-backed Durable Object per room holding all authoritative state.

## Cloudflare configuration (`wrangler.jsonc`)

- `name: "pig-game"`, `main: "worker/index.ts"`, `compatibility_date: "2026-12-17"`.
- Static assets: `directory: "./dist"`, `not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*"]` so client routes fall back to `index.html` while API and WebSocket traffic always reaches the Worker.
- Durable Object binding `ROOMS` → `RoomDurableObject`, migration `v1` with `new_sqlite_classes: ["RoomDurableObject"]` (SQLite storage backend).
- `ALLOWED_ORIGINS` var: comma-separated list of browser origins allowed to call `/api/*` cross-origin (for example a Vercel frontend). The Worker answers `OPTIONS` preflights with `204` and adds `Access-Control-Allow-Origin` / `Vary: Origin` to allowed origins; `*` allows any origin. WebSocket upgrades are not subject to CORS.
- `observability.enabled: true`.
- Local development uses `wrangler dev --port 8787`; the Vite dev server proxies `/api` (HTTP and WebSocket) to `http://127.0.0.1:8787`.

## Worker HTTP API (`worker/index.ts`)

All `/api/*` responses are JSON with `cache-control: no-store`.

| Route | Behaviour |
| --- | --- |
| `GET /api/health` | Returns `{ ok: true, service: "pig-game", now }`. |
| `POST /api/rooms` | Validates the body with `parseCreateRoomRequest` (`guestId`, `name`, full `GameConfig`), rejects bodies over 4 KiB, then tries up to 8 random room codes. |
| `GET /api/rooms/:code/socket` | Normalizes the 5-character code, requires `Upgrade: websocket`, and forwards the request to the room's Durable Object. |

Room codes use the 32-symbol alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no ambiguous `0/O`, `1/I/L`). Because 32 divides 256 evenly, `crypto.getRandomValues` bytes map uniformly. The Worker calls the Durable Object stub with `POST /init`; `201` succeeds, `409` means the code is already in use and another code is tried, and any other status returns a JSON error. If the code space cannot be allocated after 8 attempts the API returns `503`.

Error responses: `400` invalid room request / code, `426` WebSocket upgrade required, `404` unknown API route, `502`/`500`/`503` room service failures. The `ROOMS` binding uses `idFromName(code)` so every room code maps deterministically to one Durable Object.

## Room Durable Object (`worker/room.ts`)

### Storage

- A single SQLite table `room_state (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)` stores the entire `PersistedRoom` JSON document.
- The constructor creates the table if needed and loads the row synchronously, so in-memory state survives hibernation and restarts.
- Every mutation is persisted immediately with an `INSERT ... ON CONFLICT DO UPDATE` upsert before broadcasts and alarm scheduling.

`PersistedRoom` contains:

- `code`, `createdAt`, `expiresAt` (24 h hard limit), `round`, `revision`.
- `status`: `waiting | playing | finished`.
- `match`: the shared `MatchState` from `shared/engine.ts`.
- `seats`: two entries `{ guestId } | null` binding anonymous guest IDs to seats 0 and 1.
- `rematchVotes`: `[boolean, boolean]`.
- `turnEndsAt`: server timestamp or `null`.
- `emptySince`: server timestamp or `null` when no seats are connected.

### WebSocket hibernation

- The socket route accepts the upgrade with `WebSocketPair`, calls `ctx.acceptWebSocket(server, ["room"])`, and returns `101` with the client socket.
- Socket attachments store `{ guestId, seat, replaced }`. Messages are handled in `webSocketMessage`; closes in `webSocketClose`; errors are ignored safely.
- Presence is never stored in SQL; it is derived from live sockets returned by `ctx.getWebSockets("room")`, ignoring sockets that are not open, have no seat, or were marked `replaced`.
- A replacement or expired socket is marked `replaced` in its attachment and closed, so it no longer counts toward presence.

### Lifecycle helpers

- `scheduleAlarm` calls `ctx.storage.setAlarm(nextDeadline(room))` where the deadline is the earliest of:
  - hard expiry `expiresAt` (24 h),
  - waiting-room expiry `createdAt + 30 min` while `status === "waiting"`,
  - empty-room expiry `emptySince + 10 min`,
  - active turn deadline `turnEndsAt` when the timer is enabled.
- `alarm()` recomputes presence/`emptySince`, expires the room when any limit is reached, resolves an elapsed turn with `resolveTimeout`, broadcasts the new snapshot, and reschedules the next deadline.
- `expireRoom()` marks sockets replaced, sends a fatal `ROOM_EXPIRED` error, closes them with `4004`, deletes the SQL row and cancels the alarm.
- `handleInit` rejects an existing live room with `409`, replacing it only if it has already expired.

### Seat and name assignment

- `hello` binds the first unknown guest to the empty seat 1 when the room is waiting; this starts the match (`createMatch` with `emitStart: "matchStart"`), sets status `playing`, and starts the turn timer if enabled.
- Seat 0 is the host. On reconnect the stored player name is kept; `hello.name` is only used when a guest first claims seat 1.
- If the joining guest sends the host's name (common when two tabs in one browser share local storage), the server assigns `Player 2` so seats remain distinguishable until someone renames inline.
- A third guest, or an unknown guest joining a non-waiting/full room, receives fatal `ROOM_FULL` and close code `4003`.

## Acceptance criteria

- `POST /api/rooms` returns a valid unique 5-character code; malformed payloads return `400`.
- The built SPA is served from `dist/` with single-page fallback; unknown `/api/*` routes return JSON `404`.
- Room state survives Durable Object hibernation via SQLite; presence is derived from hibernatable WebSockets.
- `npx wrangler deploy --dry-run` bundles the Worker and assets without errors.

## Verification

Covered by `tests/worker/room.test.ts` and the Phase 2 checklist in spec 11.
