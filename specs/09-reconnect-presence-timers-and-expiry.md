# 09 — Reconnect, Presence, Timers and Expiry

## Goal

Make online rooms resilient to refreshes, tab duplication, temporary disconnects and abandoned sessions, with the server clock and Durable Object alarm as the only source of truth for turn deadlines and room lifetime.

## Guest identity and URLs

- `src/lib/online/guestId.ts` stores an anonymous guest ID in `sessionStorage` under `pig-guest-id` (with an in-memory fallback when storage is unavailable). `sessionStorage` survives refresh in the same tab but is not shared with a normally opened tab.
- A share link has the form `?room=CODE`. Loading it auto-joins the room after `useOnlineGame` mounts.
- The host's "Open in new tab" link adds `new=1`. On load, `useOnlineGame` calls `rotateGuestId()` before connecting so the new tab claims seat 1 instead of replacing the host's seat 0 connection.
- The room code is kept in the URL while connected (`history.replaceState`) and removed when leaving or when the session fails fatally. `new` is stripped after first use.

## Connection lifecycle (`src/hooks/useOnlineGame.ts`)

- Phases: `idle`, `connecting`, `connected`, `reconnecting`, `error`.
- Opening a socket sends `hello` with `PROTOCOL_VERSION`, current guest ID and display name. `welcome` sets the seat, snapshot, `clockOffsetMs = snapshot.serverNow - Date.now()`, and resets the reconnect attempt counter.
- Reconnectable closes (anything other than `4001`–`4004`) show "Connection lost — reconnecting…" and retry with delays `500, 1000, 2000, 4000, 5000` ms, then 5 s repeatedly. The room UI stays visible in `reconnecting` phase and local timers stay paused.
- Fatal closes map to user-facing errors and clean up the room URL:
  - `4001` — room opened in another tab; this tab disconnected.
  - `4002` — room no longer exists.
  - `4003` — room is full.
  - `4004` — room has expired.
- A fatal `error` message (for example `ROOM_EXPIRED`, `ROOM_FULL`, `BAD_PROTOCOL`) also transitions to `error` with that message.
- Leaving the room (header icon, dialog button, or victory dialog) closes the socket quietly, clears timers/pending state, resets to `idle`, removes `room` from the URL, and resumes local play.

## Reconnect and duplicate replacement

- The server binds a guest ID to a seat. Reconnecting with the same guest ID (for example after a page refresh) returns `welcome` for the same seat, with the stored player name, score, current turn, settings and round intact.
- If a seat already has a live socket when the same guest ID connects again, the older socket is marked replaced and closed with `4001`. The new socket receives `welcome`, and the room broadcasts the new presence/revision to the other seat. This lets the host recover after a crash or duplicated tab without creating a third player.
- A guest without a bound seat can only join while the room is `waiting` and seat 1 is empty; otherwise it receives fatal `ROOM_FULL` (`4003`).

## Presence

- `presence: [boolean, boolean]` is computed from live hibernatable WebSockets with a non-replaced seat attachment.
- On `hello`, the socket becomes present and `revision` increments; the other seat receives a `state` broadcast.
- On `webSocketClose`, the closing socket is excluded from presence; if no seated socket remains, `emptySince = Date.now()`. The room persists and broadcasts the updated presence. Local play is unaffected.
- The board shows a subtle presence dot on each player panel (`data-online`), and the room dialog lists each seat with `You`, `Host`, `Offline`, or `Waiting` tags.

## Server-authoritative turn timer

- When a room starts, after every roll/hold, after settings change, after timeout, and when a rematch starts, the server sets `turnEndsAt = now + timerDuration * 1000` if the timer is enabled and the game is active; otherwise `turnEndsAt = null`.
- The client derives the countdown from `turnEndsAt - (Date.now() + clockOffsetMs)`. `clockOffsetMs` is refreshed from every snapshot's `serverNow` and from `pong` replies (the client sends `ping` periodically while connected). Browser clocks that drift therefore do not change when the turn ends.
- When the deadline passes, the Durable Object alarm calls `resolveTimeout(match, now)`:
  - with unbanked points, the active seat auto-holds (winning if the target is reached),
  - with zero unbanked points, the turn is skipped,
  - events carry `reason: "timeout"`.
- `finishAction` updates room status/timer: finished games clear `turnEndsAt` and rematch votes; otherwise the next player's deadline is set. The alarm then schedules the next earliest deadline.

## Room expiry

The Durable Object alarm expires a room when any condition holds:

| Condition | Limit |
| --- | --- |
| Waiting room never started (status `waiting`) | 30 minutes after `createdAt` |
| Nobody connected (`emptySince` set) | 10 minutes after `emptySince` |
| Hard lifetime limit | 24 hours after `createdAt` |

- A reconnect clears `emptySince` and cancels idle expiry; the alarm is rescheduled for the remaining deadlines.
- Expiry sends a fatal `ROOM_EXPIRED` error, closes every socket with `4004`, deletes the SQL row and cancels the alarm. Later connections to the same code receive fatal `ROOM_NOT_FOUND` (`4002`).
- `hello` and other messages also check expiry synchronously, so a room past its deadline expires even before the alarm fires.

## Acceptance criteria

- Worker tests verify: guest reconnect preserves seat/state and bumps revision; duplicate guest replaces the old socket with `4001`; third guest gets `4003`; presence drops and recovers across disconnects; timeout alarm auto-holds, wins and skips correctly and resets the deadline; waiting rooms expire at 30 min; empty rooms expire at 10 min; expired rooms report `4004` then `4002`.
- Two-tab browser smoke test verifies refresh reconnects to the same seat with the same score and the host sees presence recover.
- Local/AI timers pause while an online room is active and resume after leaving.

## Verification

`tests/worker/room.test.ts`, `tests/unit/localGame.test.ts`, and the manual two-tab checklist in spec 11.
