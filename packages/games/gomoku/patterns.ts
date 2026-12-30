import type { Player } from '../../core/src/game.ts';
import type { Cell } from '../shared/lines.ts';
import { evaluateLines } from '../shared/lines.ts';
import { allWinningMoves, GOMOKU_DIM } from './tactics.ts';

export const FIVE_SCORE = 1_000_000_000;
const DOUBLE_WINNING_THREAT = 600_000;
const OPEN_THREE = 8_000;
const DOUBLE_THREE_BONUS = 50_000;
const EVAL_CLAMP = 10_000_000;

const DIRECTIONS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
] as const;

/** Count live (open) threes for one side: runs of three that can become an open four. */
function countOpenThrees(board: Cell[], side: Player): number {
  const at = (r: number, c: number): Cell | 'edge' =>
    r < 0 || r >= GOMOKU_DIM || c < 0 || c >= GOMOKU_DIM ? 'edge' : board[r * GOMOKU_DIM + c];
  let count = 0;
  for (const [dr, dc] of DIRECTIONS) {
    for (let r = 0; r < GOMOKU_DIM; r++) {
      for (let c = 0; c < GOMOKU_DIM; c++) {
        if (board[r * GOMOKU_DIM + c] !== side) continue;
        if (at(r - dr, c - dc) === side) continue; // only run starts
        let len = 0;
        while (at(r + dr * len, c + dc * len) === side) len++;
        if (len !== 3) continue;
        const before = at(r - dr, c - dc);
        const after = at(r + dr * len, c + dc * len);
        if (before !== null || after !== null) continue;
        const beyond =
          at(r - dr * 2, c - dc * 2) === null || at(r + dr * (len + 1), c + dc * (len + 1)) === null;
        if (beyond) count++;
      }
    }
  }
  return count;
}

function hasFive(board: Cell[], side: Player): boolean {
  const at = (r: number, c: number): Cell | 'edge' =>
    r < 0 || r >= GOMOKU_DIM || c < 0 || c >= GOMOKU_DIM ? 'edge' : board[r * GOMOKU_DIM + c];
  for (const [dr, dc] of DIRECTIONS)
    for (let r = 0; r < GOMOKU_DIM; r++)
      for (let c = 0; c < GOMOKU_DIM; c++) {
        if (board[r * GOMOKU_DIM + c] !== side) continue;
        if (at(r - dr, c - dc) === side) continue;
        let len = 0;
        while (at(r + dr * len, c + dc * len) === side) len++;
        if (len >= 5) return true;
      }
  return false;
}

/**
 * Fast pattern evaluation from `side`'s perspective, built for search leaves:
 * the repo's tuned window scorer (shared evaluateLines) carries development
 * play, and explicit tactical pattern terms are layered on top — a double
 * winning threat (open four or fork of fours) is near-decisive, and live
 * threes are priced with a double-three bonus. A completed five dominates.
 */
export function evaluatePosition(board: Cell[], side: Player): number {
  const other = (1 - side) as Player;
  if (hasFive(board, side)) return FIVE_SCORE;
  if (hasFive(board, other)) return -FIVE_SCORE;
  let score = evaluateLines(board, GOMOKU_DIM, GOMOKU_DIM, 5, side, side);
  const wins = allWinningMoves(board);
  const myWins = side === 0 ? wins.p0 : wins.p1;
  const theirWins = side === 0 ? wins.p1 : wins.p0;
  if (myWins.length >= 2) score += DOUBLE_WINNING_THREAT;
  if (theirWins.length >= 2) score -= DOUBLE_WINNING_THREAT;
  const myThrees = countOpenThrees(board, side);
  const theirThrees = countOpenThrees(board, other);
  score += myThrees * OPEN_THREE - theirThrees * OPEN_THREE;
  if (myThrees >= 2) score += DOUBLE_THREE_BONUS;
  if (theirThrees >= 2) score -= DOUBLE_THREE_BONUS;
  return Math.max(-EVAL_CLAMP, Math.min(EVAL_CLAMP, score));
}
