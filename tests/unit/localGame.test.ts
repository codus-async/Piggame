import { describe, expect, it } from 'vitest';
import {
  LOCAL_STATE_VERSION,
  createInitialLocalState,
  localGameReducer,
  type LocalState,
} from '../../src/lib/localGame';

const NOW = 1_700_000_000_000;

function fresh(now = NOW): LocalState {
  return createInitialLocalState(now);
}

describe('local game reducer: rolling, holding and undo', () => {
  it('resolves a safe roll, then allows exactly one undo that turn', () => {
    let state = localGameReducer(fresh(), { type: 'ROLL_RESOLVE', dice: [4], now: NOW + 1000 });
    expect(state.match.players[0].current).toBe(4);
    expect(state.undo.snapshot).not.toBeNull();
    expect(state.lifetime[0].totalRolls).toBe(1);

    state = localGameReducer(state, { type: 'UNDO', now: NOW + 2000 });
    expect(state.match.players[0].current).toBe(0);
    expect(state.match.dice.values).toEqual([]);
    expect(state.undo.used).toBe(true);
    expect(state.undo.snapshot).toBeNull();
    expect(state.lifetime[0].totalRolls).toBe(0);

    const again = localGameReducer(state, { type: 'UNDO', now: NOW + 3000 });
    expect(again).toBe(state);

    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [5], now: NOW + 4000 });
    expect(state.match.players[0].current).toBe(5);
    // A fresh snapshot is recorded, but undo stays spent for the rest of the turn.
    expect(state.undo.used).toBe(true);
    expect(state.undo.snapshot).not.toBeNull();
    const blocked = localGameReducer(state, { type: 'UNDO', now: NOW + 5000 });
    expect(blocked).toBe(state);

    // Holding ends the turn and gives the next player a fresh undo.
    state = localGameReducer(state, { type: 'HOLD', now: NOW + 6000 });
    expect(state.undo.used).toBe(false);
    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [2], now: NOW + 7000 });
    expect(state.undo.used).toBe(false);
    state = localGameReducer(state, { type: 'UNDO', now: NOW + 8000 });
    expect(state.match.players[1].current).toBe(0);
    expect(state.undo.used).toBe(true);
  });

  it('does not offer undo after a bust or hold and resets it for the next turn', () => {
    let state = localGameReducer(fresh(), { type: 'ROLL_RESOLVE', dice: [6], now: NOW + 1 });
    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [1], now: NOW + 2 });
    expect(state.match.activeSeat).toBe(1);
    expect(state.undo.snapshot).toBeNull();
    expect(state.lifetime[0].busts).toBe(1);
    expect(state.lifetime[0].totalRolls).toBe(2);

    state = localGameReducer(state, { type: 'UNDO', now: NOW + 3 });
    expect(state.match.activeSeat).toBe(1);

    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [3], now: NOW + 4 });
    state = localGameReducer(state, { type: 'HOLD', now: NOW + 5 });
    expect(state.match.players[1].score).toBe(3);
    expect(state.match.activeSeat).toBe(0);
    expect(state.undo.snapshot).toBeNull();
    expect(state.lifetime[1].bestTurn).toBe(3);
  });

  it('holds and updates lifetime stats, including streaks on a win', () => {
    let state = fresh();
    state = localGameReducer(state, { type: 'SET_CONFIG', patch: { targetScore: 50 }, now: NOW });
    state.match.players[0].score = 46;
    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [4], now: NOW + 1 });
    state = localGameReducer(state, { type: 'HOLD', now: NOW + 2 });
    expect(state.match.phase).toBe('finished');
    expect(state.match.winner).toBe(0);
    expect(state.victoryDismissed).toBe(false);
    expect(state.lifetime[0]).toMatchObject({ wins: 1, streak: 1, bestStreak: 1, bestTurn: 4 });

    state = localGameReducer(state, { type: 'DISMISS_VICTORY' });
    expect(state.victoryDismissed).toBe(true);

    // New game keeps config and names but clears match and victory flag.
    state = localGameReducer(state, { type: 'NEW_GAME', now: NOW + 10 });
    expect(state.match.phase).toBe('playing');
    expect(state.match.players[0].score).toBe(0);
    expect(state.match.config.targetScore).toBe(50);
    expect(state.victoryDismissed).toBe(false);
    expect(state.lifetime[0].wins).toBe(1);
  });

  it('ignores invalid actions such as holding with zero points', () => {
    const state = fresh();
    expect(localGameReducer(state, { type: 'HOLD', now: NOW + 1 })).toBe(state);
    expect(localGameReducer(state, { type: 'UNDO', now: NOW + 1 })).toBe(state);
  });
});

