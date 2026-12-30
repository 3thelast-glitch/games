import type { Difficulty, Player } from '../../core/src/game.ts';
import type { Cell } from '../shared/lines.ts';
import {
  allWinningMoves,
  candidateCells,
  completesFive,
  fourThreatMoves,
  openThreeEnds,
  CENTER,
  CELL_WINDOWS,
  WINDOWS,
} from './tactics.ts';
import { evaluatePosition, FIVE_SCORE } from './patterns.ts';

export interface DifficultyPolicy {
  maxDepth: number;
  forcingPlies: number;
  rootCap: number;
  nodeCap: number;
  budgetMs: number;
}

export const POLICIES: Record<Difficulty, DifficultyPolicy> = {
  easy: { maxDepth: 1, forcingPlies: 0, rootCap: 4, nodeCap: 6, budgetMs: 40 },
  medium: { maxDepth: 3, forcingPlies: 2, rootCap: 16, nodeCap: 10, budgetMs: 220 },
  hard: { maxDepth: 5, forcingPlies: 4, rootCap: 24, nodeCap: 12, budgetMs: 750 },
};

const WIN = FIVE_SCORE;
const TIMEOUT = Symbol('gomoku-timeout');

interface Ctx {
  deadline: number;
  now: () => number;
  nodes: number;
}

const ORDER_WEIGHTS = [0, 2, 20, 200, 5000, 0] as const;

/**
 * Cheap local ordering score: development value of the windows through the
 * target cell only (~20 windows), instead of a full-board evaluation. Used for
 * move ordering inside the search, where full evaluations are too expensive.
 */
function orderScore(board: Cell[], at: number, side: Player): number {
  const other = (1 - side) as Player;
  let score = 0;
  for (const wi of CELL_WINDOWS[at]) {
    const w = WINDOWS[wi];
    let own = 0;
    let opp = 0;
    for (const i of w) {
      if (board[i] === side) own++;
      else if (board[i] === other) opp++;
    }
    if (opp === 0) score += ORDER_WEIGHTS[own + 1];
    else if (own === 0) score += ORDER_WEIGHTS[opp];
  }
  return score;
}

function orderedCandidates(
  board: Cell[],
  side: Player,
  cap: number,
  restrictTo?: number[],
): number[] {
  const pool = restrictTo ?? candidateCells(board);
  return pool
    .map((at) => ({ at, s: orderScore(board, at, side) }))
    .sort((a, b) => b.s - a.s || Math.abs(a.at - CENTER) - Math.abs(b.at - CENTER))
    .slice(0, cap)
    .map((x) => x.at);
}

/**
 * Negamax with alpha-beta. Tactics are enforced at every node before pruning:
 * a side with an immediate win takes it; against exactly one opponent winning
 * intersection the only legal reply considered is the block (or a faster win,
 * already handled); against two or more the node is a proven loss.
 * `forcing` extends the search while four-threats are on the board.
 */
function search(
  board: Cell[],
  side: Player,
  depth: number,
  forcing: number,
  alpha: number,
  beta: number,
  ply: number,
  policy: DifficultyPolicy,
  ctx: Ctx,
): number {
  if ((++ctx.nodes & 1023) === 0 && ctx.now() > ctx.deadline) throw TIMEOUT;
  const other = (1 - side) as Player;

  // Opponent already has five on the board cannot happen (parent checks), but a
  // completed five by `side` was scored by the caller. Evaluate leaves.
  const wins = allWinningMoves(board);
  const myWins = side === 0 ? wins.p0 : wins.p1;
  if (myWins.length) return WIN - ply - 1; // side to move wins next ply
  const oppWins = side === 0 ? wins.p1 : wins.p0;
  if (oppWins.length >= 2) return -WIN + ply + 1; // unstoppable

  if (depth <= 0) {
    if (forcing > 0 && oppWins.length === 1) {
      // Forced sequence: must block, then keep extending while threats persist.
      const at = oppWins[0];
      board[at] = side;
      const v = completesFive(board, at, side)
        ? WIN - ply - 1
        : -search(board, other, 0, forcing - 1, -beta, -alpha, ply + 1, policy, ctx);
      board[at] = null;
      return v;
    }
    return evaluatePosition(board, side);
  }

  // Against an opponent live three, the only replies that hold the tempo are
  // blocking an end or countering with a four-threat of our own.
  let restrict: number[] | undefined;
  if (oppWins.length === 1) {
    restrict = oppWins;
  } else {
    const ends = openThreeEnds(board, other);
    if (ends.length) restrict = [...new Set([...ends, ...fourThreatMoves(board, side)])];
  }
  const moves = orderedCandidates(board, side, policy.nodeCap, restrict);
  if (!moves.length) return evaluatePosition(board, side);
  let best = -Infinity;
  for (const at of moves) {
    board[at] = side;
    const v = completesFive(board, at, side)
      ? WIN - ply - 1
      : -search(board, other, depth - 1, forcing, -beta, -alpha, ply + 1, policy, ctx);
    board[at] = null;
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

export interface SearchResult {
  move: number;
  score: number;
  completedDepth: number;
  nodes: number;
}

/**
 * Root search with iterative deepening. Returns the best move of the last
 * completed iteration; an unfinished iteration is discarded on timeout.
 */
export function searchRoot(
  board: Cell[],
  side: Player,
  policy: DifficultyPolicy,
  now: () => number = Date.now,
  budgetOverride?: number,
): SearchResult | null {
  const rootMoves = orderedCandidates(board, side, policy.rootCap);
  if (!rootMoves.length) return null;
  const ctx: Ctx = {
    deadline: now() + (budgetOverride ?? policy.budgetMs),
    now,
    nodes: 0,
  };
  let best: SearchResult = {
    move: rootMoves[0],
    score: orderScore(board, rootMoves[0], side),
    completedDepth: 0,
    nodes: 0,
  };
  for (let depth = 1; depth <= policy.maxDepth; depth++) {
    try {
      let iterBest = best.move;
      let iterScore = -Infinity;
      for (const at of rootMoves) {
        board[at] = side;
        const v = completesFive(board, at, side)
          ? WIN - 1
          : -search(board, (1 - side) as Player, depth - 1, policy.forcingPlies, -Infinity, Infinity, 1, policy, ctx);
        board[at] = null;
        if (v > iterScore) {
          iterScore = v;
          iterBest = at;
        }
        if (ctx.now() > ctx.deadline) throw TIMEOUT;
      }
      best = { move: iterBest, score: iterScore, completedDepth: depth, nodes: ctx.nodes };
    } catch (e) {
      if (e !== TIMEOUT) throw e;
      break;
    }
  }
  best.nodes = ctx.nodes;
  return best;
}

/** Ranked root moves (best first) at a fixed shallow depth — used by Easy's weighted pick. */
export function rankedRootMoves(
  board: Cell[],
  side: Player,
  policy: DifficultyPolicy,
  now: () => number = Date.now,
): { move: number; score: number }[] {
  const rootMoves = orderedCandidates(board, side, policy.rootCap);
  return rootMoves
    .map((at) => {
      board[at] = side;
      const v = completesFive(board, at, side) ? WIN - 1 : evaluatePosition(board, side);
      board[at] = null;
      return { move: at, score: v };
    })
    .sort((a, b) => b.score - a.score);
}
