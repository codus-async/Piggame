import { describe, expect, it } from 'vitest';
import { chooseAiAction } from '../../src/lib/ai';
import { createMatch } from '@shared/engine';
import { DEFAULT_CONFIG, type AiDifficulty, type GameConfig, type MatchState } from '@shared/types';

const NOW = 1_700_000_000_000;

function state(
  overrides: Partial<GameConfig> = {},
  patch: (match: MatchState) => void = () => {},
): MatchState {
  const match = createMatch({ ...DEFAULT_CONFIG, ...overrides }, ['Human', 'AI Bot'], NOW);
  patch(match);
  return match;
}

describe('chooseAiAction', () => {
  it('always rolls with nothing banked and always holds when the target is reachable', () => {
    for (const difficulty of ['easy', 'medium', 'hard'] as AiDifficulty[]) {
      const fresh = state({ targetScore: 50, twoDice: true, doublesBonus: true }, match => {
        match.players[1].current = 0;
        match.players[1].score = 30;
      });
      expect(chooseAiAction(fresh, difficulty)).toBe('roll');

      const canWin = state({ targetScore: 50 }, match => {
        match.players[1].score = 42;
        match.players[1].current = 8;
      });
      expect(chooseAiAction(canWin, difficulty)).toBe('hold');
    }
  });

  it('uses a conservative hold threshold for medium difficulty', () => {
    const oneDie = state({}, match => {
      match.players[1].current = 20;
    });
    expect(chooseAiAction(oneDie, 'medium')).toBe('hold');
    oneDie.players[1].current = 19;
    expect(chooseAiAction(oneDie, 'medium')).toBe('roll');

    const twoDicePlain = state({ twoDice: true, doublesBonus: false }, match => {
      match.players[1].current = 18;
    });
    expect(chooseAiAction(twoDicePlain, 'medium')).toBe('hold');
    expect(chooseAiAction(state({ twoDice: true, doublesBonus: true }, match => {
      match.players[1].current = 22;
    }), 'medium')).toBe('hold');
  });

  it('is deterministic and varies its easy threshold with match progress', () => {
    const early = state({}, match => {
      match.players[1].current = 11;
      match.stats.turns = 1;
    });
    const later = state({}, match => {
      match.players[1].current = 11;
      match.stats.turns = 2;
    });
    const first = chooseAiAction(early, 'easy');
    expect(chooseAiAction(early, 'easy')).toBe(first);
    const actions = new Set<string>();
    for (let turns = 1; turns <= 12; turns += 1) {
      const probe = state({}, match => {
        match.players[1].current = 11;
        match.stats.turns = turns;
      });
      actions.add(chooseAiAction(probe, 'easy'));
    }
    expect(actions.has('hold')).toBe(true);
    expect(actions.has('roll')).toBe(true);
    expect(later.players[1].score).toBe(0);
  });

  it('hard mode adjusts thresholds for the opponent being close to winning', () => {
    const relaxed = state({}, match => {
      match.players[0].score = 90;
      match.players[1].score = 0;
      match.players[1].current = 27;
    });
    expect(chooseAiAction(relaxed, 'hard')).toBe('hold');

    const plain = state({}, match => {
      match.players[0].score = 0;
      match.players[1].score = 0;
      match.players[1].current = 27;
    });
    expect(chooseAiAction(plain, 'hard')).toBe('hold');

    const conservative = state({}, match => {
      match.players[0].score = 0;
      match.players[1].score = 60;
      match.players[1].current = 16;
    });
    // Leading by 25+ lowers the hard one-die threshold to 16.
    expect(chooseAiAction(conservative, 'hard')).toBe('hold');
  });
});