describe('local game reducer: timer', () => {
  it('runs and resets the deadline when a turn changes', () => {
    let state = fresh(NOW);
    state = localGameReducer(state, {
      type: 'SET_CONFIG',
      patch: { timerEnabled: true, timerDuration: 30 },
      now: NOW,
    });
    expect(state.timer.endsAt).toBe(NOW + 30_000);

    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [1], now: NOW + 5_000 });
    expect(state.match.activeSeat).toBe(1);
    expect(state.timer.endsAt).toBe(NOW + 35_000);

    state = localGameReducer(state, { type: 'TICK', now: NOW + 10_000 });
    expect(state.timer.remainingMs).toBe(25_000);

    // Timeout skips a player with zero current and resets the next turn clock.
    state = localGameReducer(state, { type: 'TICK', now: NOW + 36_000 });
    expect(state.match.activeSeat).toBe(0);
    expect(state.match.lastEvent?.type).toBe('timeout');
    expect(state.timer.endsAt).toBe(NOW + 66_000);
  });

  it('auto-holds unbanked points on timeout and can finish the game', () => {
    let state = fresh(NOW);
    state = localGameReducer(state, {
      type: 'SET_CONFIG',
      patch: { timerEnabled: true, timerDuration: 15, targetScore: 50 },
      now: NOW,
    });
    state.match.players[0].score = 45;
    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [5], now: NOW + 2_000 });
    expect(state.match.players[0].current).toBe(5);
    state = localGameReducer(state, { type: 'TICK', now: NOW + 20_000 });
    expect(state.match.phase).toBe('finished');
    expect(state.match.winner).toBe(0);
    expect(state.match.lastEvent).toMatchObject({ type: 'win', reason: 'timeout' });
    expect(state.timer.endsAt).toBeNull();
    expect(state.victoryDismissed).toBe(false);
  });

  it('freezes the remaining time while paused and resumes from the same point', () => {
    let state = fresh(NOW);
    state = localGameReducer(state, {
      type: 'SET_CONFIG',
      patch: { timerEnabled: true, timerDuration: 30 },
      now: NOW,
    });
    state = localGameReducer(state, { type: 'PAUSE_CLOCK', now: NOW + 10_000 });
    expect(state.timer.remainingMs).toBe(20_000);
    expect(state.timer.endsAt).toBeNull();

    // Time passing while paused never expires the turn.
    state = localGameReducer(state, { type: 'TICK', now: NOW + 999_999 });
    expect(state.match.players[0].current).toBe(0);
    expect(state.match.lastEvent).toBeNull();

    state = localGameReducer(state, { type: 'RESUME_CLOCK', now: NOW + 100_000 });
    expect(state.timer.endsAt).toBe(NOW + 120_000);
  });
});

describe('local game reducer: settings, AI and meta actions', () => {
  it('patches config and normalizes dependent settings', () => {
    let state = fresh();
    state = localGameReducer(state, {
      type: 'SET_CONFIG',
      patch: { twoDice: true, doublesBonus: true, targetScore: 150 },
      now: NOW,
    });
    expect(state.match.config).toMatchObject({
      targetScore: 150,
      twoDice: true,
      doublesBonus: true,
    });

    state = localGameReducer(state, {
      type: 'SET_CONFIG',
      patch: { twoDice: false },
      now: NOW,
    });
    expect(state.match.config.twoDice).toBe(false);
    expect(state.match.config.doublesBonus).toBe(false);
  });

  it('switches vs AI mode, renames only human seats and keeps AI named', () => {
    let state = fresh();
    state = localGameReducer(state, { type: 'SET_VS_AI', value: true, now: NOW });
    expect(state.match.players[1].name).toBe('AI Bot');
    expect(state.ui.vsAi).toBe(true);

    state = localGameReducer(state, { type: 'RENAME_PLAYER', seat: 1, name: 'Bob' });
    expect(state.match.players[1].name).toBe('AI Bot');
    expect(state.names[1]).toBe('Player 2');

    state = localGameReducer(state, { type: 'SET_VS_AI', value: false, now: NOW });
    expect(state.match.players[1].name).toBe('Player 2');

    state = localGameReducer(state, { type: 'RENAME_PLAYER', seat: 1, name: '  Bob  ' });
    expect(state.match.players[1].name).toBe('Bob');
    expect(state.names[1]).toBe('Bob');
  });

  it('handles appearance, mute, history, stats reset, roll-start freeze and config persistence', () => {
    let state = fresh();
    state = localGameReducer(state, { type: 'SET_THEME', value: 'dark' });
    state = localGameReducer(state, { type: 'SET_ACCENT', value: 'emerald' });
    state = localGameReducer(state, { type: 'SET_MUTED', value: true });
    state = localGameReducer(state, { type: 'SET_AI_DIFFICULTY', value: 'hard' });
    expect(state.ui).toEqual({
      themeMode: 'dark',
      accent: 'emerald',
      muted: true,
      vsAi: false,
      aiDifficulty: 'hard',
    });
    expect(state.version).toBe(LOCAL_STATE_VERSION);

    state = localGameReducer(state, {
      type: 'SET_CONFIG',
      patch: { timerEnabled: true, timerDuration: 15 },
      now: NOW,
    });
    state = localGameReducer(state, { type: 'ROLL_START', now: NOW + 4_000 });
    expect(state.timer.endsAt).toBeNull();
    expect(state.timer.remainingMs).toBe(11_000);
    state = localGameReducer(state, { type: 'ROLL_RESOLVE', dice: [3], now: NOW + 5_000 });
    expect(state.timer.endsAt).toBe(NOW + 16_000);
    expect(state.match.history.length).toBe(1);

    state = localGameReducer(state, { type: 'CLEAR_HISTORY' });
    expect(state.match.history).toEqual([]);

    state = localGameReducer(state, { type: 'RESET_STATS' });
    expect(state.lifetime[0].totalRolls).toBe(0);
    expect(state.lifetime[1].totalRolls).toBe(0);
  });
});
