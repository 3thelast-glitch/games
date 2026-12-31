import { morrisPosition, type MorrisState } from './state.ts';
import { completeTurns, type CompleteTurn } from './turns.ts';
import { evaluateMorris, WIN_SCORE } from './evaluation.ts';
import {
  MIDDLE_MIDPOINTS,
  OTHER_MIDPOINTS,
  executableMillTargets,
  hasDoubleThreat,
  hasShuttle,
  openMillLines,
} from './tactics.ts';
import { opponent } from '../../core/src/game.ts';

/**
 * Negamax alpha-beta over COMPLETE turns (Astra design, 2026-12-31): depth
 * counts full turns, decrementing only when control passes. Leaves that are
 * tactically unstable — the side to move can complete a mill this turn —
 * are extended up to two extra turns along tactical lines (mill
 * formations, captures, and blocks), because Morris captures are
 * conditional on voluntarily forming a mill and a capture-only quiescence
 * would miss the alternatives. No null-move pruning (blockade makes
 * passing strategically misleading) and no candidate caps.
 *
 * Transposition table: 65,536 entries. The key carries both occupancy
 * masks (via the board string), both reserves, the side to move and the
 * capturing flag — identical occupancy with different reserves or a pending
 * capture is a fundamentally different position. Deviation from Astra's
 * list, forced by the state we have: NAQLA's MorrisState has no
 * no-progress counter, and the repetition history is not part of the key
 * (a hit is reused for ordering only when its stored turn is re-validated
 * by the caller path — here, by construction of completeTurns).
 */

interface TTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2; // exact | lower | upper
  best?: CompleteTurn;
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

export const morrisTTKey = (s: MorrisState) =>
  `${morrisPosition(s)}|${s.capturing ? 'c' : '-'}`;

const sameTurn = (a: CompleteTurn, b: CompleteTurn): boolean =>
  JSON.stringify(a.steps) === JSON.stringify(b.steps);

/** Astra's eight-level move-ordering ladder. */
function ordered(state: MorrisState, turns: CompleteTurn[], ttTurn?: CompleteTurn): CompleteTurn[] {
  const mover = state.turn,
    foe = opponent(mover);
  const foeTargets = executableMillTargets(state, foe);
  const foePairPieces = new Set<number>();
  for (const line of openMillLines(state, foe))
    if (line.some((i) => foeTargets.has(i)))
      for (const i of line) if (state.board[i] === foe) foePairPieces.add(i);
  const foeShuttleBefore = hasShuttle(state, foe);
  const key = (t: CompleteTurn): number => {
    if (t.end.winner === mover) return 10_000_000; // 1: immediate win
    if (ttTurn && sameTurn(t, ttTurn)) return 9_000_000; // 2: PV / TT move
    const action = t.steps[0];
    const capture = t.steps.length > 1 ? t.steps[1] : action.kind === 'capture' ? action : null;
    const to = action.kind === 'capture' ? null : action.to;
    let k = 0;
    if (capture && capture.kind === 'capture' && foePairPieces.has(capture.at))
      k = Math.max(k, 500_000); // 3: prevents an immediate enemy win
    else if (to !== null && foeTargets.has(to) && capture) k = Math.max(k, 500_000);
    if (t.steps.length > 1) k = Math.max(k, 400_000); // 4: mill formed, capture follows
    if (hasShuttle(t.end, mover)) k = Math.max(k, 300_000); // 5: shuttle created
    else if (capture && foeShuttleBefore && !hasShuttle(t.end, foe)) k = Math.max(k, 300_000);
    if (hasDoubleThreat(t.end, mover)) k = Math.max(k, 200_000); // 6: double threat
    if (to !== null && foeTargets.has(to)) k = Math.max(k, 100_000); // 7: blocks a mill
    if (to !== null) {
      if (MIDDLE_MIDPOINTS.includes(to)) k += 50; // 8: mobility / strategic occupation
      else if (OTHER_MIDPOINTS.includes(to)) k += 20;
    }
    if (capture) k += 1000;
    return k;
  };
  return [...turns].sort((a, b) => key(b) - key(a));
}

function terminalScore(s: MorrisState, ply: number): number | null {
  if (s.winner !== null) return s.winner === s.turn ? WIN_SCORE - ply : -(WIN_SCORE - ply);
  if (s.drawReason) return 0;
  return null;
}

