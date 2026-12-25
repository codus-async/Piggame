import type { AiDifficulty, MatchState } from '@shared/types';

export type AiAction = 'roll' | 'hold';

/**
 * Mirrors the original AI thresholds and deliberately keeps Easy imperfect.
 * The result is always a legal action; the caller still runs the shared engine.
 */
export function chooseAiAction(state: MatchState, difficulty: AiDifficulty): AiAction {
  const ai = state.players[1];
  const opponent = state.players[0];
  const aiScore = ai.score;
  const opponentScore = opponent.score;
  const turn = ai.current;
  const remaining = state.config.targetScore - aiScore;

  if (turn <= 0) return 'roll';
  if (aiScore + turn >= state.config.targetScore) return 'hold';

  let holdTarget = 20;

  if (difficulty === 'easy') {
    holdTarget = 11 + ((aiScore + state.stats.turns * 3) % 6);
  } else if (difficulty === 'medium') {
    holdTarget = state.config.twoDice
      ? state.config.doublesBonus
        ? 22
        : 18
      : 20;
    if (remaining < holdTarget) holdTarget = remaining;
  } else {
    if (state.config.twoDice) {
      const evBase = state.config.doublesBonus ? 240 : 200;
      holdTarget = Math.max(11, Math.round((evBase - aiScore) / 11));
    } else {
      holdTarget = 20;
    }
    const opponentRemaining = state.config.targetScore - opponentScore;
    if (opponentRemaining <= 20) {
      holdTarget = Math.max(holdTarget, remaining <= 28 ? remaining : holdTarget + 7);
    } else if (aiScore - opponentScore >= 25) {
      holdTarget = Math.max(10, holdTarget - 4);
    }
  }

  return turn >= holdTarget ? 'hold' : 'roll';
}
