import type { DotsAndBoxesMove, DotsAndBoxesState } from './state.ts';
import {
  completionsOnMask,
  drawnMask,
  edgeFromId,
  totalEdges,
  undrawnEdgeIds,
} from './geometry.ts';
import { analyzeBoard, type Component } from './chains.ts';

/**
 * Exact endgame machinery (Astra design).
 *
 * Two solvers, both extra-turn aware and both deadline-checked. A solver
 * that runs out of time reports NOTHING (null) — an interrupted result is
 * never presented as exact.
 *
 * 1. Component solver — for the pure loony endgame where every unclaimed
 *    box belongs to an independent long chain or loop. With components G,
 *    V(empty) = 0 and for a component C of length n with handout h
 *    (2 for a chain, 4 for a loop):
 *        v_C = n - h + |V(G - C) - h|,   V(G) = min over C of v_C.
 *    V(G) is the margin the player who does NOT have to open earns over the
 *    remaining boxes; the player forced to open gets -V(G).
 *
 * 2. Edge-subset solver — exhaustive negamax with memoisation over drawn
 *    edge masks for positions with <= 16 undrawn edges. The future depends
 *    only on the mask and the side to move, so the memo is exact.
 */

export interface ComponentRef {
  kind: 'chain' | 'loop';
  n: number;
}

export const handoutFor = (kind: 'chain' | 'loop') => (kind === 'chain' ? 2 : 4);

/**
 * Astra's control thresholds, for heuristic decisions outside the solvers:
 * facing an opened component while the rest of the endgame is worth V,
 * give boxes back only when the rest is worth more than the handout.
 */
export function shouldHandout(kind: 'chain' | 'loop', vRest: number): boolean {
  return kind === 'chain' ? vRest > 2 : vRest > 4;
}

const componentMemo = new Map<string, number>();

/** V(G) for a multiset of pure components, in boxes (>= 0). */
export function componentValue(components: ComponentRef[]): number {
  if (!components.length) return 0;
  const sorted = [...components].sort((a, b) => b.n - a.n || (a.kind < b.kind ? -1 : 1));
  const key = sorted.map((c) => `${c.kind[0]}${c.n}`).join(',');
  const hit = componentMemo.get(key);
  if (hit !== undefined) return hit;
  let best = Infinity;
  const seen = new Set<string>();
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    const tag = `${c.kind}${c.n}`;
    if (seen.has(tag)) continue;
    seen.add(tag);
    const rest = [...sorted.slice(0, i), ...sorted.slice(i + 1)];
    const h = handoutFor(c.kind);
    const v = c.n - h + Math.abs(componentValue(rest) - h);
    if (v < best) best = v;
  }
  componentMemo.set(key, best);
  return best;
}

export interface ComponentSolution {
  /** Future box differential for the player to move (negative: opener loses). */
  valueBoxes: number;
  components: Component[];
}

/**
 * The component solution when the position is a pure loony endgame (every
 * unclaimed box in a pure long chain or loop, nothing claimable), else null.
 */
export function solveComponents(state: DotsAndBoxesState): ComponentSolution | null {
  const analysis = analyzeBoard(state);
  if (analysis.threeSided.length) return null;
  const refs: ComponentRef[] = [];
  for (const component of analysis.components) {
    if (!component.pure) return null;
    if (component.kind !== 'chain' && component.kind !== 'loop') return null;
    refs.push({ kind: component.kind, n: component.boxes.length });
  }
  if (!refs.length) return null;
  return { valueBoxes: -componentValue(refs), components: analysis.components };
}

const ABORT = Symbol('dots-solver-abort');

export interface ExactSolution {
  /** Future box differential for the player to move, in boxes. */
  valueBoxes: number;
  move: DotsAndBoxesMove;
  nodes: number;
}

/**
 * Exhaustive extra-turn negamax over edge subsets. Only call when the
 * undrawn edge count is <= 16 (the caller checks); returns null when the
 * deadline aborts the search.
 */
export function solveExact(
  state: DotsAndBoxesState,
  deadline: number,
  now: () => number = Date.now,
): ExactSolution | null {
  const undrawn = undrawnEdgeIds(state);
  if (undrawn.length > 16) return null;
  if (!undrawn.length) return null;
  const dims = state;
  const startMask = drawnMask(state);
  const memo = new Map<bigint, number>();
  let nodes = 0;

  // F(mask, turn): future box differential for the player to move.
  function F(mask: bigint, turn: 0 | 1): number {
    if ((++nodes & 255) === 0 && now() > deadline) throw ABORT;
    const key = (mask << 1n) | BigInt(turn);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let best = -Infinity;
    let any = false;
    for (let id = 0; id < totalEdges(dims); id++) {
      const bit = 1n << BigInt(id);
      if (mask & bit) continue;
      any = true;
      const k = completionsOnMask(dims, mask, id);
      const next = mask | bit;
      const value = k > 0 ? k + F(next, turn) : -F(next, (1 - turn) as 0 | 1);
      if (value > best) best = value;
    }
    if (!any) best = 0;
    memo.set(key, best);
    return best;
  }

  try {
    let bestValue = -Infinity;
    let bestId = undrawn[0];
    for (const id of undrawn) {
      const k = completionsOnMask(dims, startMask, id);
      const next = startMask | (1n << BigInt(id));
      const value =
        k > 0 ? k + F(next, state.turn) : -F(next, (1 - state.turn) as 0 | 1);
      if (value > bestValue) {
        bestValue = value;
        bestId = id;
      }
    }
    return { valueBoxes: bestValue, move: edgeFromId(dims, bestId), nodes };
  } catch (error) {
    if (error === ABORT) return null;
    throw error;
  }
}
