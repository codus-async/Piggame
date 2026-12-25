import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LOCAL_STATE_VERSION,
  createInitialLocalState,
  localGameReducer,
} from '../../src/lib/localGame';
import { loadLocalState, saveLocalState } from '../../src/lib/storage';

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

function createMemoryStorage(): Store {
  const data = new Map<string, string>();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, String(value));
    },
    removeItem: key => {
      data.delete(key);
    },
    clear: () => data.clear(),
  };
}

let store: Store;

beforeEach(() => {
  store = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: store,
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  store.clear();
});

describe('loadLocalState and saveLocalState', () => {
  it('falls back to a clean state when storage is empty', () => {
    const state = loadLocalState(1_700_000_000_000);
    expect(state.version).toBe(LOCAL_STATE_VERSION);
    expect(state.match.phase).toBe('playing');
    expect(state.names).toEqual(['Player 1', 'Player 2']);
    expect(state.ui).toMatchObject({ themeMode: 'light', accent: 'rose', vsAi: false });
  });

  it('round-trips a saved state including mid-turn progress', () => {
    let state = createInitialLocalState(1_700_000_000_000);
    state = localGameReducer(state, { type: 'SET_THEME', value: 'dark' });
    state = localGameReducer(state, { type: 'SET_ACCENT', value: 'blue' });
    state = localGameReducer(state, { type: 'RENAME_PLAYER', seat: 0, name: 'Ada' });
    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [6], now: 1_700_000_001_000 });
    saveLocalState(state);

    const loaded = loadLocalState(1_700_000_002_000);
    expect(loaded.match.players[0]).toEqual({ name: 'Ada', score: 0, current: 6 });
    expect(loaded.names[0]).toBe('Ada');
    expect(loaded.ui.themeMode).toBe('dark');
    expect(loaded.ui.accent).toBe('blue');
    expect(loaded.undo.snapshot?.currentScore).toBe(0);
    expect(loaded.match.eventSeq).toBe(1);
  });

  it('sanitizes corrupt fields in a stored v4 payload', () => {
    const base = createInitialLocalState(1_700_000_000_000);
    const corrupt = {
      version: LOCAL_STATE_VERSION,
      match: {
        ...base.match,
        dice: { values: ['x', 3, 9], bust: 1, dim: 0 },
        players: base.match.players,
      },
      names: ['  Ada  ', ''],
      ui: { themeMode: 'neon', accent: 'blue', muted: 1, vsAi: 0, aiDifficulty: 'impossible' },
      lifetime: [{ wins: -3, streak: '2' }, null],
      timer: { remainingMs: -50, endsAt: 'later' },
      undo: { snapshot: null, used: 0 },
      victoryDismissed: 0,
    };
    store.setItem('pig-game-v4', JSON.stringify(corrupt));

    const loaded = loadLocalState();
    expect(loaded.names).toEqual(['Ada', 'Player 2']);
    expect(loaded.match.dice).toEqual({ values: [3, 9], bust: true, dim: false });
    expect(loaded.ui.themeMode).toBe('light');
    expect(loaded.ui.accent).toBe('blue');
    expect(loaded.ui.muted).toBe(true);
    expect(loaded.ui.aiDifficulty).toBe('medium');
    expect(loaded.lifetime[0]).toMatchObject({ wins: 0, streak: 2 });
    expect(loaded.timer).toEqual({ remainingMs: 0, endsAt: null });
  });

  it('migrates a legacy v3 save', () => {
    store.setItem(
      'pig-game-v3',
      JSON.stringify({
        scores: [42, 17],
        activePlayer: 1,
        currentScore: 8,
        playing: true,
        winScore: 150,
        twoDice: true,
        doublesBonus: true,
        timerEnabled: true,
        timerDuration: 45,
        timeLeft: 30,
        names: ['Legacy A', 'Legacy B'],
        vsAi: false,
        muted: true,
        mode: 'dark',
        accent: 'emerald',
        lastDice: [3, 4],
        matchStats: { turns: 7, rolls: 19, busts: 3, biggestTurn: 24, biggestTurnPlayer: 0 },
        history: [{ text: 'Legacy A rolled 3 & 4 (+7)', type: 'roll' }],
        stats: [{ wins: 2, streak: 1, bestStreak: 3, bestTurn: 20 }, { wins: 1 }],
        undoSnapshot: { currentScore: 0, lastDice: [2, 2], lastDiceBust: false, lastDiceDim: false, delta: 8 },
        undoUsedThisTurn: true,
      }),
    );

    const now = 1_700_000_000_000;
    const loaded = loadLocalState(now);
    expect(loaded.version).toBe(LOCAL_STATE_VERSION);
    expect(loaded.names).toEqual(['Legacy A', 'Legacy B']);
    expect(loaded.match.players.map(player => player.score)).toEqual([42, 17]);
    expect(loaded.match.activeSeat).toBe(1);
    expect(loaded.match.players[1].current).toBe(8);
    expect(loaded.match.config).toEqual({
      targetScore: 150,
      twoDice: true,
      doublesBonus: true,
      timerEnabled: true,
      timerDuration: 45,
    });
    expect(loaded.match.dice).toEqual({ values: [3, 4], bust: false, dim: false });
    expect(loaded.match.stats).toEqual({
      turns: 7,
      rolls: 19,
      busts: 3,
      biggestTurn: 24,
      biggestTurnSeat: 0,
    });
    expect(loaded.match.history).toHaveLength(1);
    expect(loaded.ui).toMatchObject({
      themeMode: 'dark',
      accent: 'emerald',
      muted: true,
      vsAi: false,
    });
    expect(loaded.timer.remainingMs).toBe(30_000);
    expect(loaded.timer.endsAt).toBe(now + 30_000);
    expect(loaded.undo.used).toBe(true);
    expect(loaded.undo.snapshot?.delta).toBe(8);
    expect(loaded.lifetime[0]).toMatchObject({ wins: 2, streak: 1, bestStreak: 3, bestTurn: 20 });
  });

  it('imports wins from the oldest stats keys when no newer save exists', () => {
    store.setItem('pig-stats', JSON.stringify({ p0: 4, p1: 2 }));
    const loaded = loadLocalState();
    expect(loaded.lifetime[0].wins).toBe(4);
    expect(loaded.lifetime[1].wins).toBe(2);
  });

  it('survives malformed JSON without throwing', () => {
    store.setItem('pig-game-v4', '{not-json');
    store.setItem('pig-game-v3', '{also-broken');
    expect(() => loadLocalState()).not.toThrow();
    expect(loadLocalState().names).toEqual(['Player 1', 'Player 2']);
  });
});
