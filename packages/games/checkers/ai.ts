import { chooseMove, type AIOptions } from '../../core/src/ai.ts';
import { asPlugin, isGameOver, type Difficulty } from '../../core/src/game.ts';
import { checkersEngine } from './rules.ts';
import { checkersPosition, type CheckersState, type CheckersMove } from './state.ts';
import { completeMoves } from './tactics.ts';
import { evaluateCheckers } from './evaluate.ts';
import { newSearchContext, searchRoot } from './search.ts';

export const checkersAI = (state: CheckersState, difficulty: Difficulty, options?: AIOptions) =>
  chooseMove(asPlugin(checkersEngine), state, difficulty, options) as CheckersMove | null;

/**
 * Dedicated checkers expert (Astra design, 2026-12-30). The worker routes
 * only Hard here; Easy/Medium keep the generic AI, matching the Gomoku
 * precedent Aziz set. Internally the expert still honours a difficulty
 * mapping so tests and benchmarks can exercise every level:
 *   easy   — depth 1, 60ms, weighted pick among the best 3 (65/25/10) with a
 *            position-seeded RNG; an immediate win is always taken. (Astra's
 *            caveat stands: no shallow search can promise never to miss a
 *            deep forced win — what is guaranteed is rule legality, since
 *            mandatory captures are the only moves generated.)
 *   medium — depth 4, 250ms.
 *   hard   — iterative deepening to 8 full moves (12 in the endgame),
 *            750ms budget (AIOptions.budgetMs overrides for benchmarks).
 * The return value is the FIRST STEP of the best complete move; mid-chain
 * (forcedFrom) the engine calls again and the expert continues the chain.
 */
export function chooseCheckersExpertMove(
  state: CheckersState,
  difficulty: Difficulty,
  options: AIOptions & { maxDepth?: number } = {},
): CheckersMove | null {
  if (isGameOver(state)) return null;
  const moves = completeMoves(state);
  if (!moves.length) return null;
  if (moves.length === 1) return moves[0].steps[0];
  // Tactical ladder: an immediate win is never searched away.
  const win = moves.find((m) => m.end.winner === state.turn);
  if (win) return win.steps[0];

  const now = options.now ?? Date.now;
  if (difficulty === 'easy') {
    const scored = moves
      .map((m) => ({ m, score: evaluateCheckers(m.end, state.turn) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    let seed = 2166136261;
    for (const ch of checkersPosition(state)) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
    const roll = ((seed >>> 0) % 100) / 100;
    const pick = roll < 0.65 ? scored[0] : roll < 0.9 ? scored[1] : scored[2];
    return pick.m.steps[0];
  }
  const endgame = state.board.filter(Boolean).length <= 6;
  const budgetMs = options.budgetMs ?? (difficulty === 'medium' ? 250 : 750);
  const maxDepth = options.maxDepth ?? (difficulty === 'medium' ? 4 : endgame ? 12 : 8);
  const ctx = newSearchContext(budgetMs, now);
  const result = searchRoot(ctx, state, maxDepth);
  return (result?.move ?? moves[0]).steps[0];
}
