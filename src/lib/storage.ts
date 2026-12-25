import { createMatch, diceCount, sanitizeName } from '@shared/engine';
import {
  DEFAULT_CONFIG,
  TIMER_DURATIONS,
  TARGET_SCORES,
  type Accent,
  type AiDifficulty,
  type DiceState,
  type GameConfig,
  type HistoryEntry,
  type MatchState,
  type PlayerStats,
  type Seat,
} from '@shared/types';
import {
  LOCAL_STATE_VERSION,
  createInitialLocalState,
  createInitialUi,
  createPlayerStats,
  type LocalState,
} from './localGame';

const STORAGE_KEY = 'pig-game-v4';
const LEGACY_V3_KEY = 'pig-game-v3';
const LEGACY_V2_KEY = 'pig-game-v2';
const LEGACY_V1_STATS_KEY = 'pig-stats';

const ACCENTS: Accent[] = ['rose', 'zinc', 'blue', 'emerald'];
const DIFFICULTIES: AiDifficulty[] = ['easy', 'medium', 'hard'];

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getStorage(): StorageLike | null {
  try {
    return (globalThis as unknown as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function numberOr(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nonNegativeInt(value: unknown, fallback = 0): number {
  const parsed = Math.trunc(numberOr(value, fallback));
  return Math.max(0, parsed);
}

function oneOf<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function coercePlayerStats(value: unknown): PlayerStats {
  const raw = isObject(value) ? value : {};
  return {
    wins: nonNegativeInt(raw.wins),
    streak: nonNegativeInt(raw.streak),
    bestStreak: nonNegativeInt(raw.bestStreak),
    bestTurn: nonNegativeInt(raw.bestTurn),
    totalRolls: nonNegativeInt(raw.totalRolls),
    busts: nonNegativeInt(raw.busts),
    snakeEyes: nonNegativeInt(raw.snakeEyes),
  };
}

function isHydratableV4(value: unknown): value is Partial<LocalState> & { version: 4 } {
  return (
    isObject(value) &&
    value.version === LOCAL_STATE_VERSION &&
    isObject(value.match) &&
    Array.isArray(value.names) &&
    value.names.length === 2
  );
}

function hydrateV4(raw: Partial<LocalState> & { version: 4 }): LocalState {
  const base = createInitialLocalState();
  const ui: Record<string, unknown> = isObject(raw.ui) ? raw.ui : {};
  const match = raw.match as MatchState;
  const rawDice: Partial<DiceState> = isObject(match.dice) ? match.dice : {};
  const dice: DiceState = {
    values: Array.isArray(rawDice.values)
      ? rawDice.values.filter((value): value is number => typeof value === 'number')
      : [],
    bust: Boolean(rawDice.bust),
    dim: Boolean(rawDice.dim),
  };
  return {
    ...base,
    ...raw,
    version: LOCAL_STATE_VERSION,
    names: [
      sanitizeName(raw.names?.[0], 'Player 1'),
      sanitizeName(raw.names?.[1], 'Player 2'),
    ],
    ui: {
      themeMode: oneOf(ui.themeMode, ['light', 'dark'] as const, base.ui.themeMode),
      accent: oneOf(ui.accent, ACCENTS, base.ui.accent),
      muted: Boolean(ui.muted),
      vsAi: Boolean(ui.vsAi),
      aiDifficulty: oneOf(ui.aiDifficulty, DIFFICULTIES, base.ui.aiDifficulty),
    },
    lifetime: [
      coercePlayerStats(Array.isArray(raw.lifetime) ? raw.lifetime[0] : null),
      coercePlayerStats(Array.isArray(raw.lifetime) ? raw.lifetime[1] : null),
    ],
    timer: isObject(raw.timer)
      ? {
          remainingMs: Math.max(0, numberOr(raw.timer.remainingMs, base.timer.remainingMs)),
          endsAt:
            typeof raw.timer.endsAt === 'number' && Number.isFinite(raw.timer.endsAt)
              ? raw.timer.endsAt
              : null,
        }
      : base.timer,
    undo: isObject(raw.undo)
      ? {
          snapshot: (raw.undo.snapshot as LocalState['undo']['snapshot']) ?? null,
          used: Boolean(raw.undo.used),
        }
      : base.undo,
    victoryDismissed: Boolean(raw.victoryDismissed),
    match: {
      ...base.match,
      ...match,
      config: { ...DEFAULT_CONFIG, ...(match.config ?? {}) },
      players: match.players ?? base.match.players,
      dice,
      stats: { ...base.match.stats, ...(match.stats ?? {}) },
      history: Array.isArray(match.history) ? match.history : [],
    },
  };
}

function coerceConfigFromLegacy(raw: Record<string, unknown>): GameConfig {
  const twoDice = Boolean(raw.twoDice);
  return {
    targetScore: oneOf(Number(raw.winScore), TARGET_SCORES, DEFAULT_CONFIG.targetScore),
    twoDice,
    doublesBonus: twoDice && Boolean(raw.doublesBonus),
    timerEnabled: Boolean(raw.timerEnabled),
    timerDuration: oneOf(
      Number(raw.timerDuration),
      TIMER_DURATIONS,
      DEFAULT_CONFIG.timerDuration,
    ),
  };
}

function migrateV3(raw: Record<string, unknown>, now: number): LocalState {
  const config = coerceConfigFromLegacy(raw);
  const names: [string, string] = [
    sanitizeName(raw.names && Array.isArray(raw.names) ? raw.names[0] : '', 'Player 1'),
    sanitizeName(raw.names && Array.isArray(raw.names) ? raw.names[1] : '', 'Player 2'),
  ];
  const vsAi = Boolean(raw.vsAi);
  const displayNames: [string, string] = [names[0], vsAi ? 'AI Bot' : names[1]];
  const match = createMatch(config, displayNames, now);

  const scoresRaw = Array.isArray(raw.scores) ? raw.scores : [0, 0];
  match.players[0].score = nonNegativeInt(scoresRaw[0]);
  match.players[1].score = nonNegativeInt(scoresRaw[1]);
  match.activeSeat = raw.activePlayer === 1 ? 1 : 0;
  match.players[match.activeSeat].current = Math.max(0, numberOr(raw.currentScore, 0));

  const playing = raw.playing !== false;
  if (playing) {
    match.phase = 'playing';
    match.winner = null;
  } else {
    match.phase = 'finished';
    const requestedWinner = raw.winnerIndex === 0 || raw.winnerIndex === 1 ? raw.winnerIndex : null;
    const fallbackWinner: Seat = match.players[1].score > match.players[0].score ? 1 : 0;
    match.winner = requestedWinner ?? fallbackWinner;
  }

  const count = diceCount(config);
  const legacyDice = Array.isArray(raw.lastDice)
    ? raw.lastDice
        .map(value => Number(value))
        .filter(value => Number.isInteger(value) && value >= 1 && value <= 6)
        .slice(0, count)
    : [];
  match.dice = {
    values: legacyDice,
    bust: Boolean(raw.lastDiceBust),
    dim: Boolean(raw.lastDiceDim),
  };

  const legacyStats = isObject(raw.matchStats) ? raw.matchStats : {};
  const turns = Math.max(1, nonNegativeInt(legacyStats.turns, 1));
  match.turnIndex = turns;
  match.stats = {
    turns,
    rolls: nonNegativeInt(legacyStats.rolls),
    busts: nonNegativeInt(legacyStats.busts),
    biggestTurn: nonNegativeInt(legacyStats.biggestTurn),
    biggestTurnSeat: legacyStats.biggestTurnPlayer === 1 ? 1 : 0,
  };

  const legacyHistory = Array.isArray(raw.history) ? raw.history : [];
  match.history = legacyHistory
    .filter(isObject)
    .slice(0, 30)
    .map((entry, index): HistoryEntry => {
      const type = oneOf(
        entry.type,
        ['roll', 'hold', 'bust', 'system'] as const,
        'roll',
      );
      return {
        id: index + 1,
        text: typeof entry.text === 'string' ? entry.text : '',
        type,
        createdAt: now - index * 1000,
      };
    })
    .filter(entry => entry.text.length > 0);

  const statsRaw = Array.isArray(raw.stats) ? raw.stats : [];
  const ui = createInitialUi();
  ui.themeMode = oneOf(raw.mode, ['light', 'dark'] as const, ui.themeMode);
  ui.accent = oneOf(raw.accent, ACCENTS, ui.accent);
  ui.muted = Boolean(raw.muted);
  ui.vsAi = vsAi;
  ui.aiDifficulty = oneOf(raw.aiDifficulty, DIFFICULTIES, ui.aiDifficulty);

  const durationMs = config.timerDuration * 1000;
  const secondsLeft = Math.max(1, numberOr(raw.timeLeft, config.timerDuration));
  const remainingMs = Math.min(durationMs, secondsLeft * 1000);
  const humanTurn = !(vsAi && match.activeSeat === 1);

  let undoSnapshot: LocalState['undo']['snapshot'] = null;
  if (
    playing &&
    raw.undoSnapshot &&
    isObject(raw.undoSnapshot) &&
    match.players[match.activeSeat].current > 0
  ) {
    const legacySnapshot = raw.undoSnapshot;
    const previousDice: DiceState = {
      values: Array.isArray(legacySnapshot.lastDice)
        ? (legacySnapshot.lastDice as unknown[])
            .map(Number)
            .filter(value => Number.isInteger(value) && value >= 1 && value <= 6)
            .slice(0, count)
        : [],
      bust: Boolean(legacySnapshot.lastDiceBust),
      dim: Boolean(legacySnapshot.lastDiceDim),
    };
    undoSnapshot = {
      currentScore: Math.max(0, numberOr(legacySnapshot.currentScore, 0)),
      dice: previousDice,
      delta: Math.max(0, numberOr(legacySnapshot.delta, 0)),
      turnIndex: turns,
    };
  }

  return {
    version: LOCAL_STATE_VERSION,
    match,
    names,
    ui,
    lifetime: [coercePlayerStats(statsRaw[0]), coercePlayerStats(statsRaw[1])],
    timer: {
      remainingMs,
      endsAt: playing && config.timerEnabled && humanTurn ? now + remainingMs : null,
    },
    undo: {
      snapshot: undoSnapshot,
      used: Boolean(raw.undoUsedThisTurn) && undoSnapshot !== null,
    },
    victoryDismissed: false,
  };
}

function migrateOlderLifetime(state: LocalState): LocalState {
  const storage = getStorage();
  if (!storage) return state;
  try {
    const v2Raw = storage.getItem(LEGACY_V2_KEY);
    if (v2Raw) {
      const v2 = JSON.parse(v2Raw) as unknown;
      if (isObject(v2)) {
        if (Array.isArray(v2.stats) && v2.stats.length === 2) {
          state.lifetime = [coercePlayerStats(v2.stats[0]), coercePlayerStats(v2.stats[1])];
        }
        if (Array.isArray(v2.names) && v2.names.length === 2) {
          state.names = [
            sanitizeName(v2.names[0], 'Player 1'),
            sanitizeName(v2.names[1], 'Player 2'),
          ];
          state.match.players[0].name = state.names[0];
          state.match.players[1].name = state.names[1];
        }
        if (typeof v2.muted === 'boolean') state.ui.muted = v2.muted;
        return state;
      }
    }
    const v1Raw = storage.getItem(LEGACY_V1_STATS_KEY);
    if (v1Raw) {
      const v1 = JSON.parse(v1Raw) as unknown;
      if (isObject(v1)) {
        state.lifetime[0].wins = nonNegativeInt(v1.p0);
        state.lifetime[1].wins = nonNegativeInt(v1.p1);
      }
    }
  } catch {
    // Ignore unreadable legacy data.
  }
  return state;
}

export function loadLocalState(now = Date.now()): LocalState {
  const storage = getStorage();
  try {
    const currentRaw = storage?.getItem(STORAGE_KEY) ?? null;
    if (currentRaw) {
      const parsed = JSON.parse(currentRaw) as unknown;
      if (isHydratableV4(parsed)) return hydrateV4(parsed);
    }

    const v3Raw = storage?.getItem(LEGACY_V3_KEY) ?? null;
    if (v3Raw) {
      const parsed = JSON.parse(v3Raw) as unknown;
      if (isObject(parsed) && Array.isArray(parsed.scores) && parsed.scores.length === 2) {
        return migrateV3(parsed, now);
      }
    }
  } catch {
    // Corrupt storage falls through to a clean state.
  }

  return migrateOlderLifetime(createInitialLocalState(now));
}

export function saveLocalState(state: LocalState): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable (private mode, quota); the in-memory game continues.
  }
}

export function createStatsSnapshot(): [PlayerStats, PlayerStats] {
  return [createPlayerStats(), createPlayerStats()];
}
