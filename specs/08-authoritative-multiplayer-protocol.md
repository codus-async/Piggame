# 08 — Authoritative Multiplayer Protocol

## Goal

Define one versioned JSON protocol shared by the browser and the Worker so the server alone decides dice, turn ownership, Snake Eyes, Doubles, wins, settings locks and rematch starts.

## Shared module (`shared/protocol.ts`)

- `PROTOCOL_VERSION = 1`.
- Room code: 5 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`; `normalizeRoomCode` trims and uppercases; `isValidRoomCode` validates.
- Guest IDs match `^[A-Za-z0-9_-]{16,64}$`; request IDs match `^[A-Za-z0-9_-]{1,64}$`.
- `MAX_MESSAGE_BYTES = 4096`.
- `parseClientMessage`, `parseServerMessage`, `parseJsonMessage`, `parseGameConfig`, `parseCreateRoomRequest`, `cleanGuestName`, `gameConfigSummary`.
- Config parsing validates types and ranges through `normalizeConfig`; omitted config fields default from `DEFAULT_CONFIG`.

## Snapshot (`RoomSnapshot`)

```ts
{
  protocol: 1;
  code: string;
  revision: number;        // bumps on every persisted change, including presence and rename
  serverNow: number;       // server clock for offset/countdown calculations
  createdAt: number;
  expiresAt: number;       // 24 h hard expiry
  round: number;           // starts at 1, increments when a rematch starts
  status: 'waiting' | 'playing' | 'finished';
  match: MatchState;       // shared engine state (scores, current, config, dice, history, eventSeq, settingsLocked, ...)
  presence: [boolean, boolean];
  rematchVotes: [boolean, boolean];
  turnEndsAt: number | null;
}
```

## Client → server messages

| Type | Payload | Rules |
| --- | --- | --- |
| `hello` | `protocol`, `guestId`, `name` | First message after opening the socket. Must match `PROTOCOL_VERSION`. Binds or resumes a seat. |
| `roll` | `requestId` | Only the active seat while `playing`; server rolls dice with `rollDice` and applies `resolveRoll`. |
| `hold` | `requestId` | Only the active seat with `current > 0`; applies `resolveHold`. |
| `rename` | `name` | Sanitized via `sanitizeName`; empty/blank falls back to `Player N`; same-name requests still return a state snapshot. |
| `updateSettings` | full `GameConfig` | Host (seat 0) only, before `settingsLocked` and while not finished. Applies `applyConfig` and resets the turn deadline. |
| `rematchVote` | none | Only while `finished`; idempotent per seat. Both votes start a new round. |
| `leave` | none | Client closes the socket; the server sees the close event and updates presence. |
| `ping` | none | Replies with `pong` and `serverNow`. |

There is no undo message: online play has no Undo. `UNDO_DISABLED` exists in the error-code union for protocol completeness only.

## Server → client messages

| Type | Payload |
| --- | --- |
| `welcome` | `seat: 0 \| 1`, `snapshot` — sent once to a socket that successfully said `hello`. |
| `state` | `snapshot` — broadcast to every seated live socket after any change (join/start, presence change, rename, settings, roll, hold, timeout, finish, rematch vote, rematch start). |
| `error` | `code`, human `message`, optional `requestId`, optional `fatal: true`. |
| `pong` | `serverNow`. |

`parseServerMessage` accepts these four shapes; unknown messages are ignored by the client.

## Error codes and close codes

`ErrorCode`: `BAD_MESSAGE`, `BAD_PROTOCOL`, `ROOM_NOT_FOUND`, `ROOM_EXPIRED`, `ROOM_FULL`, `NOT_SEATED`, `NOT_HOST`, `SETTINGS_LOCKED`, `GAME_NOT_ACTIVE`, `GAME_FINISHED`, `NOT_YOUR_TURN`, `NOTHING_TO_HOLD`, `ALREADY_PLAYED`, `UNDO_DISABLED`, `INTERNAL`.

- Non-fatal errors (bad message, out of turn, nothing to hold, not host, settings locked, game finished, game not active, internal) keep the socket open. Action errors echo the originating `requestId` so the client can clear its pending move.
- Fatal errors set `fatal: true`, send an error message, then close:
  - `1008` — protocol mismatch or game action before seating.
  - `4001` — seat replaced by a newer connection for the same guest ID.
  - `4002` — room not found.
  - `4003` — room full.
  - `4004` — room expired.

## Server authority rules

1. **Seating**: `hello` protocol mismatch → fatal `BAD_PROTOCOL`. Missing/expired room → fatal `4002`/`4004`. Unknown guest in a waiting room with an open seat 1 claims seat 1 and starts the match; otherwise fatal `ROOM_FULL`.
2. **Ownership**: `roll`/`hold` require the socket's bound seat to equal `match.activeSeat`; otherwise `NOT_YOUR_TURN` with the request ID. `NOTHING_TO_HOLD` is returned when holding with zero unbanked points. Finished games reject actions with `GAME_FINISHED`; waiting rooms with `GAME_NOT_ACTIVE`.
3. **Dice**: the client never sends dice. The server calls `rollDice(diceCount(config))` and `resolveRoll(state, seat, values, now)` from the shared engine, so Snake Eyes, busts, Doubles ×2, wins and history are identical to local play. Engine `GameRuleError` codes map to protocol codes (`GAME_OVER → GAME_FINISHED`, others to `NOT_YOUR_TURN` / `NOTHING_TO_HOLD` / `GAME_NOT_ACTIVE`).
4. **Settings**: `updateSettings` from seat 1 → `NOT_HOST`; after the first roll (`match.settingsLocked`) or once finished → `SETTINGS_LOCKED`. Invalid config → `BAD_MESSAGE`. Accepted changes reset the turn timer if a game is active.
5. **Rematch**: votes are accepted only in `finished`; a duplicate vote from the same seat is a no-op. When both are true, `round` increments, `createRematch` resets scores/current/winner/history event state while keeping names, config and `settingsLocked`, votes clear, status returns to `playing`, and the turn timer restarts.
6. **Presence**: connect/disconnect changes bump `revision` and broadcast so the other player sees online/offline immediately. Closing a socket records `emptySince` when no seated sockets remain.
7. **Messages**: non-string or oversized (> 4096 chars) payloads, malformed JSON or unknown shapes receive non-fatal `BAD_MESSAGE`. Messages from unseated or replaced sockets receive fatal `NOT_SEATED` / close `1008`.
8. **Event ordering**: every state broadcast carries the same `revision`; clients ignore snapshots older than the one they hold.

## Client request correlation (`src/hooks/useOnlineGame.ts`)

- Only one action (`roll`, `hold`, or `rematchVote`) is pending at a time. The client generates a `requestId`, records `eventSeq` / round state at send time, disables further actions, and clears the pending flag when:
  - a `state` snapshot shows the action resolved (`eventSeq` advanced for actions, or vote registered/round changed for rematch), or
  - an `error` with the matching `requestId` arrives, or
  - an 8-second timeout elapses (toast: server did not respond).
- On `welcome`, the client records the current `eventSeq` without replaying feedback for old events; later snapshots with a higher `eventSeq` emit sound/confetti/toasts exactly once.

## Acceptance criteria

- `tests/unit/protocol.test.ts` covers code/guest validation, client and server message parsing, config parsing and summary formatting.
- `tests/worker/room.test.ts` covers creation, join/start, host-only settings, settings lock after the first roll, out-of-turn rejection with `requestId`, server-generated dice values, `NOTHING_TO_HOLD`, malformed message errors, protocol/seat/full fatal errors, and rematch voting.
- The same `shared/engine.ts` rules module is imported by the Worker and the browser bundle.

## Verification

`npm run test:unit`, `npm run test:worker` (spec 11).
