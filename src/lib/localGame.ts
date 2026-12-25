import {
  applyConfig,
  configWithPatch,
  createMatch,
  resolveHold,
  resolveRoll,
  resolveTimeout,
  resolveUndo,
  sanitizeName,
  undoSnapshotFor,
} from '@shared/engine';
import {
  DEFAULT_CONFIG,
  type Accent,
  type AiDifficulty,
  type EngineEvent,
  type GameConfig,
  type MatchState,
  type PlayerStats,
  type Seat,
  type ThemeMode,
  type UndoSnapshot,
} from '@shared/types';

export const LOCAL_STATE_VERSION = 4;

export interface UiState {
  themeMode: ThemeMode;
  accent: Accent;
  muted: boolean;
  vsAi: boolean;
  aiDifficulty: AiDifficulty;
}

export interface TimerState {
  remainingMs: number;
  endsAt: number | null;
}

export interface UndoState {
  snapshot: UndoSnapshot | null;
  used: boolean;
}

export interface LocalState {
  version: typeof LOCAL_STATE_VERSION;
  match: MatchState;
  names: [string, string];
  ui: UiState;
  lifetime: [PlayerStats, PlayerStats];
  timer: TimerState;
  undo: UndoState;
  victoryDismissed: boolean;
}

export function createPlayerStats(): PlayerStats {
  return {
    wins: 0,
    streak: 0,
    bestStreak: 0,
    bestTurn: 0,
    totalRolls: 0,
    busts: 0,
    snakeEyes: 0,
  };
}

export function createInitialUi(): UiState {
  return {
    themeMode: 'light',
    accent: 'rose',
    muted: false,
    vsAi: false,
    aiDifficulty: 'medium',
  };
}

export function createInitialLocalState(now = Date.now()): LocalState {
  const config = { ...DEFAULT_CONFIG };
  return {
    version: LOCAL_STATE_VERSION,
    match: createMatch(config, ['Player 1', 'Player 2'], now),
    names: ['Player 1', 'Player 2'],
    ui: createInitialUi(),
    lifetime: [createPlayerStats(), createPlayerStats()],
    timer: { remainingMs: config.timerDuration * 1000, endsAt: null },
    undo: { snapshot: null, used: false },
    victoryDismissed: false,
  };
}

export function isAiSeat(state: LocalState, seat: Seat): boolean {
  return state.ui.vsAi && seat === 1;
}

export function isTimerEligible(state: LocalState): boolean {
  return (
    state.match.phase === 'playing' &&
    state.match.config.timerEnabled &&
    !isAiSeat(state, state.match.activeSeat)
  );
}

function freezeClock(state: LocalState, now: number): void {
  if (state.timer.endsAt !== null) {
    state.timer.remainingMs = Math.max(0, state.timer.endsAt - now);
    state.timer.endsAt = null;
  }
}

function resetClock(state: LocalState, now: number): void {
  const durationMs = state.match.config.timerDuration * 1000;
  state.timer.remainingMs = durationMs;
  state.timer.endsAt = isTimerEligible(state) ? now + durationMs : null;
}

function resumeClock(state: LocalState, now: number): void {
  if (isTimerEligible(state) && state.timer.endsAt === null && state.timer.remainingMs >= 0) {
    state.timer.endsAt = now + state.timer.remainingMs;
  }
}

function applyLifetimeEvent(lifetime: LocalState['lifetime'], event: EngineEvent | null): void {
  if (!event || event.seat === null) return;
  const seat = event.seat;
  const player = lifetime[seat];
  switch (event.type) {
    case 'roll':
    case 'doubles':
      player.totalRolls += 1;
      break;
    case 'bust':
      player.totalRolls += 1;
      player.busts += 1;
      break;
    case 'snakeEyes':
      player.totalRolls += 1;
      player.busts += 1;
      player.snakeEyes += 1;
      break;
    case 'hold':
    case 'win':
      player.bestTurn = Math.max(player.bestTurn, event.delta ?? 0);
      if (event.type === 'win') {
        player.wins += 1;
        player.streak += 1;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        lifetime[seat === 0 ? 1 : 0].streak = 0;
      }
      break;
    case 'undo':
      player.totalRolls = Math.max(0, player.totalRolls - 1);
      break;
    default:
      break;
  }
}

export type LocalAction =
  | { type: 'ROLL_START'; now: number }
  | { type: 'ROLL_RESOLVE'; dice: number[]; now: number }
  | { type: 'HOLD'; now: number }
  | { type: 'UNDO'; now: number }
  | { type: 'TICK'; now: number }
  | { type: 'PAUSE_CLOCK'; now: number }
  | { type: 'RESUME_CLOCK'; now: number }
  | { type: 'NEW_GAME'; now: number }
  | { type: 'DISMISS_VICTORY' }
  | { type: 'SET_CONFIG'; patch: Partial<GameConfig>; now: number }
  | { type: 'SET_VS_AI'; value: boolean; now: number }
  | { type: 'SET_AI_DIFFICULTY'; value: AiDifficulty }
  | { type: 'SET_THEME'; value: ThemeMode }
  | { type: 'SET_ACCENT'; value: Accent }
  | { type: 'SET_MUTED'; value: boolean }
  | { type: 'RENAME_PLAYER'; seat: Seat; name: string }
  | { type: 'CLEAR_HISTORY' }
  | { type: 'RESET_STATS' };

