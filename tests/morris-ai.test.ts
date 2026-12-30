import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMorris,
  morrisPosition,
  type MorrisState,
} from '../packages/games/nine-mens-morris/state.ts';
import {
  applyMorris,
  inMill,
  morrisLegalMoves,
} from '../packages/games/nine-mens-morris/rules.ts';
import { completeTurns } from '../packages/games/nine-mens-morris/turns.ts';
import {
  executableMillTargets,
  hasShuttle,
  openMillTargets,
} from '../packages/games/nine-mens-morris/tactics.ts';
import { morrisTTKey } from '../packages/games/nine-mens-morris/search.ts';
import { chooseMorrisExpertMove } from '../packages/games/nine-mens-morris/ai.ts';

// Point indices follow MORRIS_POINTS (compass map in the advisors file):
// ONW 0, ON 1, ONE 2, OE 3, OSE 4, OS 5, OSW 6, OW 7, MNW 8, MN 9, MNE 10,
// ME 11, MSE 12, MS 13, MSW 14, MW 15, INW 16, IN 17, INE 18, IE 19,
// ISE 20, IS 21, ISW 22, IW 23.
const S = (
  a: number[],
  b: number[],
  opts: { turn?: 0 | 1; remaining?: [number, number]; capturing?: boolean } = {},
): MorrisState => {
  const s = createMorris();
  s.board = Array(24).fill(null);
  for (const i of a) s.board[i] = 0;
  for (const i of b) s.board[i] = 1;
  s.turn = opts.turn ?? 0;
  s.remaining = opts.remaining ?? [0, 0];
  s.capturing = opts.capturing ?? false;
  s.positions = [morrisPosition(s)];
  return s;
};
const hard = (s: MorrisState, budgetMs = 600) =>
  chooseMorrisExpertMove(s, 'hard', { budgetMs });
const count = (s: MorrisState, p: 0 | 1) => s.board.filter((c) => c === p).length;

// ——— Astra fixtures 1–3: placement ———

test('fixture 1: placement attacks and defends at ON (forms a mill, blocks the spoke)', () => {
  const s = S([0, 2], [9, 17], { remaining: [7, 7] });
  const move = hard(s, 1500);
  assert.deepEqual(move, { kind: 'place', to: 1 });
  const mid = applyMorris(s, move!);
  assert.equal(mid.capturing, true);
  const capture = hard(mid);
  assert.equal(capture?.kind, 'capture');
  const end = applyMorris(mid, capture!);
  assert.equal(count(end, 1), 1);
  assert.equal(end.turn, 1);
});

test('fixture 2: mandatory strategic block at ON', () => {
  const s = S([7, 20], [0, 2], { remaining: [7, 7] });
  assert.deepEqual(hard(s, 1500), { kind: 'place', to: 1 });
});

test('fixture 3: double mill at ON removes exactly one piece', () => {
  // REDESIGNED after hand verification (the checkers precedent): with the
  // advisors' original mid-placement position the expert demonstrably
  // prefers other placements — placing INE (18) builds a double threat
  // that guarantees the same mill+capture a turn later, and after the
  // double mill B answers with a double threat of its own (IW/ISW) while
  // A's two mills sit locked around the shared ON piece. So "place ON" is
  // not the unique best move there. This version keeps the advisors'
  // geometry (A pairs ONW/ONE and MN/IN around ON) but makes it the final
  // placement with B pair-free and unable to build counterplay: the double
  // mill is now-or-never and uniquely dominant.
  const s = S([0, 2, 5, 9, 11, 14, 17, 20], [4, 6, 8, 13, 15, 18, 19, 21], {
    remaining: [1, 1],
  });
  const turn = completeTurns(s).find((t) => t.steps[0].kind === 'place' && t.steps[0].to === 1);
  assert.ok(turn, 'the double-mill placement exists as a complete turn');
  assert.equal(turn.steps.length, 2, 'one action + exactly one capture');
  const move = hard(s, 1500);
  assert.deepEqual(move, { kind: 'place', to: 1 });
  const mid = applyMorris(s, move!);
  assert.equal(mid.capturing, true);
  const end = applyMorris(mid, hard(mid)!);
  assert.equal(count(end, 1), 7, 'B lost exactly one piece to the double mill');
  assert.equal(end.capturing, false);
  assert.equal(end.turn, 1);
  assert.ok(inMill(end, 1), 'ON sits in both completed mills');
});

