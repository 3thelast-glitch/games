import { chooseMove, type AIOptions } from '../../core/src/ai.ts';
import { asPlugin, isGameOver, type Difficulty } from '../../core/src/game.ts';
import { applyMorris, morrisEngine, morrisLegalMoves } from './rules.ts';
import { morrisPosition, type MorrisState, type MorrisMove } from './state.ts';
import { completeTurns, immediateWinningTurns, type CompleteTurn } from './turns.ts';
import { evaluateMorris } from './evaluation.ts';
import { morrisPhase } from './tactics.ts';
import { newSearchContext, searchRoot } from './search.ts';

export const morrisAI = (state: MorrisState, difficulty: Difficulty, options?: AIOptions) =>
  chooseMove(asPlugin(morrisEngine), state, difficulty, options) as MorrisMove | null;

/**
 * The capture chosen as part of a two-step turn, cached against the exact
 * capture-pending state it belongs to. Astra's rule: the whole
 * action-plus-capture decision gets ONE budget — when the worker asks again
 * in the capture-pending state, the searched capture is returned (after
 * revalidation) instead of restarting the calculation.
 */
let plannedCapture: { key: string; at: number } | null = null;

function pickEasy(state: MorrisState, turns: CompleteTurn[], options: AIOptions): CompleteTurn {
  // Never hand the opponent an immediate win when a safe turn exists.
  const safe = turns.filter((t) => t.end.winner !== null || !immediateWinningTurns(t.end).length);
  const pool = safe.length ? safe : turns;
  const scored = pool
    .map((t) => ({ t, score: evaluateMorris(t.end, state.turn) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  let roll: number;
  if (options.random) roll = options.random();
  else {
    let seed = 2166136261;
    for (const ch of morrisPosition(state)) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
    roll = ((seed >>> 0) % 100) / 100;
  }
  return (roll < 0.65 ? scored[0] : roll < 0.9 ? scored[1] : (scored[2] ?? scored[0])).t;
}

/**
 * Dedicated Nine Men's Morris expert (Astra design, 2026-12-31). The worker
 * routes only Hard here; Easy/Medium keep the generic AI in production,
 * matching the Gomoku/Checkers precedent. Internally the expert honours the
 * full difficulty mapping so tests and benchmarks can exercise every level:
 *   easy   — depth-1 evaluation, 60ms, weighted pick among the best 3
 *            (65/25/10) with a position-seeded RNG; an immediate win is
 *            always taken and an immediate loss is never chosen while a
 *            safe turn exists.
 *   medium — shallow deterministic complete-turn search (placement 3,
 *            movement 4, flying 2), 250ms.
 *   hard   — full expert: iterative deepening with phase budgets
 *            (placement 600ms, movement/flying 750ms) and depth caps
 *            (placement 7, movement 12, flying 7).
 * The return value is the FIRST STEP of the best complete turn; when the
 * turn forms a mill, the planned capture is cached for the follow-up call.
 */
export function chooseMorrisExpertMove(
  state: MorrisState,
  difficulty: Difficulty,
  options: AIOptions & { maxDepth?: number } = {},
): MorrisMove | null {
  if (isGameOver(state)) return null;
  const turns = completeTurns(state);
  if (!turns.length) return null;
  if (turns.length === 1) return turns[0].steps[0];
  // Capture-pending follow-up: honour the plan from the action call.
  if (state.capturing && plannedCapture && plannedCapture.key === morrisPosition(state)) {
    const at = plannedCapture.at;
    plannedCapture = null;
    if (morrisLegalMoves(state).some((m) => m.kind === 'capture' && m.at === at))
      return { kind: 'capture', at };
  }
  // Tactical ladder: an immediate win is never searched away.
  let chosen = turns.find((t) => t.end.winner === state.turn);
  if (!chosen) {
    if (difficulty === 'easy') {
      chosen = pickEasy(state, turns, options);
    } else {
      const phase = morrisPhase(state);
      const budgetMs =
        options.budgetMs ?? (difficulty === 'medium' ? 250 : phase === 'placement' ? 600 : 750);
      const cap =
        options.maxDepth ??
        (difficulty === 'medium'
          ? phase === 'placement'
            ? 3
            : phase === 'flying'
              ? 2
              : 4
          : phase === 'movement'
            ? 12
            : 7);
      const ctx = newSearchContext(budgetMs, options.now ?? Date.now);
      const result = searchRoot(ctx, state, cap);
      chosen = result?.move ?? turns[0];
    }
  }
  if (chosen.steps.length > 1) {
    const mid = applyMorris(state, chosen.steps[0]);
    const capture = chosen.steps[1];
    if (mid.capturing && capture.kind === 'capture')
      plannedCapture = { key: morrisPosition(mid), at: capture.at };
  }
  return chosen.steps[0];
}
