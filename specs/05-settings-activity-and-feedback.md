# 05 — Settings, Activity, Feedback and Online Entry UI

## Goal

Provide one cohesive set of overlays: a single Settings popover, one Activity dialog with tabs, victory/rematch dialogs, online lobby/room dialog, toasts and celebration effects.

## Components

- `SettingsPopover.tsx` (Popover with shadcn Select/Switch/segmented buttons):
  - Appearance: Light/Dark, Rose/Zinc/Blue/Emerald accents.
  - Play: Local / vs AI / Online; AI difficulty selector shown for vs-AI. Opening Online switches from the popover to the Online dialog.
  - Gameplay: target score 50/100/150/200, two dice, doubles ×2 (only with two dice), turn timer, timer duration 15/30/45/60.
  - Sound: mute switch.
  - Online room mode: opacities/disabled states for settings the local seat cannot edit, room code strip with "Open room", and explanatory notes ("Only the host can change game settings", "Settings lock after the first roll"). Appearance/mute stay local.
- `ActivityDialog.tsx` (shadcn Dialog + Tabs):
  - History tab: latest-first entries with type icon, relative/clock time, empty state; "Clear history" clears local match history (hidden in online rooms).
  - Stats tab: lifetime tiles for both local players (wins, streak, best streak, best turn, rolls, busts, Snake Eyes), match summary tiles, reset with AlertDialog; online shows current-match stats with a note that lifetime stats stay offline.
  - Rules tab: concise rule reference (target, two dice, doubles, snake eyes, bust, hold, timer, undo, rematch vote) and keyboard shortcut reference.
- `VictoryDialog.tsx`:
  - Local: winner, final score, turns, biggest turn; "Play again" (new match with same config/names) and Close.
  - Online: same summary plus rematch status notes, "Vote rematch / Accept rematch / Rematch requested", Close and Leave room. A rematch starts only when both seats have voted.
- `OnlineDialog.tsx`:
  - Lobby: editable display name, Create room (uses current local settings), or join by 5-character code (uppercase alphabet filter).
  - Connecting state with spinner and Cancel.
  - Room view: large room code with copy, live status (waiting / your turn / opponent's turn / finished), seat list with presence, You/Host/Offline/Waiting tags, invite link with copy, "Open in new tab" (uses `?room=CODE&new=1` so the new tab gets a fresh guest identity), leave room, and a note that the local game pauses while online.
  - Error banner for fatal room errors; closing while connecting cancels the attempt.
- `ConfettiCanvas.tsx` + `confetti.ts`: fixed full-screen canvas, celebratory burst on wins when reduced motion is not requested, idempotent start/stop on dismiss/new game.
- `feedback.ts` / `audio.ts`: module-level Web Audio synthesis for roll, hold, bust, win; tone mute switch; event-to-feedback mapping avoids duplicate sounds on reconnect and is silent until first user gesture enables audio.
- Sonner `<Toaster>` themed from the active theme for toasts (left room, cleared history, connection lost, server errors, clipboard failures).

## Acceptance criteria

- Only one Settings popover exists; all appearance, play, gameplay and sound preferences live inside it.
- Online rooms show read-only settings when the viewer is not the host or after the first roll, with a visible explanation.
- Settings changes are validated through shared `normalizeConfig`; disabling two dice also disables doubles ×2.
- Dialog layouts are keyboard accessible via Radix primitives and fit a 320 px viewport.