// ——— Astra fixtures 4–9: movement and capture ———

test('fixture 4: immediate mill victory — every enemy piece is protected, any capture wins', () => {
  let s = S([0, 2, 9, 22], [6, 5, 4]);
  const first = hard(s);
  assert.deepEqual(first, { kind: 'move', from: 9, to: 1 });
  s = applyMorris(s, first!);
  assert.equal(s.capturing, true);
  const capture = hard(s);
  assert.equal(capture?.kind, 'capture');
  s = applyMorris(s, capture!);
  assert.equal(count(s, 1), 2);
  assert.equal(s.winner, 0);
});

test('fixture 5: capture choice breaks the enemy threat (never feeds the flying win)', () => {
  const s = S([0, 1, 2], [6, 4, 19, 8], { capturing: true });
  const move = hard(s);
  assert.equal(move?.kind, 'capture');
  assert.ok(
    move.kind === 'capture' && (move.at === 6 || move.at === 4),
    `expected capture of OSW or OSE, got ${JSON.stringify(move)}`,
  );
});

test('fixture 6: protected mill — IW is the only legal capture target', () => {
  const s = S([0, 1, 2], [6, 5, 4, 23], { capturing: true });
  assert.deepEqual(morrisLegalMoves(s), [{ kind: 'capture', at: 23 }]);
  assert.deepEqual(hard(s), { kind: 'capture', at: 23 });
});

test('fixture 7: quiet blockade victory — MN to ON wins without forming a mill', () => {
  const s = S([7, 3, 5, 9], [0, 2, 6, 4]);
  const move = hard(s);
  assert.deepEqual(move, { kind: 'move', from: 9, to: 1 });
  const end = applyMorris(s, move!);
  assert.equal(end.capturing, false);
  assert.equal(end.winner, 0);
  assert.equal(count(end, 1), 4, 'B keeps all four pieces but has no legal move');
});

test('fixture 8: flying victory — IS flies to ON, then a capture ends it', () => {
  let s = S([0, 2, 21], [6, 4, 23]);
  const first = hard(s);
  assert.deepEqual(first, { kind: 'move', from: 21, to: 1 });
  s = applyMorris(s, first!);
  assert.equal(s.capturing, true);
  const capture = hard(s);
  assert.equal(capture?.kind, 'capture');
  s = applyMorris(s, capture!);
  assert.equal(s.winner, 0);
});

test('fixture 9: false open mill — ON is open but NOT executable', () => {
  const s = S([0, 2, 21, 11], [6, 4, 16, 12]);
  assert.ok(openMillTargets(s, 0).has(1), 'the mill is open');
  assert.ok(!executableMillTargets(s, 0).has(1), 'but no outside piece can reach ON');
  assert.equal(executableMillTargets(s, 0).size, 0);
});

// ——— Astra fixtures 10–13 ———

test('fixture 10: alternating-mill shuttle — both captures are granted in sequence', () => {
  let s = S([0, 1, 2, 8, 10], [22, 21, 20, 23, 19]);
  assert.equal(hasShuttle(s, 0), true, 'tactics sees the shuttle before it runs');
  s = applyMorris(s, { kind: 'move', from: 1, to: 9 }); // ON -> MN closes the middle mill
  assert.equal(s.capturing, true);
  s = applyMorris(s, { kind: 'capture', at: 19 }); // captures IE
  assert.equal(s.turn, 1);
  assert.equal(count(s, 1), 4);
  s = applyMorris(s, { kind: 'move', from: 23, to: 16 }); // IW -> INW
  assert.equal(s.turn, 0);
  s = applyMorris(s, { kind: 'move', from: 9, to: 1 }); // MN -> ON re-forms the outer mill
  assert.equal(s.capturing, true);
  s = applyMorris(s, { kind: 'capture', at: 16 }); // captures INW
  assert.equal(count(s, 1), 3);
  assert.equal(s.winner, null);
});

