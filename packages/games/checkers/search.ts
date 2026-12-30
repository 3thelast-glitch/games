import { checkersPosition, type CheckersState } from './state.ts';
import { completeMoves, isCaptureStep, type CompleteMove } from './tactics.ts';
import { evaluateCheckers, WIN_SCORE } from './evaluate.ts';

/**
 * Negamax alpha-beta over COMPLETE moves (Astra design): depth counts full
 * turns, decrementing only when the player changes; capture chains are
 * expanded inside one move, never as separate plies. Quiescence follows
 * mandatory captures only — a position with a forced capture is never
 * evaluated statically. No null-move pruning (zugzwang is real in draughts).
 * The transposition table is capped at 32,768 entries; its key includes the
 * position, side to move, forced-capture state and the quiet counter.
 */

interface TTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2; // exact | lower | upper
}

export interface SearchContext {
  deadline: number;
  now: () => number;
  tt: Map<string, TTEntry>;
  nodes: number;
  stopped: boolean;
}

export function newSearchContext(budgetMs: number, now: () => number = Date.now): SearchContext {
  return { deadline: now() + budgetMs, now, tt: new Map(), nodes: 0, stopped: false };
}

const ttKey = (s: CheckersState) =>
  `${checkersPosition(s)}|${s.forcedFrom ?? '-'}|${s.quietTurns}`;

function ordered(moves: CompleteMove[], ttMove?: CompleteMove): CompleteMove[] {
  const key = (m: CompleteMove) =>
    (m === ttMove ? 1_000_000 : 0) +
    m.captures * 1000 +
    (m.promotion ? 500 : 0) +
    m.steps.length * 10;
  return [...moves].sort((a, b) => key(b) - key(a));
}

function terminalScore(s: CheckersState, ply: number): number | null {
  if (s.winner !== null) return s.winner === s.turn ? WIN_SCORE - ply : -(WIN_SCORE - ply);
  if (s.drawReason) return 0;
  return null;
}

function quiescence(ctx: SearchContext, s: CheckersState, alpha: number, beta: number, ply: number): number {
  const term = terminalScore(s, ply);
  if (term !== null) return term;
  const moves = completeMoves(s);
  if (!moves.length) return -(WIN_SCORE - ply); // blockaded: side to move loses
  const forced = moves.some((m) => isCaptureStep(s, m.steps[0]));
  const standPat = evaluateCheckers(s, s.turn);
  if (!forced || ply > 32) return standPat;
  let best = -Infinity;
  if (best > alpha) alpha = best;
  for (const m of ordered(moves)) {
    if ((++ctx.nodes & 1023) === 0 && ctx.now() > ctx.deadline) {
      ctx.stopped = true;
      return best;
    }
    const score = -quiescence(ctx, m.end, -beta, -alpha, ply + 1);
    if (ctx.stopped) return best;
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

export function searchRoot(
  ctx: SearchContext,
  state: CheckersState,
  maxDepth: number,
): { move: CompleteMove; score: number; depth: number } | null {
  const rootMoves = completeMoves(state);
  if (!rootMoves.length) return null;
  let best: { move: CompleteMove; score: number; depth: number } | null = null;
  let ttMove: CompleteMove | undefined;
  for (let depth = 1; depth <= maxDepth; depth++) {
    let alpha = -Infinity;
    let iterationBest: CompleteMove | null = null;
    let iterationScore = -Infinity;
    for (const m of ordered(rootMoves, ttMove)) {
      const score = -negamax(ctx, m.end, depth - 1, -Infinity, Infinity, 1);
      if (ctx.stopped) break;
      if (score > iterationScore) {
        iterationScore = score;
        iterationBest = m;
      }
      if (score > alpha) alpha = score;
    }
    if (ctx.stopped || !iterationBest) break;
    best = { move: iterationBest, score: iterationScore, depth };
    ttMove = iterationBest;
    if (ctx.now() > ctx.deadline) break;
  }
  return best;
}

function negamax(
  ctx: SearchContext,
  s: CheckersState,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
): number {
  const term = terminalScore(s, ply);
  if (term !== null) return term;
  if (depth <= 0) return quiescence(ctx, s, alpha, beta, ply);
  if ((++ctx.nodes & 1023) === 0 && ctx.now() > ctx.deadline) {
    ctx.stopped = true;
    return evaluateCheckers(s, s.turn);
  }
  const key = ttKey(s);
  const hit = ctx.tt.get(key);
  if (hit && hit.depth >= depth) {
    if (hit.flag === 0) return hit.score;
    if (hit.flag === 1) alpha = Math.max(alpha, hit.score);
    else beta = Math.min(beta, hit.score);
    if (alpha >= beta) return hit.score;
  }
  const moves = completeMoves(s);
  if (!moves.length) return -(WIN_SCORE - ply);
  const alphaOrig = alpha;
  let best = -Infinity;
  for (const m of ordered(moves)) {
    const score = -negamax(ctx, m.end, depth - 1, -beta, -alpha, ply + 1);
    if (ctx.stopped) return best === -Infinity ? evaluateCheckers(s, s.turn) : best;
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  const flag: 0 | 1 | 2 = best <= alphaOrig ? 2 : best >= beta ? 1 : 0;
  if (!ctx.stopped && ctx.tt.size < 32768) ctx.tt.set(key, { depth, score: best, flag });
  return best;
}

