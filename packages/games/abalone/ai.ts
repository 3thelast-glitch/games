import { chooseMove, type AIOptions } from '../../core/src/ai.ts';
import { asPlugin, isGameOver, type Difficulty } from '../../core/src/game.ts';
import { abaloneEngine } from './rules.ts';
import type { AbaloneMove, AbaloneState } from './state.ts';
import { moveInfos } from './tactics.ts';
import { newSearchContext, searchRoot } from './search.ts';

export const abaloneAI = (state: AbaloneState, difficulty: Difficulty, options?: AIOptions) =>
  chooseMove(asPlugin(abaloneEngine), state, difficulty, options) as AbaloneMove | null;

export interface AbaloneExpertOptions extends AIOptions {
  /** Cap on iterative-deepening depth (tests use Astra's fixed depth 3). */
  maxDepth?: number;
}

/**
 * Dedicated Abalone expert (Astra design, 2027-01-01). The worker routes
 * only Hard here; Easy/Medium keep the generic AI, matching the precedent
 * Aziz set for Gomoku/Checkers/Morris/Dots. Phase budgets (Astra):
 * opening (ply < 12, no ejections yet) 550ms, midgame 700ms, endgame
 * (either side has ejected four or more) 750ms; AIOptions.budgetMs
 * overrides for tests and benchmarks. An immediate sixth ejection is
 * always taken without searching.
 */
export function chooseAbaloneExpertMove(
  state: AbaloneState,
  difficulty: Difficulty,
  options: AbaloneExpertOptions = {},
): AbaloneMove | null {
  void difficulty;
  if (isGameOver(state)) return null;
  const infos = moveInfos(state);
  if (!infos.length) return null;
  if (infos.length === 1) return infos[0].move;
  const win = infos.find((i) => i.next.winner === state.turn);
  if (win) return win.move;

  const now = options.now ?? Date.now;
  const endgame = state.captured[0] >= 4 || state.captured[1] >= 4;
  const opening = state.ply < 12 && state.captured[0] + state.captured[1] === 0;
  const budgetMs = options.budgetMs ?? (endgame ? 750 : opening ? 550 : 700);
  const ctx = newSearchContext(budgetMs, now);
  const result = searchRoot(ctx, state, options.maxDepth ?? 12);
  return result?.move ?? infos[0].move;
}
