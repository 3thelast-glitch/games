import type { Player } from '../../core/src/game.ts';
import { morrisCount } from './rules.ts';
import { MORRIS_EDGES, MORRIS_MILLS, type MorrisState } from './state.ts';

/**
 * Bitboard tactics for Nine Men's Morris (Astra design, 2026-12-31).
 * Points are bits 0..23 in MORRIS_POINTS order; mills and adjacency are
 * precomputed masks. The central distinctions:
 *  - an OPEN mill (two pieces + empty third) is not necessarily EXECUTABLE:
 *    some legal action must fill the third point without breaking the pair;
 *  - an alternating-mill SHUTTLE (one piece closing a different mill in each
 *    direction) is worth far more than two static mills.
 */

export const MILL_MASKS: number[] = MORRIS_MILLS.map((line) =>
  line.reduce((mask, i) => mask | (1 << i), 0),
);
export const LINES_THROUGH: number[][][] = Array.from({ length: 24 }, (_, i) =>
  MORRIS_MILLS.filter((line) => line.includes(i)),
);
export const ADJACENCY: number[][] = Array.from({ length: 24 }, () => []);
for (const [a, b] of MORRIS_EDGES) {
  ADJACENCY[a].push(b);
  ADJACENCY[b].push(a);
}
/** Edge-midpoints of the middle square, then of the outer/inner squares. */
export const MIDDLE_MIDPOINTS = [9, 11, 13, 15];
export const OTHER_MIDPOINTS = [1, 3, 5, 7, 17, 19, 21, 23];

export type MorrisPhase = 'placement' | 'movement' | 'flying';

export function morrisPhase(state: MorrisState): MorrisPhase {
  if (state.remaining[0] > 0 || state.remaining[1] > 0) return 'placement';
  if (morrisCount(state, 0) === 3 || morrisCount(state, 1) === 3) return 'flying';
  return 'movement';
}

export function boardMask(state: MorrisState, p: Player): number {
  let mask = 0;
  for (let i = 0; i < 24; i++) if (state.board[i] === p) mask |= 1 << i;
  return mask;
}

export function emptyMask(state: MorrisState): number {
  let mask = 0;
  for (let i = 0; i < 24; i++) if (state.board[i] === null) mask |= 1 << i;
  return mask;
}

const popcount = (n: number): number => {
  let count = 0;
  while (n) {
    n &= n - 1;
    count++;
  }
  return count;
};

/** Number of complete mills in an occupancy mask. */
export const millsIn = (mask: number): number =>
  MILL_MASKS.filter((mill) => (mask & mill) === mill).length;

/** Mill lines holding exactly two of `mask` with the third point empty. */
export function openMillLines(state: MorrisState, p: Player): number[][] {
  const own = boardMask(state, p),
    empty = emptyMask(state);
  return MORRIS_MILLS.filter((line) => {
    const lineMask = line.reduce((m, i) => m | (1 << i), 0);
    return popcount(own & lineMask) === 2 && popcount(empty & lineMask) === 1;
  });
}

/** Empty third points of open mills (threatened points, executable or not). */
export function openMillTargets(state: MorrisState, p: Player): Set<number> {
  const out = new Set<number>();
  for (const line of openMillLines(state, p))
    for (const i of line) if (state.board[i] === null) out.add(i);
  return out;
}

/**
 * Empty points `p` can actually fill this turn to complete a mill WITHOUT
 * breaking the pair: by placement, by sliding an outside piece in, or — when
 * flying — by flying an outside piece in. An open mill whose only neighbours
 * are its own pair is a false threat (fixture 9).
 */
export function executableMillTargets(state: MorrisState, p: Player): Set<number> {
  const out = new Set<number>();
  const own = boardMask(state, p);
  const flying = state.remaining[p] === 0 && morrisCount(state, p) === 3;
  for (const line of openMillLines(state, p)) {
    const target = line.find((i) => state.board[i] === null);
    if (target === undefined) continue;
    if (state.remaining[p] > 0) {
      out.add(target);
      continue;
    }
    const pairMask = line.reduce((m, i) => m | (1 << i), 0) & ~(1 << target);
    const outsiders = own & ~pairMask;
    if (!outsiders) continue;
    if (flying) {
      out.add(target);
      continue;
    }
    for (let q = 0; q < 24; q++)
      if (outsiders & (1 << q) && ADJACENCY[q].includes(target)) {
        out.add(target);
        break;
      }
  }
  return out;
}

/** Mill lines where the opponent has two pieces and `p` blocks the third. */
export function blockedMillCount(state: MorrisState, p: Player): number {
  const own = boardMask(state, p),
    foe = boardMask(state, p === 0 ? 1 : 0);
  return MORRIS_MILLS.filter((line) => {
    const lineMask = line.reduce((m, i) => m | (1 << i), 0);
    return popcount(foe & lineMask) === 2 && popcount(own & lineMask) === 1;
  }).length;
}

/** Two executable mill destinations the opponent cannot both answer at once. */
export const hasDoubleThreat = (state: MorrisState, p: Player): boolean =>
  executableMillTargets(state, p).size >= 2;

/**
 * An operational alternating-mill shuttle: a piece that currently completes
 * mill A can step to an empty point completing a different mill B, and step
 * back to re-form A — capturing on every closure.
 */
export function hasShuttle(state: MorrisState, p: Player): boolean {
  if (state.remaining[p] > 0) return false;
  const flying = morrisCount(state, p) === 3;
  for (let x = 0; x < 24; x++) {
    if (state.board[x] !== p) continue;
    for (const a of LINES_THROUGH[x]) {
      if (!a.every((i) => i === x || state.board[i] === p)) continue;
      const destinations = flying
        ? state.board.flatMap((c, i) => (c === null ? [i] : []))
        : ADJACENCY[x].filter((y) => state.board[y] === null);
      for (const y of destinations) {
        if (a.includes(y)) continue;
        for (const b of LINES_THROUGH[y]) {
          if (b === a || b.includes(x)) continue;
          if (b.every((i) => i === y || state.board[i] === p)) return true;
        }
      }
    }
  }
  return false;
}

/** Distinct movement destinations available to `p` (empty set while placing). */
export function movementDestinations(state: MorrisState, p: Player): Set<number> {
  const out = new Set<number>();
  if (state.remaining[p] > 0) return out;
  const count = morrisCount(state, p);
  if (count < 3) return out;
  if (count === 3) {
    state.board.forEach((c, i) => {
      if (c === null) out.add(i);
    });
    return out;
  }
  for (let x = 0; x < 24; x++)
    if (state.board[x] === p)
      for (const y of ADJACENCY[x]) if (state.board[y] === null) out.add(y);
  return out;
}

/** Legal action count for an arbitrary player (not just the side to move). */
export function actionCount(state: MorrisState, p: Player): number {
  const empties = state.board.filter((c) => c === null).length;
  if (state.remaining[p] > 0) return empties;
  const count = morrisCount(state, p);
  if (count < 3) return 0;
  if (count === 3) return count * empties;
  let total = 0;
  for (let x = 0; x < 24; x++)
    if (state.board[x] === p)
      total += ADJACENCY[x].filter((y) => state.board[y] === null).length;
  return total;
}

/** Own pieces with no adjacent empty point (movement phase, non-flying). */
export function immobilizedCount(state: MorrisState, p: Player): number {
  if (state.remaining[p] > 0 || morrisCount(state, p) === 3) return 0;
  let total = 0;
  for (let x = 0; x < 24; x++)
    if (state.board[x] === p && ADJACENCY[x].every((y) => state.board[y] !== null)) total++;
  return total;
}
