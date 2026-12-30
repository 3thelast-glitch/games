import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGomoku, type GomokuState } from '../packages/games/gomoku/state.ts';
import { applyGomoku, gomokuEngine } from '../packages/games/gomoku/rules.ts';
import { chooseGomokuExpertMove } from '../packages/games/gomoku/ai.ts';
import { winningMoves, forkMoves } from '../packages/games/gomoku/tactics.ts';
import type { Player } from '../packages/core/src/game.ts';

function position(
  black: [number, number][],
  white: [number, number][],
  turn: Player = 0,
): GomokuState {
  const s = createGomoku();
  for (const [r, c] of black) s.board[r * 15 + c] = 0;
  for (const [r, c] of white) s.board[r * 15 + c] = 1;
  s.turn = turn;
  s.ply = black.length + white.length;
  return s;
}

// Scattered filler stones: no two share a line, so they create no threats.
const FAR_WHITE: [number, number][] = [
  [14, 11],
  [13, 13],
  [11, 14],
  [14, 0],
];

test('gomoku expert: first move is the center on every difficulty', () => {
  for (const d of ['easy', 'medium', 'hard'] as const) {
    assert.deepEqual(chooseGomokuExpertMove(createGomoku(), d), { row: 7, col: 7 });
  }
});

test('gomoku expert: takes an immediate win instead of blocking', () => {
  const s = position(
    [
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
    ],
    [
      [14, 11],
      [14, 12],
      [14, 13],
    ],
  );
  for (const d of ['easy', 'medium', 'hard'] as const) {
    assert.deepEqual(chooseGomokuExpertMove(s, d, { random: () => 0 }), { row: 0, col: 4 });
  }
});

test('gomoku expert: completes a broken four (XX.XX)', () => {
  const s = position(
    [
      [0, 0],
      [0, 1],
      [0, 3],
      [0, 4],
    ],
    FAR_WHITE,
  );
  assert.deepEqual(chooseGomokuExpertMove(s, 'hard'), { row: 0, col: 2 });
});

test('gomoku expert: blocks the only winning intersection of a closed four', () => {
  const s = position(
    [[7, 4]],
    [
      [7, 5],
      [7, 6],
      [7, 7],
      [7, 8],
    ],
  );
  for (const d of ['easy', 'medium', 'hard'] as const) {
    assert.deepEqual(chooseGomokuExpertMove(s, d, { random: () => 0 }), { row: 7, col: 9 });
  }
});

test('gomoku expert: against an open four it blocks one end (forced loss recognized)', () => {
  const s = position(
    [[0, 0]],
    [
      [7, 5],
      [7, 6],
      [7, 7],
      [7, 8],
    ],
  );
  const move = chooseGomokuExpertMove(s, 'hard');
  assert.ok(move);
  assert.ok(
    (move.row === 7 && move.col === 4) || (move.row === 7 && move.col === 9),
    `expected a block at an open-four end, got ${JSON.stringify(move)}`,
  );
});

test('gomoku expert: plays the fork that creates two winning threats', () => {
  const s = position(
    [
      [7, 5],
      [7, 6],
      [7, 8],
      [5, 7],
      [6, 7],
      [8, 7],
    ],
    FAR_WHITE,
  );
  assert.ok(forkMoves(s.board, 0).includes(7 * 15 + 7));
  assert.deepEqual(chooseGomokuExpertMove(s, 'hard'), { row: 7, col: 7 });
  assert.deepEqual(chooseGomokuExpertMove(s, 'medium'), { row: 7, col: 7 });
});

test('gomoku expert: occupies the opponent fork point (double threat defended)', () => {
  const s = position(
    [[0, 0]],
    [
      [7, 5],
      [7, 6],
      [7, 8],
      [5, 7],
      [6, 7],
      [8, 7],
    ],
  );
  assert.ok(forkMoves(s.board, 1).includes(7 * 15 + 7));
  assert.deepEqual(chooseGomokuExpertMove(s, 'hard'), { row: 7, col: 7 });
});

test('gomoku expert: creates a double live three', () => {
  const s = position(
    [
      [7, 5],
      [7, 6],
      [5, 7],
      [6, 7],
    ],
    FAR_WHITE,
  );
  assert.deepEqual(chooseGomokuExpertMove(s, 'hard'), { row: 7, col: 7 });
});

test('gomoku expert: freestyle overline — filling the gap wins with six', () => {
  const s = position(
    [
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 4],
      [0, 5],
    ],
    FAR_WHITE,
  );
  const move = chooseGomokuExpertMove(s, 'hard');
  assert.deepEqual(move, { row: 0, col: 3 });
  assert.equal(applyGomoku(s, move!).winner, 0);
});

test('gomoku expert: winning moves are deduplicated by intersection', () => {
  // Two fours sharing one empty intersection = one mandatory block, not a fork.
  const s = position(
    [
      [7, 4],
      [7, 5],
      [7, 6],
      [7, 8],
      [4, 7],
      [5, 7],
      [6, 7],
      [8, 7],
    ],
    FAR_WHITE,
    1,
  );
  assert.deepEqual(winningMoves(s.board, 0), [7 * 15 + 7]);
});

test('gomoku: distant empty corners stay legal (rules untouched)', () => {
  const s = position([[7, 7]], [[8, 8]]);
  const legal = gomokuEngine.legalMoves(s);
  assert.ok(legal.some((m) => m.row === 0 && m.col === 0));
  assert.ok(legal.some((m) => m.row === 14 && m.col === 14));
});

test('gomoku expert: does not mutate the input state', () => {
  const s = position(
    [
      [7, 7],
      [7, 8],
    ],
    [[8, 8]],
  );
  const before = JSON.stringify(s.board);
  chooseGomokuExpertMove(s, 'hard');
  assert.equal(JSON.stringify(s.board), before);
});

test('gomoku expert: hard is deterministic and returns within its budget envelope', () => {
  const s = position(
    [
      [7, 7],
      [6, 7],
      [8, 6],
      [5, 9],
      [9, 5],
    ],
    [
      [8, 8],
      [6, 6],
      [9, 9],
      [7, 9],
    ],
  );
  const started = Date.now();
  const a = chooseGomokuExpertMove(s, 'hard');
  const elapsed = Date.now() - started;
  const b = chooseGomokuExpertMove(s, 'hard');
  assert.deepEqual(a, b);
  assert.ok(elapsed < 2000, `hard move took ${elapsed}ms`);
});

test('gomoku expert: terminal positions return null', () => {
  const s = position(
    [
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
    ],
    FAR_WHITE,
    1,
  );
  s.winner = 0;
  assert.equal(chooseGomokuExpertMove(s, 'hard'), null);
});
