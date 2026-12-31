import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCheckers, type CheckersState } from '../packages/games/checkers/state.ts';
import { applyCheckers, checkersLegalMoves } from '../packages/games/checkers/rules.ts';
import { completeMoves } from '../packages/games/checkers/tactics.ts';
import { chooseCheckersExpertMove } from '../packages/games/checkers/ai.ts';

type P = { sq: number; owner: 0 | 1; king?: boolean };
const S = (pieces: P[], turn: 0 | 1 = 0): CheckersState => {
  const s = createCheckers();
  s.board = Array.from({ length: 64 }, () => null);
  for (const p of pieces) s.board[p.sq] = { owner: p.owner, king: p.king ?? false };
  s.turn = turn;
  s.forcedFrom = null;
  s.positions = [];
  return s;
};
const hard = (s: CheckersState) => chooseCheckersExpertMove(s, 'hard', { budgetMs: 300 });

test('expert takes the mandatory capture over quiet moves', () => {
  const s = S([
    { sq: 42, owner: 0 },
    { sq: 53, owner: 0 },
    { sq: 35, owner: 1 },
  ]);
  assert.deepEqual(hard(s), { from: 42, to: 28 });
});

test('expert completes a forced double jump across two calls', () => {
  let s = S([
    { sq: 40, owner: 0 },
    { sq: 33, owner: 1 },
    { sq: 19, owner: 1 },
  ]);
  const first = hard(s);
  assert.deepEqual(first, { from: 40, to: 26 });
  s = applyCheckers(s, first!);
  assert.equal(s.forcedFrom, 26);
  const second = hard(s);
  assert.deepEqual(second, { from: 26, to: 12 });
  s = applyCheckers(s, second!);
  assert.equal(s.board.filter((p) => p?.owner === 1).length, 0);
  assert.equal(s.turn, 1); // turn passed only after the chain ended (and ivory is wiped out)
});

test('promotion ends the turn even when a king could capture on', () => {
  const s = S([
    { sq: 21, owner: 0 },
    { sq: 12, owner: 1 },
    { sq: 10, owner: 1 },
  ]);
  const move = hard(s);
  assert.deepEqual(move, { from: 21, to: 3 });
  const next = applyCheckers(s, move!);
  assert.equal(next.board[3]?.king, true);
  assert.equal(next.turn, 1);
  assert.equal(next.board[10]?.owner, 1); // not captured: the chain stopped at crowning
});

test('a man cannot capture backwards', () => {
  const s = S([
    { sq: 35, owner: 0 },
    { sq: 44, owner: 1 },
  ]);
  assert.ok(!checkersLegalMoves(s).some((m) => m.from === 35 && m.to === 53));
  const move = hard(s);
  assert.ok(move && move.from === 35 && (move.to === 26 || move.to === 28));
});

test('kings are short: no flying capture, but adjacent captures work both ways', () => {
  const far = S([
    { sq: 35, owner: 0, king: true },
    { sq: 21, owner: 1 },
  ]);
  assert.ok(!checkersLegalMoves(far).some((m) => m.from === 35 && m.to === 21));
  const near = S([
    { sq: 35, owner: 0, king: true },
    { sq: 28, owner: 1 },
  ]);
  assert.ok(checkersLegalMoves(near).some((m) => m.from === 35 && m.to === 21));
});

test('expert finds the blockading move that wins with enemy pieces still on board', () => {
  const s = S([
    { sq: 1, owner: 1 },
    { sq: 8, owner: 0 },
    { sq: 10, owner: 0 },
    { sq: 28, owner: 0 },
  ]);
  assert.deepEqual(hard(s), { from: 28, to: 19 });
});

test('no maximum-capture rule: the expert may choose the shorter capture when it wins more', () => {
  const s = S([
    { sq: 17, owner: 0 }, // can capture the ivory king and promote: 17 -> 3
    { sq: 53, owner: 0 }, // can run a two-man chain: 53 -> 35 -> 21
    { sq: 62, owner: 0 }, // bystander: blocks the (5,4) man from ever capturing 53
    { sq: 10, owner: 1, king: true },
    { sq: 44, owner: 1 },
    { sq: 28, owner: 1 },
  ]);
  const complete = completeMoves(s);
  assert.ok(complete.some((m) => m.captures === 2), 'the double capture exists as a legal choice');
  assert.ok(complete.some((m) => m.promotion && m.captures === 1), 'the promotion capture exists');
  assert.deepEqual(hard(s), { from: 17, to: 3 });
});

test('expert refuses the poisoned king capture', () => {
  // The king may capture 26 landing safely on 17, or capture 28 landing on
  // 21 — where the man on 12 recaptures it (the man on 3 blocks the king's
  // chain continuation onto 12).
  const s = S([
    { sq: 35, owner: 0, king: true },
    { sq: 26, owner: 1 },
    { sq: 28, owner: 1 },
    { sq: 12, owner: 1 },
    { sq: 3, owner: 1 },
  ]);
  const move = hard(s);
  assert.deepEqual(move, { from: 35, to: 17 });
});

test('king captures an adjacent man in any direction', () => {
  const s = S([
    { sq: 37, owner: 0, king: true },
    { sq: 28, owner: 1 },
    { sq: 7, owner: 1 },
  ]);
  assert.deepEqual(hard(s), { from: 37, to: 19 });
});

test('initial position offers exactly the 7 quiet complete moves', () => {
  assert.equal(completeMoves(createCheckers()).length, 7);
});

test('expert is deterministic on hard and fast enough on a mid-game position', () => {
  const s = S([
    { sq: 42, owner: 0 }, { sq: 44, owner: 0 }, { sq: 37, owner: 0 }, { sq: 30, owner: 0 },
    { sq: 21, owner: 1 }, { sq: 19, owner: 1 }, { sq: 23, owner: 1 }, { sq: 12, owner: 1 },
  ]);
  const started = Date.now();
  const a = hard(s);
  const elapsed = Date.now() - started;
  const b = hard(s);
  assert.deepEqual(a, b);
  assert.ok(elapsed < 2000, `hard took ${elapsed}ms`);
});

test('expert does not mutate the input state and returns null when the game is over', () => {
  const s = S([
    { sq: 42, owner: 0 },
    { sq: 35, owner: 1 },
  ]);
  const snapshot = JSON.stringify(s);
  hard(s);
  assert.equal(JSON.stringify(s), snapshot);
  const over = S([{ sq: 42, owner: 0 }]);
  over.winner = 0;
  assert.equal(chooseCheckersExpertMove(over, 'hard'), null);
});