export function localGameReducer(state: LocalState, action: LocalAction): LocalState {
  switch (action.type) {
    case 'ROLL_START': {
      const next = structuredClone(state);
      freezeClock(next, action.now);
      return next;
    }

    case 'ROLL_RESOLVE': {
      const previous = state.match;
      try {
        const resolved = resolveRoll(previous, previous.activeSeat, action.dice, action.now);
        const next = structuredClone(state);
        next.match = resolved;
        const snapshot = undoSnapshotFor(previous, resolved.lastEvent);
        next.undo = snapshot
          ? { snapshot, used: state.undo.used }
          : { snapshot: null, used: false };
        applyLifetimeEvent(next.lifetime, resolved.lastEvent);
        if (resolved.turnIndex !== previous.turnIndex) resetClock(next, action.now);
        else resumeClock(next, action.now);
        return next;
      } catch {
        const next = structuredClone(state);
        resumeClock(next, action.now);
        return next;
      }
    }

    case 'HOLD': {
      const previous = state.match;
      if (previous.phase !== 'playing' || previous.players[previous.activeSeat].current <= 0) {
        return state;
      }
      try {
        const resolved = resolveHold(previous, previous.activeSeat, action.now);
        const next = structuredClone(state);
        next.match = resolved;
        next.undo = { snapshot: null, used: false };
        applyLifetimeEvent(next.lifetime, resolved.lastEvent);
        if (resolved.phase === 'finished') next.victoryDismissed = false;
        resetClock(next, action.now);
        return next;
      } catch {
        return state;
      }
    }

    case 'UNDO': {
      const snapshot = state.undo.snapshot;
      if (
        !snapshot ||
        state.undo.used ||
        snapshot.turnIndex !== state.match.turnIndex ||
        state.match.phase !== 'playing' ||
        state.match.players[state.match.activeSeat].current <= 0
      ) {
        return state;
      }
      try {
        const resolved = resolveUndo(
          state.match,
          state.match.activeSeat,
          snapshot,
          action.now,
        );
        const next = structuredClone(state);
        next.match = resolved;
        next.undo = { snapshot: null, used: true };
        applyLifetimeEvent(next.lifetime, resolved.lastEvent);
        return next;
      } catch {
        return state;
      }
    }

    case 'TICK': {
      if (state.timer.endsAt === null) return state;
      if (action.now < state.timer.endsAt) {
        const next = structuredClone(state);
        next.timer.remainingMs = Math.max(0, state.timer.endsAt - action.now);
        return next;
      }
      try {
        const resolved = resolveTimeout(state.match, action.now);
        const next = structuredClone(state);
        next.match = resolved;
        next.timer.remainingMs = 0;
        next.timer.endsAt = null;
        next.undo = { snapshot: null, used: false };
        applyLifetimeEvent(next.lifetime, resolved.lastEvent);
        if (resolved.phase === 'finished') next.victoryDismissed = false;
        resetClock(next, action.now);
        return next;
      } catch {
        const next = structuredClone(state);
        next.timer.endsAt = null;
        return next;
      }
    }

    case 'PAUSE_CLOCK': {
      if (state.timer.endsAt === null) return state;
      const next = structuredClone(state);
      freezeClock(next, action.now);
      return next;
    }

    case 'RESUME_CLOCK': {
      const next = structuredClone(state);
      resumeClock(next, action.now);
      return next;
    }

    case 'NEW_GAME': {
      const next = structuredClone(state);
      const displayNames: [string, string] = [
        next.names[0],
        next.ui.vsAi ? 'AI Bot' : next.names[1],
      ];
      next.match = createMatch(next.match.config, displayNames, action.now, {
        eventSeq: state.match.eventSeq,
      });
      next.undo = { snapshot: null, used: false };
      next.victoryDismissed = false;
      resetClock(next, action.now);
      return next;
    }

    case 'DISMISS_VICTORY': {
      if (state.victoryDismissed) return state;
      return { ...state, victoryDismissed: true };
    }

    case 'SET_CONFIG': {
      const config = configWithPatch(state.match, action.patch);
      const next = structuredClone(state);
      const timerChanged =
        config.timerEnabled !== state.match.config.timerEnabled ||
        config.timerDuration !== state.match.config.timerDuration;
      next.match = applyConfig(state.match, config);
      if (timerChanged) resetClock(next, action.now);
      return next;
    }

    case 'SET_VS_AI': {
      if (state.ui.vsAi === action.value) return state;
      const next = structuredClone(state);
      next.ui.vsAi = action.value;
      next.match.players[1].name = action.value ? 'AI Bot' : next.names[1];
      if (next.match.phase === 'playing' && next.match.activeSeat === 1) {
        resetClock(next, action.now);
      }
      return next;
    }

    case 'SET_AI_DIFFICULTY':
      return state.ui.aiDifficulty === action.value
        ? state
        : { ...state, ui: { ...state.ui, aiDifficulty: action.value } };

    case 'SET_THEME':
      return state.ui.themeMode === action.value
        ? state
        : { ...state, ui: { ...state.ui, themeMode: action.value } };

    case 'SET_ACCENT':
      return state.ui.accent === action.value
        ? state
        : { ...state, ui: { ...state.ui, accent: action.value } };

    case 'SET_MUTED':
      return state.ui.muted === action.value
        ? state
        : { ...state, ui: { ...state.ui, muted: action.value } };

    case 'RENAME_PLAYER': {
      if (action.seat === 1 && state.ui.vsAi) return state;
      const fallback = `Player ${action.seat + 1}`;
      const name = sanitizeName(action.name, fallback);
      const next = structuredClone(state);
      next.names[action.seat] = name;
      next.match.players[action.seat].name = name;
      return next;
    }

    case 'CLEAR_HISTORY': {
      if (state.match.history.length === 0) return state;
      const next = structuredClone(state);
      next.match.history = [];
      return next;
    }

    case 'RESET_STATS': {
      const next = structuredClone(state);
      next.lifetime = [createPlayerStats(), createPlayerStats()];
      return next;
    }

    default:
      return state;
  }
}
