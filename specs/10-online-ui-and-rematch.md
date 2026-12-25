# 10 — Online UI and Rematch

## Goal

Expose live multiplayer through the existing minimal Pig interface without adding new navigation, while keeping local and vs-AI play fully offline.

## Entry point

- Online play lives inside the existing Settings popover (`SettingsPopover.tsx`) as a mode switch: Local / Online. Selecting Online opens the `OnlineDialog` (`src/components/OnlineDialog.tsx`) and pauses local timers/AI.
- The dialog is a single focused surface with three states:
  - **Lobby**: editable display name, a Create room button with a one-line summary of current settings ("You'll be the host and can adjust settings until the first roll"), and a Join form accepting a 5-character code filtered to the room alphabet. Inline hint explains that the seat is tied to the browser tab so refresh reconnects.
  - **Connecting**: spinner with "Joining room CODE…" or "Creating your room…" and a Cancel button.
  - **Room**: room code, live status ("Waiting for an opponent…", "Live · your turn", "Live · NAME's turn", "Finished · NAME wins"), Copy code, seat list with presence dots and tags, invite link field with Copy link, and "Open in new tab" (host, waiting only) with `new=1`.
- A recoverable connection loss shows "Connection lost — reconnecting…"; a pending move shows "Confirming your move with the server…".
- Fatal or creation errors render in an inline alert (`pig-online-error`, `role="alert"`), the room URL is cleaned up, and the lobby remains usable.

## Share links and clipboard

- `buildRoomUrl(code, freshGuest)` builds an absolute `?room=CODE` URL (with `new=1` for a fresh guest identity).
- API and WebSocket endpoints come from `buildRoomApiUrl` / `buildRoomSocketUrl` in `src/lib/online/endpoints.ts`. When `VITE_API_BASE_URL` is set at build time (for example `https://pig-game.<subdomain>.workers.dev` for a Vercel-hosted frontend), room creation posts to `<base>/api/rooms` and sockets connect to `wss://<worker>/api/rooms/:code/socket`; otherwise both use the page's own origin. The Worker must list the frontend origin in `ALLOWED_ORIGINS`.
- `copyText` prefers the Clipboard API in secure contexts and falls back to a hidden textarea + `execCommand('copy')`; failure shows a toast asking the user to copy manually.
- Copy buttons briefly switch to "Copied" with a check icon.

## Board while online

- The same board components render local and online matches. Online state comes from `online.snapshot.match`; local play is paused and its state untouched.
- Header shows the room code in the target caption and the corner leave icon (log-out) instead of "New Game"; leaving asks for confirmation through the AlertDialog before closing the room session.
- Roll/Hold/Undo controls sit on the center seam as before. Online:
  - Roll is enabled only when it is the local seat's turn, the room is `playing`, and no action is pending.
  - Hold is enabled only when Roll is allowed and the active player has unbanked points.
  - Undo is never available; the reserved Undo slot stays hidden/disabled for both players (no layout shift).
- Inline name editing is enabled for the local player's own panel and sends `rename`; opponent names are read-only.
- Player panels show presence dots (`online` / `offline` / `waiting`) alongside scores and current-turn points.
- Settings: the host can edit gameplay settings while the room is waiting or before the first roll; other players see them locked. After the first roll, all gameplay controls are disabled with the note "Settings lock after the first roll". Theme, accent, mute and motion preferences remain local.
- Sound/confetti feedback is driven by new `eventSeq` values from server snapshots, so both clients react to the same authoritative roll/hold/win events without replaying old history on join or reconnect.

## Victory and rematch

- When the snapshot status is `finished`, the `VictoryDialog` opens in online mode with winner summary and rematch controls:
  - "Vote rematch" / "Accept rematch" / "Rematch requested" button reflecting local and opponent votes.
  - Contextual note: both votes starting the rematch, waiting for opponent (online or offline), opponent wants a rematch, or both players need to vote.
  - Close (dismisses the dialog locally; can be reopened from the header) and Leave room.
- Rematch voting sends `rematchVote` through the same pending/requestId mechanism. When both seats vote, the server starts the next round (`round` increments), the dialog closes, and the board resets to zero scores with the same names, config, locked settings and fresh turn timer.
- Dismissing the victory dialog does not affect the other player's dialog or vote.

## Local vs online isolation

- Local and vs-AI modes never call `/api/*`; guest IDs and WebSockets are only created by online actions or a `?room=CODE` URL.
- Entering an online room pauses local timer/AI; leaving resumes local play from its saved state.
- `?room=CODE` on first load auto-joins without requiring the Settings dialog; a bad or missing room surfaces the error dialog and cleans the URL.

## Acceptance criteria

- Creating a room yields a 5-character code, invite link containing `?room=CODE`, and a waiting status; opening the link in another tab auto-joins and starts the game.
- Host and guest see each other's names, presence, active turn, scores and room code; out-of-turn controls are disabled.
- Online undo is never visible; settings lock after the first roll with a visible explanation.
- Refresh in the guest tab reconnects to seat 1 with the same board state and restores presence for the host.
- Leaving via the header icon and confirming returns to the local game and removes `room` from the URL.
- A missing room code shows "no longer exists" and cleans the URL.
- Victory dialog shows rematch voting for both seats and starts a new round once both vote.

## Verification

Manual two-tab browser run against `npm run worker:dev` (documented in spec 11) plus `tests/worker/room.test.ts` for server behaviour.
