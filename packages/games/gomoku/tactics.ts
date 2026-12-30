import type { Player } from '../../core/src/game.ts';
import type { Cell } from '../shared/lines.ts';

export const GOMOKU_DIM = 15;
export const GOMOKU_CELLS = GOMOKU_DIM * GOMOKU_DIM;
export const CENTER = 7 * GOMOKU_DIM + 7;

const DIRECTIONS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
] as const;

/** All 572 length-5 windows on a 15x15 board, plus the windows touching each cell. */
export const WINDOWS: number[][] = (() => {
  const result: number[][] = [];
  for (let r = 0; r < GOMOKU_DIM; r++)
    for (let c = 0; c < GOMOKU_DIM; c++)
      for (const [dr, dc] of DIRECTIONS) {
        const endR = r + dr * 4;
        const endC = c + dc * 4;
        if (endR < 0 || endR >= GOMOKU_DIM || endC < 0 || endC >= GOMOKU_DIM) continue;
        result.push(Array.from({ length: 5 }, (_, n) => (r + dr * n) * GOMOKU_DIM + (c + dc * n)));
      }
  return result;
})();

export const CELL_WINDOWS: number[][] = (() => {
  const per: number[][] = Array.from({ length: GOMOKU_CELLS }, () => []);
  WINDOWS.forEach((w, wi) => w.forEach((cell) => per[cell].push(wi)));
  return per;
})();

/** Empty intersections where `side` completes five in a row. Deduplicated, ascending. */
export function winningMoves(board: Cell[], side: Player): number[] {
  const found = new Set<number>();
  for (const w of WINDOWS) {
    let own = 0;
    let empty = -1;
    let blocked = false;
    for (const i of w) {
      if (board[i] === side) own++;
      else if (board[i] === null) {
        if (empty !== -1) {
          blocked = true;
          break;
        }
        empty = i;
      } else {
        blocked = true;
        break;
      }
    }
    if (!blocked && own === 4 && empty !== -1) found.add(empty);
  }
  return [...found].sort((a, b) => a - b);
}

