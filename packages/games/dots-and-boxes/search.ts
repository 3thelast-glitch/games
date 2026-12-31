import { isGameOver } from '../../core/src/game.ts';
import {
  applyDotsAndBoxes,
  legalDotsAndBoxesMoves,
} from './rules.ts';
import type { DotsAndBoxesMove, DotsAndBoxesState } from './state.ts';
import { completionsOnMask, drawnMask, edgeId, totalEdges } from './geometry.ts';
import { analyzeBoard, sweepClosure } from './chains.ts';
import { evaluateDots } from './evaluation.ts';

/**
 * Extra-turn negamax (Astra design).
 *
 * F(s) is the maximum FUTURE box differential (x100) for the player to
 * move. For an edge completing k boxes:
 *     F = max over edges of [ 100k + F(s')   if k > 0  (same player goes on)
 *                             -F(s')          if k = 0  (turn passes) ]
 * Depth counts CONTROL PASSES: a claiming move does not consume depth, so
 * a seven-box sweep is one pass deep, not seven plies. Iterative deepening
 * with alpha-beta and a 65,536-entry transposition table (typed arrays,
 * keyed by drawn-edge mask + side to move — the future depends on nothing
 * else). No candidate caps anywhere.
 */

const TT_SIZE = 65536;
const FLAG_EXACT = 0;
const FLAG_LOWER = 1;
const FLAG_UPPER = 2;
const MAX_PLY = 96;

export interface DotsSearchContext {
  deadline: number;
  now: () => number;
  maxNodes: number;
  nodes: number;
  stopped: boolean;
  ttKeys: BigUint64Array;
  ttScores: Int32Array;
  ttDepths: Int16Array;
  ttFlags: Int8Array;
  ttMoves: Int32Array;
  ttEnabled: boolean;
}

export function newDotsSearchContext(
  budgetMs: number,
  now: () => number = Date.now,
  maxNodes = Infinity,
): DotsSearchContext {
  return {
    deadline: now() + budgetMs,
    now,
    maxNodes,
    nodes: 0,
    stopped: false,
    ttKeys: new BigUint64Array(TT_SIZE),
    ttScores: new Int32Array(TT_SIZE),
    ttDepths: new Int16Array(TT_SIZE),
    ttFlags: new Int8Array(TT_SIZE),
    ttMoves: new Int32Array(TT_SIZE).fill(-1),
    ttEnabled: true,
  };
}