function quiescence(
  ctx: SearchContext,
  s: MorrisState,
  alpha: number,
  beta: number,
  ply: number,
  extensionsLeft: number,
): number {
  const term = terminalScore(s, ply);
  if (term !== null) return term;
  if (extensionsLeft <= 0 || executableMillTargets(s, s.turn).size === 0)
    return evaluateMorris(s, s.turn);
  // Extension follows tactical turns only — wins, mill formations with
  // their captures, and blocks on the opponent's executable mill points —
  // so a flying position's ~50 quiet turns cannot explode the extension.
  const foeTargets = executableMillTargets(s, opponent(s.turn));
  const isTactical = (t: CompleteTurn): boolean => {
    if (t.end.winner === s.turn || t.steps.length > 1) return true;
    const a = t.steps[0];
    return a.kind === 'capture' || foeTargets.has(a.to);
  };
  const turns = completeTurns(s).filter(isTactical);
  if (!turns.length) return evaluateMorris(s, s.turn);
  let best = -Infinity;
  for (const t of ordered(s, turns)) {
    if ((++ctx.nodes & 1023) === 0 && ctx.now() > ctx.deadline) {
      ctx.stopped = true;
      return best === -Infinity ? evaluateMorris(s, s.turn) : best;
    }
    const score = -quiescence(ctx, t.end, -beta, -alpha, ply + 1, extensionsLeft - 1);
    if (ctx.stopped) return best === -Infinity ? evaluateMorris(s, s.turn) : best;
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

export function searchRoot(
  ctx: SearchContext,
  state: MorrisState,
  maxDepth: number,
): { move: CompleteTurn; score: number; depth: number } | null {
  const rootTurns = completeTurns(state);
  if (!rootTurns.length) return null;
  let best: { move: CompleteTurn; score: number; depth: number } | null = null;
  let ttTurn: CompleteTurn | undefined;
  for (let depth = 1; depth <= maxDepth; depth++) {
    let iterationBest: CompleteTurn | null = null;
    let iterationScore = -Infinity;
    // Full-window scoring per root turn (the checkers lesson): a bounded
    // window at the root mis-ranks tactical choices.
    for (const t of ordered(state, rootTurns, ttTurn)) {
      const score = -negamax(ctx, t.end, depth - 1, -Infinity, Infinity, 1);
      if (ctx.stopped) break;
      if (score > iterationScore) {
        iterationScore = score;
        iterationBest = t;
      }
    }
    if (ctx.stopped || !iterationBest) break;
    best = { move: iterationBest, score: iterationScore, depth };
    ttTurn = iterationBest;
    if (ctx.now() > ctx.deadline) break;
  }
  return best;
}

function negamax(
  ctx: SearchContext,
  s: MorrisState,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
): number {
  const term = terminalScore(s, ply);
  if (term !== null) return term;
  if (depth <= 0) return quiescence(ctx, s, alpha, beta, ply, 2);
  if ((++ctx.nodes & 1023) === 0 && ctx.now() > ctx.deadline) {
    ctx.stopped = true;
    return evaluateMorris(s, s.turn);
  }
  const key = morrisTTKey(s);
  const hit = ctx.tt.get(key);
  let ttTurn = hit?.best;
  if (hit && hit.depth >= depth) {
    if (hit.flag === 0) return hit.score;
    if (hit.flag === 1) alpha = Math.max(alpha, hit.score);
    else beta = Math.min(beta, hit.score);
    if (alpha >= beta) return hit.score;
  }
  const turns = completeTurns(s);
  if (!turns.length) return -(WIN_SCORE - ply); // blockaded: side to move loses
  const alphaOrig = alpha;
  let best = -Infinity;
  let bestTurn: CompleteTurn | undefined;
  for (const t of ordered(s, turns, ttTurn)) {
    const score = -negamax(ctx, t.end, depth - 1, -beta, -alpha, ply + 1);
    if (ctx.stopped) return best === -Infinity ? evaluateMorris(s, s.turn) : best;
    if (score > best) {
      best = score;
      bestTurn = t;
    }
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  const flag: 0 | 1 | 2 = best <= alphaOrig ? 2 : best >= beta ? 1 : 0;
  if (!ctx.stopped && ctx.tt.size < 65536)
    ctx.tt.set(key, { depth, score: best, flag, best: bestTurn });
  return best;
}
