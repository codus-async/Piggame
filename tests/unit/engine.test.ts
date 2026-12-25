import { describe, expect, it } from 'vitest';
import {
  GameRuleError,
  applyConfig,
  configWithPatch,
  createMatch,
  createRematch,
  diceCount,
  normalizeConfig,
  resolveHold,
  resolveRoll,
  resolveTimeout,
  resolveUndo,
  rollDice,
  sanitizeName,
  undoSnapshotFor,
} from '@shared/engine';
import { DEFAULT_CONFIG, type GameConfig, type MatchState } from '@shared/types';

const NOW = 1_700_000_000_000;

function config(overrides: Partial<GameConfig> = {}): GameConfig {
  return { ...DEFAULT_CONFIG, ...overrides };
}

function playing(overrides: Partial<GameConfig> = {}): MatchState {
  return createMatch(config(overrides), ['Alice', 'Bob'], NOW);
}

function expectRuleError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(GameRuleError);
    expect((error as GameRuleError).code).toBe(code);
    return;
  }
  throw new Error(`Expected GameRuleError ${code}`);
}

describe('createMatch and names', () => {
  it('creates a clean match with defaults', () => {
    const match = createMatch(DEFAULT_CONFIG, ['Alice', 'Bob'], NOW);
    expect(match.phase).toBe('playing');
    expect(match.activeSeat).toBe(0);
    expect(match.winner).toBeNull();
    expect(match.players).toEqual([
      { name: 'Alice', score: 0, current: 0 },
      { name: 'Bob', score: 0, current: 0 },
    ]);
    expect(match.eventSeq).toBe(0);
    expect(match.turnIndex).toBe(1);
    expect(match.settingsLocked).toBe(false);
    expect(match.dice).toEqual({ values: [], bust: false, dim: false });
  });

  it('sanitizes names and falls back when empty', () => {
    expect(sanitizeName('  Ada\u0000  Lovelace  ', 'X')).toBe('Ada Lovelace');
    expect(sanitizeName('   ', 'Player 1')).toBe('Player 1');
    expect(sanitizeName('abcdefghijklmnopqrstuvwxyz', 'X')).toHaveLength(16);
    expect(createMatch(DEFAULT_CONFIG, ['   ', 'Bob'], NOW).players[0].name).toBe('Player 1');
  });

  it('starts a rematch with the same config, names and event sequence continuity', () => {
    const first = resolveRoll(playing(), 0, [4], NOW + 1);
    const finished = resolveHold(first, 0, NOW + 2);
    const rematch = createRematch(finished, NOW + 3);
    expect(rematch.players[0].name).toBe('Alice');
    expect(rematch.players[1].name).toBe('Bob');
    expect(rematch.players[0].score).toBe(0);
    expect(rematch.phase).toBe('playing');
    expect(rematch.eventSeq).toBe(finished.eventSeq + 1);
    expect(rematch.lastEvent?.type).toBe('rematch');
    expect(rematch.settingsLocked).toBe(finished.settingsLocked);
    expect(rematch.activeSeat).toBe(0);
  });
});

