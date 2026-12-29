# 03 — Offline Game Hook and Persistence

## Goal

Keep local two-player and vs-AI play completely offline while retaining all features of the original game inside a single `usePigGame` hook.

## Modules

- `src/lib/localGame.ts` — `LocalState` (version 4) and the pure `localGameReducer`:
  - `match` (shared `MatchState`), editable `names`, `ui` preferences, lifetime stats, `timer`, one-per-turn `undo`, `victoryDismissed`.
  - Reducer actions cover roll start/resolve, hold, undo, timer tick, pause/resume clock, new game, dismiss victory, config changes, vs-AI toggle/difficulty, theme/accent/mute, rename, clear history and reset lifetime stats.
  - A turn-changing event resets the clock; a safe roll resumes it with the remaining time. `ROLL_START` freezes the deadline while dice animate.
  - Lifetime stats track wins, streaks, best turn, rolls, busts and Snake Eyes; undo reverses the roll count; only local play updates lifetime stats.
- `src/lib/storage.ts` — `pig-game-v4` persistence:
  - `saveLocalState` writes the whole state on every commit.
  - `loadLocalState` hydrates sanitized v4 fields, migrates legacy `pig-game-v3` (scores, names, settings, timer, undo, history, stats), then older `pig-game-v2` / `pig-stats` keys, and falls back to a clean state for corrupt data or unavailable storage.
- `src/hooks/usePigGame.ts` — orchestration:
  - Dice rolling uses `rollDice`, a `ROLL_ANIMATION_MS` (400 ms) visual delay (0 ms for reduced motion) and an animation token to cancel stale rolls on new game or unmount. Every throw also gets a fresh `rollSeq` from the shared roll sequence in `src/lib/diceRoll.ts`, which tells the 3D scene to launch a physics roll even if the result arrives in the same frame.
  - AI seat 1 acts after a 650 ms think delay using `chooseAiAction`, never while paused, rolling or finished. Its moves go through the same reducer/engine.
  - Deadline-driven timer dispatches `TICK` and auto-holds/skips when it expires; helpers pause the clock while overlays or an online room are active and resume afterwards.
  - Feedback is emitted once per new `eventSeq`; loading persisted history never replays sound/confetti. Sound, confetti and toasts live in `audio.ts`, `confetti.ts`, `feedback.ts`.
  - Exposes state, `canRoll`, `canHold`, `canUndo`, visibility flags, timer view, `aiThinking`, victory state and all actions.

## AI policy (`src/lib/ai.ts`)

- Always roll at 0 current, always hold when the target is reachable.
- Easy uses an imperfect rotating threshold (11–16); Medium uses 20 / 18 / 22 for one die / two dice / two dice with ×2; Hard adapts to score lead, opponent proximity to winning, and dice mode.

## Acceptance criteria

- `tests/unit/localGame.test.ts` (rolling, undo once per turn, busts, holds, wins, AI naming, settings, timer/pause/timeout, stats) and `tests/unit/ai.test.ts` pass.
- Local play issues no network requests; an active online room pauses local timers/AI and restores them on leave.
- Refresh restores scores, current turn progress, settings, theme, history, timer and stats.
