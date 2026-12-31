import { chooseMove, type AIOptions } from '../../core/src/ai.ts';
import { asPlugin, isGameOver, type Difficulty } from '../../core/src/game.ts';
import {
  applyDotsAndBoxes,
  dotsAndBoxesEngine,
  legalDotsAndBoxesMoves,
} from './rules.ts';
import type { DotsAndBoxesMove, DotsAndBoxesState } from './state.ts';
import { analyzeBoard } from './chains.ts';
import { solveExact } from './endgame.ts';
import { dotsPhase } from './evaluation.ts';
import { newDotsSearchContext, searchDotsRoot } from './search.ts';
import { edgeId, undrawnEdgeIds } from './geometry.ts';

export const dotsAndBoxesAI = (
  state: DotsAndBoxesState,
  difficulty: Difficulty,
  options?: AIOptions,
) =>
  chooseMove(asPlugin(dotsAndBoxesEngine), state, difficulty, options) as DotsAndBoxesMove | null;

export interface DotsExpertOptions extends AIOptions {
  /** Fixed node budget for deterministic tests/benchmarks. */
  maxNodes?: number;
  /** Cap on control-pass depth for the iterative-deepening search. */
  maxDepth?: number;
}

/**
 * The continuation chosen for the NEXT call of an unbroken turn, cached
 * against the exact position it belongs to (Morris precedent): when the
 * expert's move claims boxes, the follow-up edge of the sweep is computed
 * inside the same decision and replayed — after legality revalidation —
 * when the worker asks again on the extra turn.
 */
let plannedContinuation: { key: string; move: DotsAndBoxesMove } | null = null;

function positionKey(state: DotsAndBoxesState): string {
  const edges = (list: Array<0 | 1 | null>) => list.map((e) => (e === null ? '.' : e)).join('');
  return `${edges(state.horizontalEdges)}|${edges(state.verticalEdges)}|${edges(state.boxes)}|${state.turn}`;
}

const claimsOf = (state: DotsAndBoxesState, move: DotsAndBoxesMove): number => {
  const next = applyDotsAndBoxes(state, move);
  return next.scores[state.turn] - state.scores[state.turn];
};

function decide(
  state: DotsAndBoxesState,
  options: DotsExpertOptions,
  deadline: number,
): DotsAndBoxesMove | null {
  const moves = legalDotsAndBoxesMoves(state);
  if (!moves.length) return null;
  if (moves.length === 1) return moves[0];
  const now = options.now ?? Date.now;

  // Tactical ladder, exact rung: with <= 16 undrawn edges the position is
  // solved outright (sweeps, handouts and control decisions included).
  if (undrawnEdgeIds(state).length <= 16) {
    const solved = solveExact(state, deadline, now);
    if (solved) return solved.move;
  }

  const ctx = newDotsSearchContext(
    Math.max(0, deadline - now()),
    now,
    options.maxNodes ?? Infinity,
  );
  const result = searchDotsRoot(ctx, state, options.maxDepth ?? 60);
  if (result) return result.move;

  // Fallback (search stopped before completing depth 1): take any claim,
  // else the first safe edge, else the first legal move.
  const analysis = analyzeBoard(state);
  const claiming = moves.find((m) => claimsOf(state, m) > 0);
  if (claiming) return claiming;
  const safe = new Set(analysis.safeEdges);
  return moves.find((m) => safe.has(edgeId(state, m))) ?? moves[0];
}

/**
 * Dedicated Dots and Boxes expert (Astra design, 2026-12-31). The worker
 * routes only Hard here; Easy/Medium keep the generic AI, matching the
 * Gomoku/Checkers/Morris precedent. Budgets follow the game phase
 * (Astra): opening 550ms, middlegame 700ms, late/exact 750ms;
 * AIOptions.budgetMs overrides for tests and benchmarks.
 */
export function chooseDotsExpertMove(
  state: DotsAndBoxesState,
  difficulty: Difficulty,
  options: DotsExpertOptions = {},
): DotsAndBoxesMove | null {
  void difficulty;
  if (isGameOver(state)) return null;
  const moves = legalDotsAndBoxesMoves(state);
  if (!moves.length) return null;
  if (moves.length === 1) return moves[0];

  // Planned continuation of an unbroken sweep: replay after revalidation.
  if (plannedContinuation && plannedContinuation.key === positionKey(state)) {
    const move = plannedContinuation.move;
    plannedContinuation = null;
    if (
      moves.some(
        (m) => m.orientation === move.orientation && m.row === move.row && m.col === move.col,
      )
    )
      return move;
  }

  const now = options.now ?? Date.now;
  const analysis = analyzeBoard(state);
  const phase = dotsPhase(state, analysis);
  const budgetMs =
    options.budgetMs ?? (phase === 'opening' ? 550 : phase === 'middlegame' ? 700 : 750);
  const deadline = now() + budgetMs;

  const chosen = decide(state, options, deadline);
  if (!chosen) return moves[0];

  // If the chosen move claims, plan the sweep's continuation now so the
  // extra-turn call replays it instead of restarting the calculation.
  if (claimsOf(state, chosen) > 0) {
    const next = applyDotsAndBoxes(state, chosen);
    if (!isGameOver(next) && next.turn === state.turn) {
      const continuation = decide(
        next,
        { ...options, budgetMs: Math.min(120, budgetMs) },
        deadline,
      );
      if (continuation) plannedContinuation = { key: positionKey(next), move: continuation };
    }
  }
  return chosen;
}
