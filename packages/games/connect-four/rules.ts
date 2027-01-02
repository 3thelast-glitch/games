import {
  RuleError,
  isGameOver,
  opponent,
  type RulesEngine,
  type Validation,
} from '../../core/src/game.ts';
import { evaluateLines, lineThrough } from '../shared/lines.ts';
import { createConnectFour, type ConnectFourState, type ConnectFourMove } from './state.ts';
export function parseConnectFourMove(input: unknown): ConnectFourMove {
  if (!input || typeof input !== 'object') throw new RuleError('invalid-move');
  const m = input as ConnectFourMove;
  if (Object.keys(m).length !== 1 || !Number.isInteger(m.column) || m.column < 0 || m.column > 6)
    throw new RuleError('invalid-move');
  return { column: m.column };
}
export function validateConnectFour(s: ConnectFourState, m: ConnectFourMove): Validation {
  try {
    parseConnectFourMove(m);
  } catch {
    return { ok: false, code: 'invalid-move' };
  }
  if (isGameOver(s)) return { ok: false, code: 'game-over' };
  return s.board[m.column] === null ? { ok: true } : { ok: false, code: 'column-full' };
}
const AXES = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
] as const;
/**
 * Every maximal contiguous run of the dropped disc's owner, one per axis,
 * whose length is at least `length`. A run of 5+ is a single line on its axis.
 * Axis order: horizontal, vertical, diagonal-down, diagonal-up.
 */
export function allLinesThrough(
  board: readonly (0 | 1 | null)[],
  at: number,
  length = 4,
): number[][] {
  const owner = board[at];
  if (owner === null || owner === undefined) return [];
  const row = Math.floor(at / 7),
    col = at % 7;
  const lines: number[][] = [];
  for (const [dr, dc] of AXES) {
    const run = [at];
    for (const sign of [-1, 1]) {
      for (
        let r = row + dr * sign, c = col + dc * sign;
        r >= 0 && r < 6 && c >= 0 && c < 7 && board[r * 7 + c] === owner;
        r += dr * sign, c += dc * sign
      )
        run.push(r * 7 + c);
    }
    if (run.length >= length) lines.push(run.sort((a, b) => a - b));
  }
  return lines;
}
export function applyConnectFour(s: ConnectFourState, m: ConnectFourMove): ConnectFourState {
  const v = validateConnectFour(s, m);
  if (!v.ok) throw new RuleError(v.code);
  let at = 35 + m.column;
  while (s.board[at] !== null) at -= 7;
  const board = [...s.board];
  board[at] = s.turn;
  const winningLines = allLinesThrough(board, at, 4);
  const winningLine = winningLines.length ? winningLines[0] : lineThrough(board, 6, 7, at, 4);
  return {
    ...s,
    board,
    winningLine,
    winningLines,
    lastMove: at,
    history: [...(s.history ?? []), m.column],
    ply: s.ply + 1,
    turn: opponent(s.turn),
    winner: winningLines.length ? s.turn : null,
    drawReason: !winningLines.length && board.every((c) => c !== null) ? 'board-full' : null,
  };
}
export const connectFourEngine: RulesEngine<ConnectFourState, ConnectFourMove> = {
  id: 'connectFour',
  winReason: 'four-in-row',
  create: createConnectFour,
  parseMove: parseConnectFourMove,
  validate: validateConnectFour,
  apply: applyConnectFour,
  legalMoves: (s) =>
    isGameOver(s)
      ? []
      : [3, 2, 4, 1, 5, 0, 6]
          .filter((column) => s.board[column] === null)
          .map((column) => ({ column })),
  evaluate: (s, p) => evaluateLines(s.board, 6, 7, 4, p, s.turn, true),
  // Per-game take-back capability vs the AI (Claude ruling): Easy unlimited,
  // Medium 3 per game, Hard none. Absent on other games = platform default.
  aiTakebacks: { easy: Number.POSITIVE_INFINITY, medium: 3, hard: 0 },
};
