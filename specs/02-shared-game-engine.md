# 02 — Shared Game Engine

## Goal

Extract every Pig rule into pure, deterministic TypeScript that can run unchanged in the browser and inside a Cloudflare Durable Object.

## Modules

- `shared/types.ts` — `GameConfig`, `MatchState`, `DiceState`, `EngineEvent`, `HistoryEntry`, `MatchStats`, `UndoSnapshot`, seat and preference unions. Targets are `50 | 100 | 150 | 200`; timer durations are `15 | 30 | 45 | 60`.
- `shared/engine.ts` — pure rule functions. Callers supply dice values so the engine never performs I/O:
  - `createMatch(config, names, now, options)` and `createRematch(previous, now)`.
  - `resolveRoll(state, seat, values, now)` — validates turn and dice count; adds the sum; awards doubles ×2 only when enabled; Snake Eyes (`1 + 1` with two dice) wipes the seat's **entire bank** and passes the turn; any other roll containing a `1` busts the current turn and passes; safe rolls lock settings and keep the turn.
  - `resolveHold(state, seat, now)` — banks current points, records biggest-turn stats, wins at or above target, otherwise passes the turn.
  - `resolveTimeout(state, now)` — auto-holds when current > 0 (can win), otherwise skips the turn; events carry `reason: 'timeout'`.
  - `resolveUndo(state, seat, snapshot, now)` — restores a safe-roll snapshot within the same turn (the local layer enforces once-per-turn use).
  - `applyConfig`, `configWithPatch`, `normalizeConfig`, `setPlayerName`, `sanitizeName`, `undoSnapshotFor`, `diceCount`, `rollDice`.
- `rollDice(count)` uses `crypto.getRandomValues` with rejection sampling for an unbiased 1–6 result. It is the only non-pure function and is unused by the reducer tests, which inject values.
- Events increment `eventSeq`, receive a monotonically increasing `id`, set `lastEvent`, and prepend to history capped at 30 entries.

## Invariants

- `MatchState` is never mutated: every operation structurally clones first.
- Invalid actions throw `GameRuleError` with a stable code (`NOT_YOUR_TURN`, `GAME_OVER`, `INVALID_DICE`, `NOTHING_TO_HOLD`, `INVALID_UNDO`, `INVALID_CONFIG`); rule functions have no other side effects.
- `settingsLocked` becomes true on the first roll and is preserved into rematches.
- Names are sanitized (control characters removed, whitespace collapsed, 16-character cap, non-empty fallback).

## Acceptance criteria

- `tests/unit/engine.test.ts` covers safe rolls, busts, Snake Eyes bank reset, doubles ×2 on/off, holds, wins, timeouts, undo snapshots, config helpers and dice bounds.
- The same module imports cleanly in the browser bundle and the Worker bundle.