function ttIndex(key: bigint): number {
  // splitmix64 finaliser over the 64-bit position key.
  let z = key + 0x9e3779b97f4a7c15n;
  z = (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n;
  z = (z ^ (z >> 27n)) * 0x94d049bb133111ebn;
  z = z ^ (z >> 31n);
  return Number(z & 65535n);
}

const ttKey = (state: DotsAndBoxesState): bigint =>
  drawnMask(state) | (BigInt(state.turn) << 63n);

interface OrderedMove {
  move: DotsAndBoxesMove;
  id: number;
  claims: number;
  rank: number;
}

/**
 * Astra's ordering: solver/TT move, double captures, single captures and
 * available control handouts, safe edges, short-chain sacrifices, then
 * long-chain / loop openings. Ties break by ascending edge id so search is
 * deterministic for a fixed node budget.
 */
function orderedMoves(
  state: DotsAndBoxesState,
  moves: DotsAndBoxesMove[],
  ttMoveId: number,
): OrderedMove[] {
  const mask = drawnMask(state);
  const analysis = analyzeBoard(state);
  const sweep = analysis.sweepAvailable;
  const safe = new Set(analysis.safeEdges);
  const ordered = moves.map((move) => {
    const id = edgeId(state, move);
    const claims = completionsOnMask(state, mask, id);
    let rank: number;
    if (id === ttMoveId) rank = 0;
    else if (claims === 2) rank = 1;
    else if (claims === 1) rank = 2;
    else if (sweep > 0) {
      // A deliberate handout leaves the opponent exactly 2 or 4 of the sweep.
      const giveaway = sweepClosure(state, analysis.side, id);
      rank = (giveaway === 2 || giveaway === 4) && giveaway < sweep ? 2 : 5;
    } else if (safe.has(id)) rank = 3;
    else {
      const giveaway = sweepClosure(state, analysis.side, id);
      rank = giveaway <= 2 ? 4 : 5;
    }
    return { move, id, claims, rank };
  });
  return ordered.sort((a, b) => a.rank - b.rank || a.id - b.id);
}

function searchNode(
  ctx: DotsSearchContext,
  state: DotsAndBoxesState,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
): number {
  if (isGameOver(state)) return 0;
  const moves = legalDotsAndBoxesMoves(state);
  if (!moves.length) return 0;
  if ((++ctx.nodes & 1023) === 0 && (ctx.now() > ctx.deadline || ctx.nodes > ctx.maxNodes)) {
    ctx.stopped = true;
    return 0;
  }
  if (ply > MAX_PLY) return evaluateDots(state, state.turn);

  const useTT = ctx.ttEnabled && totalEdges(state) <= 63;
  const key = useTT ? ttKey(state) : 0n;
  const slot = useTT ? ttIndex(key) : 0;
  let ttMoveId = -1;
  if (useTT && ctx.ttKeys[slot] === key && ctx.ttMoves[slot] >= 0) {
    ttMoveId = ctx.ttMoves[slot];
    if (ctx.ttDepths[slot] >= depth) {
      const score = ctx.ttScores[slot];
      const flag = ctx.ttFlags[slot];
      if (flag === FLAG_EXACT) return score;
      if (flag === FLAG_LOWER && score > alpha) alpha = score;
      else if (flag === FLAG_UPPER && score < beta) beta = score;
      if (alpha >= beta) return score;
    }
  }

  const ordered = orderedMoves(state, moves, ttMoveId);
  // With no depth left, only the claiming extension is searched; a position
  // with nothing to claim is evaluated statically.
  if (depth <= 0 && !ordered.some((m) => m.claims > 0)) return evaluateDots(state, state.turn);

  const alphaOrig = alpha;
  let best = -Infinity;
  let bestId = ordered[0].id;
  for (const candidate of ordered) {
    if (ctx.stopped) break;
    const child = applyDotsAndBoxes(state, candidate.move);
    let value: number;
    if (candidate.claims > 0) {
      value = candidate.claims * 100 + searchNode(ctx, child, depth, alpha, beta, ply + 1);
    } else if (depth <= 0) {
      value = -evaluateDots(child, child.turn);
    } else {
      value = -searchNode(ctx, child, depth - 1, -beta, -alpha, ply + 1);
    }
    if (ctx.stopped) break;
    if (value > best) {
      best = value;
      bestId = candidate.id;
    }
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  if (ctx.stopped) return best === -Infinity ? 0 : best;
  if (useTT) {
    ctx.ttKeys[slot] = key;
    ctx.ttScores[slot] = best;
    ctx.ttDepths[slot] = Math.max(depth, 0);
    ctx.ttFlags[slot] = best <= alphaOrig ? FLAG_UPPER : best >= beta ? FLAG_LOWER : FLAG_EXACT;
    ctx.ttMoves[slot] = bestId;
  }
  return best;
}

export interface DotsSearchResult {
  move: DotsAndBoxesMove;
  score: number;
  depth: number;
}

/** Iterative-deepening root search; returns the best completed iteration. */
export function searchDotsRoot(
  ctx: DotsSearchContext,
  state: DotsAndBoxesState,
  maxDepth: number,
): DotsSearchResult | null {
  const moves = legalDotsAndBoxesMoves(state);
  if (!moves.length) return null;
  let best: DotsSearchResult | null = null;
  let pvMoveId = -1;
  for (let depth = 1; depth <= maxDepth; depth++) {
    ctx.stopped = false;
    const ordered = orderedMoves(state, moves, pvMoveId);
    let iterationBest: OrderedMove | null = null;
    let iterationScore = -Infinity;
    let alpha = -Infinity;
    for (const candidate of ordered) {
      if (ctx.stopped) break;
      const child = applyDotsAndBoxes(state, candidate.move);
      const value =
        candidate.claims > 0
          ? candidate.claims * 100 + searchNode(ctx, child, depth, alpha, Infinity, 1)
          : -searchNode(ctx, child, depth - 1, -Infinity, -alpha, 1);
      if (ctx.stopped) break;
      if (value > iterationScore) {
        iterationScore = value;
        iterationBest = candidate;
      }
      if (value > alpha) alpha = value;
    }
    if (ctx.stopped || !iterationBest) break;
    best = { move: iterationBest.move, score: iterationScore, depth };
    pvMoveId = iterationBest.id;
    if (ctx.now() > ctx.deadline || ctx.nodes > ctx.maxNodes) break;
  }
  return best;
}
