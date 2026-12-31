import type { DotsAndBoxesState } from './state.ts';
import {
  boxEdges,
  edgeBoxes,
  edgeDrawn,
  sideCounts,
  totalBoxes,
  undrawnEdgeIds,
  type BoardDims,
} from './geometry.ts';

/**
 * Chain / component analysis (Astra design).
 *
 * Unclaimed boxes form components linked by undrawn interior edges. A
 * component is classified structurally from its interior degrees:
 *   free     — a single box with exactly one undrawn edge (claimable now)
 *   short    — a path of 1-2 boxes (a lone 2-sided box counts as short)
 *   chain    — a path of >= 3 boxes
 *   loop     — a cycle of >= 4 boxes
 *   junction — anything else (a box with 3+ undrawn edges branching)
 * `pure` marks the strict loony-endgame form the exact component solver
 * requires: every box in the component has exactly two undrawn edges.
 */

export type ComponentKind = 'free' | 'short' | 'chain' | 'loop' | 'junction';

export interface Component {
  boxes: number[];
  kind: ComponentKind;
  pure: boolean;
  /** Undrawn interior edge ids (edges shared by two boxes of the component). */
  interiorEdges: number[];
}

export interface BoardAnalysis {
  /** Drawn-side count per box. */
  side: Uint8Array;
  /** Unclaimed boxes with exactly three sides drawn (one edge from capture). */
  threeSided: number[];
  components: Component[];
  /**
   * Safe edges (ids, ascending): drawing one scores nothing and leaves no
   * newly three-sided box — every adjacent box has at most one drawn side.
   */
  safeEdges: number[];
  /** Boxes the player to move can claim in one unbroken sequence right now. */
  sweepAvailable: number;
}

export function analyzeBoard(state: DotsAndBoxesState): BoardAnalysis {
  const side = sideCounts(state);
  const boxes = totalBoxes(state);
  const threeSided: number[] = [];
  for (let b = 0; b < boxes; b++)
    if (state.boxes[b] === null && side[b] === 3) threeSided.push(b);

  // Components of unclaimed boxes linked by undrawn interior edges.
  const componentOf = new Int32Array(boxes).fill(-1);
  const components: Component[] = [];
  for (let start = 0; start < boxes; start++) {
    if (state.boxes[start] !== null || componentOf[start] !== -1) continue;
    const members: number[] = [];
    const interior = new Set<number>();
    const stack = [start];
    componentOf[start] = components.length;
    while (stack.length) {
      const box = stack.pop()!;
      members.push(box);
      for (const id of boxEdges(state, box)) {
        if (edgeDrawn(state, id)) continue;
        const neighbours = edgeBoxes(state, id);
        if (neighbours.length === 2) {
          interior.add(id);
          const other = neighbours[0] === box ? neighbours[1] : neighbours[0];
          if (state.boxes[other] === null && componentOf[other] === -1) {
            componentOf[other] = components.length;
            stack.push(other);
          }
        }
      }
    }
    components.push(classify(state, members, [...interior], side));
  }

  const safeEdges: number[] = [];
  for (const id of undrawnEdgeIds(state)) if (isSafeEdge(state, id, side)) safeEdges.push(id);

  return {
    side,
    threeSided,
    components,
    safeEdges,
    sweepAvailable: sweepClosure(state, side, null),
  };
}

function classify(
  dims: BoardDims,
  members: number[],
  interiorEdges: number[],
  side: Uint8Array,
): Component {
  const undrawn = (box: number) => 4 - side[box];
  const pure = members.every((b) => undrawn(b) === 2);
  let kind: ComponentKind;
  if (members.length === 1) {
    kind = undrawn(members[0]) === 1 ? 'free' : undrawn(members[0]) === 2 ? 'short' : 'junction';
  } else {
    // Interior degree of each member within the component.
    const degree = new Map<number, number>();
    for (const b of members) degree.set(b, 0);
    for (const id of interiorEdges)
      for (const b of edgeBoxes(dims, id)) degree.set(b, (degree.get(b) ?? 0) + 1);
    const degrees = members.map((b) => degree.get(b) ?? 0);
    const isCycle = degrees.every((d) => d === 2);
    const isPath =
      degrees.filter((d) => d === 1).length === 2 && degrees.every((d) => d === 1 || d === 2);
    if (isCycle && members.length >= 4) kind = 'loop';
    else if (isPath) kind = members.length >= 3 ? 'chain' : 'short';
    else kind = 'junction';
  }
  return { boxes: members, kind, pure, interiorEdges };
}

/**
 * Safe per Astra: the edge scores nothing and creates no new three-sided
 * box, i.e. every adjacent box currently has at most one drawn side.
 */
export function isSafeEdge(state: DotsAndBoxesState, id: number, side?: Uint8Array): boolean {
  if (edgeDrawn(state, id)) return false;
  const counts = side ?? sideCounts(state);
  return edgeBoxes(state, id).every((b) => counts[b] <= 1);
}

/**
 * The claim closure: how many boxes fall if the player to move keeps
 * completing boxes from this position. Order-independent — claiming only
 * ever adds edges. When `afterEdge` is given, that edge is drawn first
 * (used for giveaway analysis); returns -1 if that edge itself claims.
 */
export function sweepClosure(
  state: DotsAndBoxesState,
  side?: Uint8Array,
  afterEdge?: number | null,
): number {
  const counts = new Uint8Array(side ?? sideCounts(state));
  const claimed = new Uint8Array(state.boxes.map((b) => (b === null ? 0 : 1)));
  // Virtual drawn set so chained claims consume their edges exactly once.
  const total = state.horizontalEdges.length + state.verticalEdges.length;
  const isDrawn = new Uint8Array(total);
  for (let id = 0; id < total; id++) isDrawn[id] = edgeDrawn(state, id) ? 1 : 0;
  if (afterEdge !== null && afterEdge !== undefined) {
    isDrawn[afterEdge] = 1;
    let claims = 0;
    for (const b of edgeBoxes(state, afterEdge)) {
      counts[b]++;
      if (counts[b] === 4 && !claimed[b]) claims++;
    }
    if (claims > 0) return -1;
  }
  let totalClaimed = 0;
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (let b = 0; b < counts.length; b++) {
      if (claimed[b] || counts[b] !== 3) continue;
      // Claim box b by drawing its one missing edge.
      claimed[b] = 1;
      totalClaimed++;
      progressed = true;
      for (const id of boxEdges(state, b)) {
        if (isDrawn[id]) continue;
        isDrawn[id] = 1;
        counts[b] = 4;
        for (const nb of edgeBoxes(state, id)) if (nb !== b) counts[nb]++;
      }
    }
  }
  return totalClaimed;
}

/**
 * Giveaway of a non-claiming edge: the opponent's sweep closure after the
 * edge is drawn. Returns -1 when the edge claims a box itself (then it is
 * not a giveaway candidate at all).
 */
export function giveawayAfter(state: DotsAndBoxesState, id: number): number {
  return sweepClosure(state, undefined, id);
}
