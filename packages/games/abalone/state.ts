import type { TwoPlayerState, Player } from '../../core/src/game.ts';
export type Hex = readonly [number, number];
export interface Marble {
  id: string;
  owner: Player;
}
export interface Motion {
  marble: Marble;
  from: Hex;
  to: Hex;
  ejected: boolean;
}
export interface AbaloneState extends TwoPlayerState {
  gameId: 'abalone';
  board: Record<string, Marble>;
  captured: [number, number];
  lastMove: Motion[];
  drawReason: string | null;
  /**
   * Position keys (board + side to move) seen since the last ejection.
   * NAQLA house rule NAQLA-3-160-V1 clears this history on every ejection;
   * a third occurrence of the current key is an automatic draw.
   */
  positions: string[];
  /** Consecutive plies since the last ejection (NAQLA-3-160-V1 cap: 160). */
  pliesSinceEjection: number;
}
export const abalonePosition = (s: AbaloneState): string =>
  `${s.turn}:` +
  Object.keys(s.board)
    .sort()
    .map((key) => `${key}=${s.board[key].owner}`)
    .join(';');
export interface AbaloneMove {
  marbles: Hex[];
  direction: number;
}
export const DIRECTIONS: readonly Hex[] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];
export const hexKey = (hex: Hex) => `${hex[0]},${hex[1]}`;
export const fromKey = (key: string): Hex => key.split(',').map(Number) as [number, number];
export const addHex = (a: Hex, b: Hex): Hex => [a[0] + b[0], a[1] + b[1]];
export const onBoard = ([q, r]: Hex) =>
  Number.isInteger(q) &&
  Number.isInteger(r) &&
  Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= 4;
export const HEXES: Hex[] = [];
for (let r = -4; r <= 4; r++) for (let q = -4; q <= 4; q++) if (onBoard([q, r])) HEXES.push([q, r]);
export function createAbalone(): AbaloneState {
  const board: Record<string, Marble> = {};
  let id = 0;
  for (const [q, r] of HEXES) {
    if (r >= 3 || (r === 2 && q >= -2 && q <= 0))
      board[hexKey([q, r])] = { owner: 0, id: `m${id++}` };
    if (r <= -3 || (r === -2 && q >= 0 && q <= 2))
      board[hexKey([q, r])] = { owner: 1, id: `m${id++}` };
  }
  const state: AbaloneState = {
    gameId: 'abalone',
    board,
    turn: 0,
    ply: 0,
    winner: null,
    drawReason: null,
    captured: [0, 0],
    lastMove: [],
    positions: [],
    pliesSinceEjection: 0,
  };
  state.positions = [abalonePosition(state)];
  return state;
}

/**
 * Restore compatibility for saves written before NAQLA-3-160-V1 added the
 * draw fields: a legacy state carries no positions, pliesSinceEjection or
 * drawReason. Fills the missing fields (the repetition history restarts
 * from the restored position) and returns an already-complete state
 * unchanged, by reference.
 */
export function migrateAbaloneState(state: AbaloneState): AbaloneState {
  if (
    Array.isArray(state.positions) &&
    typeof state.pliesSinceEjection === 'number' &&
    state.drawReason !== undefined
  )
    return state;
  const migrated: AbaloneState = {
    ...state,
    drawReason: state.drawReason ?? null,
    positions: Array.isArray(state.positions) ? state.positions : [],
    pliesSinceEjection:
      typeof state.pliesSinceEjection === 'number' ? state.pliesSinceEjection : 0,
  };
  if (migrated.positions.length === 0)
    migrated.positions = [abalonePosition(migrated)];
  return migrated;
}