/** True when placing `side` at `at` completes a line of five or more. */
export function completesFive(board: Cell[], at: number, side: Player): boolean {
  const row = Math.floor(at / GOMOKU_DIM);
  const col = at % GOMOKU_DIM;
  for (const [dr, dc] of DIRECTIONS) {
    let count = 1;
    for (const sign of [-1, 1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (
        r >= 0 &&
        r < GOMOKU_DIM &&
        c >= 0 &&
        c < GOMOKU_DIM &&
        board[r * GOMOKU_DIM + c] === side
      ) {
        count++;
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (count >= 5) return true;
  }
  return false;
}

/** Empty intersections within Chebyshev distance `radius` of any stone. Empty board -> center. */
export function candidateCells(board: Cell[], radius = 2): number[] {
  const marked = new Uint8Array(GOMOKU_CELLS);
  let any = false;
  for (let i = 0; i < GOMOKU_CELLS; i++) {
    if (board[i] === null) continue;
    any = true;
    const r = Math.floor(i / GOMOKU_DIM);
    const c = i % GOMOKU_DIM;
    for (let dr = -radius; dr <= radius; dr++)
      for (let dc = -radius; dc <= radius; dc++) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr >= 0 && rr < GOMOKU_DIM && cc >= 0 && cc < GOMOKU_DIM)
          marked[rr * GOMOKU_DIM + cc] = 1;
      }
  }
  if (!any) return [CENTER];
  const result: number[] = [];
  for (let i = 0; i < GOMOKU_CELLS; i++) if (marked[i] && board[i] === null) result.push(i);
  return result;
}

/**
 * Moves for `side` that create two or more distinct winning intersections next turn
 * (a fork / double threat). Two winning lines that share one empty intersection are
 * a single threat, not a fork — winningMoves deduplicates by intersection.
 */
export function forkMoves(board: Cell[], side: Player): number[] {
  const forks: number[] = [];
  for (const at of candidateCells(board)) {
    board[at] = side;
    const wins = winningMoves(board, side).length;
    board[at] = null;
    if (wins >= 2) forks.push(at);
  }
  return forks;
}

/** Winning intersections for both sides in a single window pass. */
export function allWinningMoves(board: Cell[]): { p0: number[]; p1: number[] } {
  const found: Record<Player, Set<number>> = { 0: new Set(), 1: new Set() };
  for (const w of WINDOWS) {
    let c0 = 0;
    let c1 = 0;
    let empty = -1;
    let empties = 0;
    for (const i of w) {
      if (board[i] === 0) c0++;
      else if (board[i] === 1) c1++;
      else {
        empties++;
        empty = i;
      }
    }
    if (empties !== 1) continue;
    if (c0 === 4) found[0].add(empty);
    else if (c1 === 4) found[1].add(empty);
  }
  return { p0: [...found[0]].sort((a, b) => a - b), p1: [...found[1]].sort((a, b) => a - b) };
}

/**
 * End intersections of `side`'s live (open) threes — the cells an opponent must
 * answer. A live three is a run of three with both ends empty and room beyond
 * at least one end to become an open four.
 */
export function openThreeEnds(board: Cell[], side: Player): number[] {
  const at = (r: number, c: number): Cell | 'edge' =>
    r < 0 || r >= GOMOKU_DIM || c < 0 || c >= GOMOKU_DIM ? 'edge' : board[r * GOMOKU_DIM + c];
  const ends = new Set<number>();
  for (const [dr, dc] of DIRECTIONS) {
    for (let r = 0; r < GOMOKU_DIM; r++) {
      for (let c = 0; c < GOMOKU_DIM; c++) {
        if (board[r * GOMOKU_DIM + c] !== side) continue;
        if (at(r - dr, c - dc) === side) continue;
        let len = 0;
        while (at(r + dr * len, c + dc * len) === side) len++;
        if (len !== 3) continue;
        const br = r - dr;
        const bc = c - dc;
        const ar = r + dr * len;
        const ac = c + dc * len;
        if (at(br, bc) !== null || at(ar, ac) !== null) continue;
        const beyond = at(br - dr, bc - dc) === null || at(ar + dr, ac + dc) === null;
        if (!beyond) continue;
        ends.add(br * GOMOKU_DIM + bc);
        ends.add(ar * GOMOKU_DIM + ac);
      }
    }
  }
  return [...ends].sort((a, b) => a - b);
}

/**
 * Cells where `side` creates a four-threat (a window reaching four stones with
 * one empty left). These are the standard counter to an opponent's open three:
 * the opponent must answer the four instead of completing the three.
 */
export function fourThreatMoves(board: Cell[], side: Player): number[] {
  const found = new Set<number>();
  for (const w of WINDOWS) {
    let own = 0;
    let other = 0;
    const empties: number[] = [];
    for (const i of w) {
      if (board[i] === side) own++;
      else if (board[i] !== null) other++;
      else empties.push(i);
    }
    if (other === 0 && own === 3 && empties.length === 2)
      for (const e of empties) found.add(e);
  }
  return [...found].sort((a, b) => a - b);
}

export interface ThreatReport {
  /** Intersections where the side to move wins immediately. */
  wins: number[];
  /** Intersections where the opponent would win next turn. */
  opponentWins: number[];
  /** Fork moves available to the side to move. */
  forks: number[];
  /** Fork moves available to the opponent. */
  opponentForks: number[];
}

export function analyzeThreats(board: Cell[], side: Player): ThreatReport {
  const other = (1 - side) as Player;
  return {
    wins: winningMoves(board, side),
    opponentWins: winningMoves(board, other),
    forks: forkMoves(board, side),
    opponentForks: forkMoves(board, other),
  };
}
