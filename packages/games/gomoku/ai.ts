import { chooseMove, type AIOptions } from '../../core/src/ai.ts';
import { asPlugin, type Difficulty, type Player } from '../../core/src/game.ts';
import { gomokuEngine } from './rules.ts';
import type { GomokuState, GomokuMove } from './state.ts';
import { CENTER, forkMoves, winningMoves } from './tactics.ts';
import { evaluatePosition } from './patterns.ts';
import { POLICIES, rankedRootMoves, searchRoot } from './search.ts';

export const gomokuAI = (state: GomokuState, difficulty: Difficulty, options?: AIOptions) =>
  chooseMove(asPlugin(gomokuEngine), state, difficulty, options) as GomokuMove | null;

const toMove = (at: number): GomokuMove => ({
  row: Math.floor(at / 15),
  col: at % 15,
});

/** Best-scoring cell of a set, by the pattern evaluation after playing it. */
function bestOf(board: GomokuState['board'], cells: number[], side: Player): number {
  let best = cells[0];
  let bestScore = -Infinity;
  for (const at of cells) {
    board[at] = side;
    const s = evaluatePosition(board, side);
    board[at] = null;
    if (s > bestScore) {
      bestScore = s;
      best = at;
    }
  }
  return best;
}

const EASY_WEIGHTS = [0.55, 0.25, 0.15, 0.05] as const;

/**
 * Dedicated Gomoku expert. Tactical duties come first at every difficulty —
 * take an immediate win, block a single opponent winning intersection, play a
 * fork, answer an opponent fork — then a pattern-guided alpha-beta search with
 * per-difficulty depth and time budgets (see POLICIES in search.ts). Easy keeps
 * the tactical duties but picks among its four best moves with fixed weights,
 * so it errs like a human instead of playing uniformly at random.
 */
export function chooseGomokuExpertMove(
  state: GomokuState,
  difficulty: Difficulty,
  options: AIOptions = {},
): GomokuMove | null {
  if (state.winner !== null || state.drawReason) return null;
  const board = [...state.board];
  const side = state.turn;
  const other = (1 - side) as Player;
  if (board.every((c) => c === null)) return toMove(CENTER);

  // 1. Immediate win.
  const wins = winningMoves(board, side);
  if (wins.length) return toMove(wins.length === 1 ? wins[0] : bestOf(board, wins, side));

  // 2. Opponent winning intersections: one must be blocked; two or more is a
  //    forced loss — block the strongest continuation and play on.
  const oppWins = winningMoves(board, other);
  if (oppWins.length === 1) return toMove(oppWins[0]);
  if (oppWins.length >= 2) return toMove(bestOf(board, oppWins, side));

  // 3. Own fork (double threat) is a forced win unless the opponent answers
  //    with a faster four-threat; the search below arbitrates contested cases.
  const myForks = forkMoves(board, side);
  const oppForks = forkMoves(board, other);
  if (myForks.length && !oppForks.length) return toMove(bestOf(board, myForks, side));

  const policy = POLICIES[difficulty];
  const now = options.now ?? Date.now;
  const budget = options.budgetMs ?? policy.budgetMs;

  if (difficulty === 'easy') {
    const ranked = rankedRootMoves(board, side, policy, now);
    if (!ranked.length) return null;
    const rand = (options.random ?? Math.random)();
    let acc = 0;
    for (let i = 0; i < Math.min(EASY_WEIGHTS.length, ranked.length); i++) {
      acc += EASY_WEIGHTS[i];
      if (rand <= acc) return toMove(ranked[i].move);
    }
    return toMove(ranked[ranked.length - 1].move);
  }

  const result = searchRoot(board, side, policy, now, budget);
  return result ? toMove(result.move) : null;
}