test('fixture 11: poisoned mill — hard refuses to fly IN to ON', () => {
  const s = S([0, 2, 17], [6, 4, 22, 20]);
  const move = hard(s, 1500);
  assert.ok(move, 'a move is returned');
  assert.ok(
    !(move.kind === 'move' && move.from === 17 && move.to === 1),
    `the poisoned mill was chosen: ${JSON.stringify(move)}`,
  );
  assert.ok(
    morrisLegalMoves(s).some((m) => JSON.stringify(m) === JSON.stringify(move)),
    'the chosen move is legal',
  );
});

test('fixture 12: reject the losing mill; the safe mill captures ISW or ISE', () => {
  // Astra's claim, verified by hand: ONW->OE (0->3) loses with EVERY capture
  // (B flies a pair home and A drops to two), and OSE->ON (4->1) loses with
  // captures MN/MN-east (9/17) but is safe capturing ISW/ISE (22/20). The
  // advisors do NOT claim 4->1 is the only safe first step — a quiet fly
  // that leaves B without an immediate win (e.g. 0->21, occupying the
  // [20,21,22] pair point while B's slides cannot reach OS) is equally
  // acceptable — so this test asserts the safety property, not one move.
  const s = S([0, 2, 4], [9, 17, 22, 20]);
  const bWinsAtOnce = (after: MorrisState) =>
    completeTurns(after).some((t) => t.end.winner === 1);
  for (const t of completeTurns(s)) {
    const a = t.steps[0];
    if (a.kind === 'move' && a.from === 0 && a.to === 3)
      assert.ok(bWinsAtOnce(t.end), 'every 0->3 capture really does lose at once');
    if (a.kind === 'move' && a.from === 4 && a.to === 1) {
      const cap = t.steps[1];
      assert.ok(cap?.kind === 'capture');
      if (cap.kind === 'capture' && (cap.at === 9 || cap.at === 17))
        assert.ok(bWinsAtOnce(t.end), '4->1 capturing 9/17 really does lose at once');
      if (cap.kind === 'capture' && (cap.at === 22 || cap.at === 20))
        assert.ok(!bWinsAtOnce(t.end), '4->1 capturing 22/20 is safe');
    }
  }
  const first = hard(s, 1500);
  assert.ok(first, 'a move is returned');
  assert.ok(
    !(first.kind === 'move' && first.from === 0 && first.to === 3),
    `the losing mill was chosen: ${JSON.stringify(first)}`,
  );
  const mid = applyMorris(s, first!);
  if (mid.capturing) {
    const capture = hard(mid);
    assert.ok(capture?.kind === 'capture');
    const end = applyMorris(mid, capture!);
    assert.ok(!bWinsAtOnce(end), 'the played capture must not hand B an immediate win');
    if (first.kind === 'move' && first.from === 4 && first.to === 1)
      assert.ok(
        capture.kind === 'capture' && (capture.at === 22 || capture.at === 20),
        `expected the safe capture (ISW or ISE), got ${JSON.stringify(capture)}`,
      );
  } else {
    assert.ok(!bWinsAtOnce(mid), 'the played move must not hand B an immediate win');
  }
});

test('fixture 13: threefold repetition over eight completed turns declares a draw', () => {
  let s = S([0, 2, 4, 6], [16, 18, 20, 22]);
  const cycle: Array<{ kind: 'move'; from: number; to: number }> = [
    { kind: 'move', from: 0, to: 1 },
    { kind: 'move', from: 16, to: 17 },
    { kind: 'move', from: 1, to: 0 },
    { kind: 'move', from: 17, to: 16 },
  ];
  for (const m of cycle) s = applyMorris(s, m);
  assert.equal(s.drawReason, null, 'two occurrences are not yet a draw');
  for (const m of cycle) s = applyMorris(s, m);
  assert.equal(s.drawReason, 'threefold-repetition');
});