describe('resolveRoll', () => {
  it('adds a safe single-die roll and keeps the turn', () => {
    const match = resolveRoll(playing(), 0, [4], NOW + 1);
    expect(match.players[0].current).toBe(4);
    expect(match.players[0].score).toBe(0);
    expect(match.activeSeat).toBe(0);
    expect(match.settingsLocked).toBe(true);
    expect(match.lastEvent).toMatchObject({ type: 'roll', seat: 0, dice: [4], delta: 4 });
    expect(match.history[0]?.text).toContain('Alice rolled 4 (+4)');
  });

  it('does not mutate the previous state', () => {
    const before = playing();
    const snapshot = structuredClone(before);
    resolveRoll(before, 0, [5], NOW);
    expect(before).toEqual(snapshot);
  });

  it('busts and passes the turn when any die shows one', () => {
    const first = resolveRoll(playing(), 0, [5], NOW + 1);
    const second = resolveRoll(first, 0, [2], NOW + 2);
    const bust = resolveRoll(second, 0, [1], NOW + 3);
    expect(bust.players[0].current).toBe(0);
    expect(bust.players[0].score).toBe(0);
    expect(bust.activeSeat).toBe(1);
    expect(bust.dice.bust).toBe(true);
    expect(bust.lastEvent).toMatchObject({ type: 'bust', seat: 0, delta: 7 });
    expect(bust.stats.busts).toBe(1);
  });

  it('handles two-dice snakes eyes: wipes the bank and current and passes the turn', () => {
    const cfg = config({ twoDice: true, doublesBonus: true });
    let match = createMatch(cfg, ['Alice', 'Bob'], NOW);
    match = resolveHold(resolveRoll(match, 0, [5, 4], NOW + 1), 0, NOW + 2);
    // Seat 1 takes a short turn so seat 0 gets another turn with points already banked.
    match = resolveHold(resolveRoll(match, 1, [2, 3], NOW + 3), 1, NOW + 4);
    expect(match.activeSeat).toBe(0);
    expect(match.players[0].score).toBe(9);

    match = resolveRoll(match, 0, [4, 6], NOW + 5);
    expect(match.players[0].current).toBe(10);
    const snake = resolveRoll(match, 0, [1, 1], NOW + 6);
    expect(snake.players[0].score).toBe(0);
    expect(snake.players[0].current).toBe(0);
    expect(snake.activeSeat).toBe(1);
    expect(snake.dice.bust).toBe(true);
    expect(snake.lastEvent).toMatchObject({ type: 'snakeEyes', seat: 0, dice: [1, 1] });
    expect(snake.stats.busts).toBe(1);
  });

  it('applies doubles x2 only when enabled and doubles are not snake eyes', () => {
    const plain = resolveRoll(playing({ twoDice: true, doublesBonus: false }), 0, [4, 4], NOW);
    expect(plain.players[0].current).toBe(8);
    expect(plain.lastEvent?.type).toBe('doubles');
    expect(plain.lastEvent?.message).toContain('doubles (+8)');

    const doubled = resolveRoll(playing({ twoDice: true, doublesBonus: true }), 0, [4, 4], NOW);
    expect(doubled.players[0].current).toBe(16);
    expect(doubled.lastEvent).toMatchObject({ type: 'doubles', delta: 16 });
    expect(doubled.lastEvent?.message).toContain('doubles ×2 (+16)');
  });

  it('busts two dice when exactly one die is a one', () => {
    const bust = resolveRoll(playing({ twoDice: true }), 0, [1, 6], NOW);
    expect(bust.dice.bust).toBe(true);
    expect(bust.players[0].current).toBe(0);
    expect(bust.activeSeat).toBe(1);
    expect(bust.lastEvent?.type).toBe('bust');
  });

  it('rejects out-of-turn rolls, finished matches and malformed dice', () => {
    expectRuleError(() => resolveRoll(playing(), 1, [3], NOW), 'NOT_YOUR_TURN');
    expectRuleError(() => resolveRoll(playing(), 0, [0], NOW), 'INVALID_DICE');
    expectRuleError(() => resolveRoll(playing(), 0, [3, 4], NOW), 'INVALID_DICE');
    expectRuleError(() => resolveRoll(playing({ twoDice: true }), 0, [3], NOW), 'INVALID_DICE');

    const almost = playing({ targetScore: 50 });
    almost.players[0].score = 46;
    const finished = resolveHold(
      resolveRoll(almost, 0, [5], NOW),
      0,
      NOW,
    );
    expect(finished.phase).toBe('finished');
    expectRuleError(() => resolveRoll(finished, 1, [2], NOW), 'GAME_OVER');
  });
});

describe('resolveHold and win conditions', () => {
  it('banks current points, records stats and passes the turn', () => {
    const rolled = resolveRoll(playing(), 0, [5], NOW + 1);
    const held = resolveHold(rolled, 0, NOW + 2);
    expect(held.players[0]).toEqual({ name: 'Alice', score: 5, current: 0 });
    expect(held.activeSeat).toBe(1);
    expect(held.turnIndex).toBe(2);
    expect(held.stats.turns).toBe(2);
    expect(held.stats.biggestTurn).toBe(5);
    expect(held.stats.biggestTurnSeat).toBe(0);
    expect(held.dice.dim).toBe(true);
    expect(held.lastEvent).toMatchObject({ type: 'hold', seat: 0, delta: 5 });
  });

  it('wins immediately once the target is reached, even on the exact target', () => {
    const near = playing({ targetScore: 50 });
    near.players[0].score = 45;
    const rolled = resolveRoll(near, 0, [5], NOW + 1);
    const won = resolveHold(rolled, 0, NOW + 2);
    expect(won.phase).toBe('finished');
    expect(won.winner).toBe(0);
    expect(won.players[0].score).toBe(50);
    expect(won.lastEvent?.type).toBe('win');
    expect(won.lastEvent?.message).toContain('wins with 50');
  });

  it('rejects holding without unbanked points or out of turn', () => {
    expectRuleError(() => resolveHold(playing(), 0, NOW), 'NOTHING_TO_HOLD');
    const rolled = resolveRoll(playing(), 0, [4], NOW);
    expectRuleError(() => resolveHold(rolled, 1, NOW), 'NOT_YOUR_TURN');
  });
});

