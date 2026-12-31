import type { DotsAndBoxesMove, DotsAndBoxesState } from './state.ts';

/**
 * Edge geometry for the Dots and Boxes expert.
 *
 * Every edge gets a stable integer id: horizontal edges first
 * (id = row * boxCols + col, row in 0..boxRows), then vertical edges
 * (id = hCount + row * (boxCols + 1) + col). Ids are the expert's internal
 * currency — deterministic ordering and tie-breaking are defined over them.
 * A position's future depends only on WHICH edges are drawn and who moves
 * next (banked scores and past ownership are sunk), so positions are keyed
 * by a 64-bit drawn-edge mask plus the side to move.
 */

export interface BoardDims {
  boxRows: number;
  boxCols: number;
}

export const hEdgeCount = (d: BoardDims) => (d.boxRows + 1) * d.boxCols;
export const vEdgeCount = (d: BoardDims) => d.boxRows * (d.boxCols + 1);
export const totalEdges = (d: BoardDims) => hEdgeCount(d) + vEdgeCount(d);
export const totalBoxes = (d: BoardDims) => d.boxRows * d.boxCols;

export function edgeId(d: BoardDims, move: DotsAndBoxesMove): number {
  return move.orientation === 'h'
    ? move.row * d.boxCols + move.col
    : hEdgeCount(d) + move.row * (d.boxCols + 1) + move.col;
}

export function edgeFromId(d: BoardDims, id: number): DotsAndBoxesMove {
  const h = hEdgeCount(d);
  if (id < h) return { orientation: 'h', row: Math.floor(id / d.boxCols), col: id % d.boxCols };
  const v = id - h;
  return { orientation: 'v', row: Math.floor(v / (d.boxCols + 1)), col: v % (d.boxCols + 1) };
}

/** The four edge ids of a box: [top, bottom, left, right]. */
export function boxEdges(d: BoardDims, box: number): [number, number, number, number] {
  const row = Math.floor(box / d.boxCols);
  const col = box % d.boxCols;
  return [
    edgeId(d, { orientation: 'h', row, col }),
    edgeId(d, { orientation: 'h', row: row + 1, col }),
    edgeId(d, { orientation: 'v', row, col }),
    edgeId(d, { orientation: 'v', row, col: col + 1 }),
  ];
}

/** The one or two box indices an edge touches. */
export function edgeBoxes(d: BoardDims, id: number): number[] {
  const move = edgeFromId(d, id);
  const result: number[] = [];
  if (move.orientation === 'h') {
    if (move.row > 0) result.push((move.row - 1) * d.boxCols + move.col);
    if (move.row < d.boxRows) result.push(move.row * d.boxCols + move.col);
  } else {
    if (move.col > 0) result.push(move.row * d.boxCols + (move.col - 1));
    if (move.col < d.boxCols) result.push(move.row * d.boxCols + move.col);
  }
  return result;
}

/** Drawn-side count (0..4) for every box. */
export function sideCounts(state: DotsAndBoxesState): Uint8Array {
  const counts = new Uint8Array(totalBoxes(state));
  for (let box = 0; box < counts.length; box++) {
    let n = 0;
    for (const id of boxEdges(state, box)) if (edgeDrawn(state, id)) n++;
    counts[box] = n;
  }
  return counts;
}

export function edgeDrawn(state: DotsAndBoxesState, id: number): boolean {
  const move = edgeFromId(state, id);
  return move.orientation === 'h'
    ? state.horizontalEdges[move.row * state.boxCols + move.col] !== null
    : state.verticalEdges[move.row * (state.boxCols + 1) + move.col] !== null;
}

/** Bitmask of drawn edges (bit i = edge id i). Exact for boards of <= 63 edges. */
export function drawnMask(state: DotsAndBoxesState): bigint {
  let mask = 0n;
  const total = totalEdges(state);
  for (let id = 0; id < total; id++) if (edgeDrawn(state, id)) mask |= 1n << BigInt(id);
  return mask;
}

export function undrawnEdgeIds(state: DotsAndBoxesState): number[] {
  const result: number[] = [];
  const total = totalEdges(state);
  for (let id = 0; id < total; id++) if (!edgeDrawn(state, id)) result.push(id);
  return result;
}

/** How many boxes edge `id` would complete if drawn on `mask` (0, 1 or 2). */
export function completionsOnMask(d: BoardDims, mask: bigint, id: number): number {
  let k = 0;
  for (const box of edgeBoxes(d, id)) {
    let full = true;
    for (const e of boxEdges(d, box)) {
      if (e !== id && ((mask >> BigInt(e)) & 1n) === 0n) {
        full = false;
        break;
      }
    }
    if (full) k++;
  }
  return k;
}

/**
 * The eight symmetries of a square board as edge-id permutations
 * (rotations/reflections). Provided for analysis and tests; the solvers key
 * on the raw mask and do not canonicalise, so symmetry can never corrupt an
 * exact result.
 */
export function symmetryPermutations(d: BoardDims): number[][] {
  if (d.boxRows !== d.boxCols) return [];
  const n = d.boxRows;
  const transforms: Array<(r: number, c: number) => [number, number]> = [
    (r, c) => [r, c],
    (r, c) => [c, n - r],
    (r, c) => [n - r, n - c],
    (r, c) => [n - c, r],
    (r, c) => [r, n - c],
    (r, c) => [n - r, c],
    (r, c) => [c, r],
    (r, c) => [n - c, n - r],
  ];
  return transforms.map((fn) => {
    const perm = new Array<number>(totalEdges(d));
    for (let id = 0; id < perm.length; id++) {
      const move = edgeFromId(d, id);
      // Map an edge by mapping its two endpoint dots.
      const [ar, ac] = fn(move.row, move.col);
      const [br, bc] =
        move.orientation === 'h' ? fn(move.row, move.col + 1) : fn(move.row + 1, move.col);
      const mapped: DotsAndBoxesMove =
        ar === br
          ? { orientation: 'h', row: ar, col: Math.min(ac, bc) }
          : { orientation: 'v', row: Math.min(ar, br), col: ac };
      perm[id] = edgeId(d, mapped);
    }
    return perm;
  });
}