// ——— Regressions ———

test('regression: capturing down from four to three activates flying immediately', () => {
  let s = S([0, 1, 2], [6, 4, 19, 8], { capturing: true });
  s = applyMorris(s, { kind: 'capture', at: 8 });
  assert.equal(count(s, 1), 3);
  assert.equal(s.turn, 1);
  assert.ok(
    morrisLegalMoves(s).some((m) => m.kind === 'move' && m.from === 19 && m.to === 5),
    'B may now fly to a non-adjacent point',
  );
});

test('regression: two board pieces plus reserves stay alive', () => {
  let s = S([0, 1, 2], [10, 11], { capturing: true, remaining: [0, 4] });
  s = applyMorris(s, { kind: 'capture', at: 10 });
  assert.equal(s.winner, null);
  assert.equal(count(s, 1), 1);
  const moves = morrisLegalMoves(s);
  assert.ok(moves.length > 0 && moves.every((m) => m.kind === 'place'));
});

test('regression: the final placement transitions into the movement phase', () => {
  let s = S([0, 2, 4, 6, 9, 11, 13, 15], [3, 5, 7, 8, 10, 12, 14, 16, 17], {
    remaining: [1, 0],
  });
  s = applyMorris(s, { kind: 'place', to: 18 });
  assert.deepEqual(s.remaining, [0, 0]);
  assert.equal(s.winner, null);
  const moves = morrisLegalMoves(s);
  assert.ok(moves.length > 0 && moves.every((m) => m.kind === 'move'));
});

test('regression: TT keys separate reserves and capturing on identical occupancy', () => {
  const base = S([0, 2], [9, 17], { remaining: [7, 7] });
  const otherReserves = S([0, 2], [9, 17], { remaining: [6, 7] });
  const capturing = S([0, 2], [9, 17], { remaining: [7, 7], capturing: true });
  assert.notEqual(morrisTTKey(base), morrisTTKey(otherReserves));
  assert.notEqual(morrisTTKey(base), morrisTTKey(capturing));
});

test('regression: complete turns agree with the validating engine, step by step', () => {
  const samples = [
    S([0, 2], [9, 17], { remaining: [7, 7] }),
    S([0, 2, 9, 22], [6, 5, 4]),
    S([0, 1, 2], [6, 4, 19, 8], { capturing: true }),
    S([0, 2, 17], [6, 4, 22, 20]),
    S([0, 1, 2, 8, 10], [22, 21, 20, 23, 19]),
  ];
  for (const s of samples)
    for (const turn of completeTurns(s)) {
      let viaEngine = s;
      for (const step of turn.steps) viaEngine = applyMorris(viaEngine, step);
      assert.equal(morrisPosition(viaEngine), morrisPosition(turn.end));
      assert.equal(viaEngine.capturing, turn.end.capturing);
      assert.equal(viaEngine.winner, turn.end.winner);
      assert.equal(viaEngine.drawReason, turn.end.drawReason);
    }
});

test('expert is deterministic on hard, fast enough, and does not mutate its input', () => {
  const s = S([0, 2, 9, 17, 20], [4, 6, 12, 19, 22]);
  const snapshot = JSON.stringify(s);
  const started = Date.now();
  const a = hard(s, 300);
  const elapsed = Date.now() - started;
  const b = hard(s, 300);
  assert.deepEqual(a, b);
  assert.ok(elapsed < 3000, `hard took ${elapsed}ms`);
  assert.equal(JSON.stringify(s), snapshot);
});

test('interrupted search still returns a legal move; game over returns null', () => {
  const s = S([0, 2, 9, 17, 20], [4, 6, 12, 19, 22]);
  const move = chooseMorrisExpertMove(s, 'hard', { budgetMs: 1 });
  assert.ok(
    move && morrisLegalMoves(s).some((m) => JSON.stringify(m) === JSON.stringify(move)),
    'the fallback move is legal',
  );
  const over = S([0, 1, 2], [6, 4]);
  over.winner = 0;
  assert.equal(chooseMorrisExpertMove(over, 'hard'), null);
});