describe('undo snapshots', () => {
  it('restores the previous current, dice and roll count for the latest safe roll', () => {
    const before = resolveRoll(playing({ twoDice: true }), 0, [3, 5], NOW + 1);
    const after = resolveRoll(before, 0, [2, 6], NOW + 2);
    const snapshot = undoSnapshotFor(before, after.lastEvent);
    expect(snapshot).not.toBeNull();

    const undone = resolveUndo(after, 0, snapshot!, NOW + 3);
    expect(undone.players[0].current).toBe(8);
    expect(undone.dice.values).toEqual([3, 5]);
    expect(undone.stats.rolls).toBe(1);
    expect(undone.lastEvent?.type).toBe('undo');
    expect(undone.lastEvent?.delta).toBe(8);
  });

  it('offers snapshots only for roll and doubles events', () => {
    const safe = resolveRoll(playing(), 0, [4], NOW);
    expect(undoSnapshotFor(playing(), safe.lastEvent)).not.toBeNull();
    const bust = resolveRoll(safe, 0, [1], NOW);
    expect(undoSnapshotFor(safe, bust.lastEvent)).toBeNull();
    const held = resolveHold(safe, 0, NOW);
    expect(undoSnapshotFor(safe, held.lastEvent)).toBeNull();
  });

  it('rejects stale or empty snapshots', () => {
    let match = resolveRoll(playing(), 0, [4], NOW);
    match = resolveHold(match, 0, NOW);
    match = resolveRoll(match, 1, [3], NOW);
    const fresh = resolveRoll(match, 1, [2], NOW);
    const snapshot = undoSnapshotFor(match, fresh.lastEvent)!;
    expect(snapshot.turnIndex).toBe(2);
    expectRuleError(() => resolveUndo(fresh, 0, snapshot, NOW), 'NOT_YOUR_TURN');
    expectRuleError(
      () => resolveUndo(fresh, 1, { ...snapshot, turnIndex: 1 }, NOW),
      'INVALID_UNDO',
    );
  });
});

describe('resolveTimeout', () => {
  it('auto-holds unbanked points when time runs out', () => {
    const rolled = resolveRoll(playing({ timerEnabled: true }), 0, [6], NOW + 1);
    const timedOut = resolveTimeout(rolled, NOW + 2);
    expect(timedOut.players[0].score).toBe(6);
    expect(timedOut.players[0].current).toBe(0);
    expect(timedOut.activeSeat).toBe(1);
    expect(timedOut.lastEvent).toMatchObject({ type: 'hold', seat: 0, reason: 'timeout' });
    expect(timedOut.lastEvent?.message).toBe("Time's up — Alice held +6");
  });

  it('skips the turn when nothing is banked', () => {
    const timedOut = resolveTimeout(playing({ timerEnabled: true }), NOW + 2);
    expect(timedOut.activeSeat).toBe(1);
    expect(timedOut.players[0].score).toBe(0);
    expect(timedOut.lastEvent).toMatchObject({ type: 'timeout', seat: 0, reason: 'timeout' });
  });

  it('can win on the auto-hold and prefixes the win message', () => {
    const near = playing({ targetScore: 50, timerEnabled: true });
    near.players[0].score = 48;
    const rolled = resolveRoll(near, 0, [2], NOW + 1);
    const finished = resolveTimeout(rolled, NOW + 2);
    expect(finished.phase).toBe('finished');
    expect(finished.winner).toBe(0);
    expect(finished.lastEvent).toMatchObject({ type: 'win', reason: 'timeout' });
    expect(finished.lastEvent?.message).toBe("Time's up — Alice wins with 50!");
  });
});

describe('configuration helpers', () => {
  it('normalizes valid configs and disables doubles when two dice are off', () => {
    expect(
      normalizeConfig({
        targetScore: 150,
        twoDice: false,
        doublesBonus: true,
        timerEnabled: true,
        timerDuration: 60,
      }),
    ).toEqual({
      targetScore: 150,
      twoDice: false,
      doublesBonus: false,
      timerEnabled: true,
      timerDuration: 60,
    });
    expectRuleError(
      () =>
        normalizeConfig({
          ...DEFAULT_CONFIG,
          targetScore: 75,
        }),
      'INVALID_CONFIG',
    );
    expectRuleError(() => normalizeConfig(null), 'INVALID_CONFIG');
  });

  it('patches settings from the current match and applies them without touching scores', () => {
    const match = resolveRoll(playing(), 0, [4], NOW);
    const patched = configWithPatch(match, { twoDice: true, doublesBonus: true, targetScore: 150 });
    expect(patched).toMatchObject({
      targetScore: 150,
      twoDice: true,
      doublesBonus: true,
      timerEnabled: false,
    });
    const applied = applyConfig(match, patched);
    expect(applied.config).toEqual(patched);
    expect(applied.players[0].current).toBe(4);
    expect(applied.eventSeq).toBe(match.eventSeq);

    const single = applyConfig(
      resolveRoll(playing({ twoDice: true }), 0, [2, 3], NOW),
      config({ twoDice: false }),
    );
    expect(single.dice.values).toHaveLength(1);
    expect(single.dice.bust).toBe(false);
  });

  it('exposes dice counts and CSPRNG dice bounds', () => {
    expect(diceCount(config())).toBe(1);
    expect(diceCount(config({ twoDice: true }))).toBe(2);
    for (let index = 0; index < 40; index += 1) {
      expect(rollDice(1)).toHaveLength(1);
      const pair = rollDice(2);
      expect(pair).toHaveLength(2);
      for (const value of [...rollDice(1), ...pair]) {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(1);
        expect(value).toBeLessThanOrEqual(6);
      }
    }
  });
});
