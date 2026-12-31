import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDotsAndBoxes,
  type DotsAndBoxesMove,
  type DotsAndBoxesState,
} from '../packages/games/dots-and-boxes/state.ts';
import {
  applyDotsAndBoxes,
  legalDotsAndBoxesMoves,
} from '../packages/games/dots-and-boxes/rules.ts';
import { chooseDotsExpertMove } from '../packages/games/dots-and-boxes/ai.ts';
import {
  componentValue,
  shouldHandout,
  solveComponents,
  solveExact,
} from '../packages/games/dots-and-boxes/endgame.ts';
import { analyzeBoard } from '../packages/games/dots-and-boxes/chains.ts';
import {
  edgeFromId,
  edgeId,
  symmetryPermutations,
} from '../packages/games/dots-and-boxes/geometry.ts';

/**
 * Astra's tactical fixture suite for the Dots and Boxes expert.
 *
 * Notation: H(r,c) / V(r,c) are the engine's horizontal / vertical edges.
 * A fixture lists the UNDRAWN edges; every other edge is drawn. Claimed
 * boxes are derived from the edges and assigned to the players so the
 * stated score holds (ownership of banked boxes cannot affect the correct
 * continuation — the expert's future-value computation ignores it).
 * Player A (player 0) is always to move.
 */

const parse = (s: string): DotsAndBoxesMove => ({
  orientation: s[0] === 'H' ? 'h' : 'v',
  row: Number(s[1]),
  col: Number(s[2]),
});
const key = (m: DotsAndBoxesMove) => `${m.orientation === 'h' ? 'H' : 'V'}${m.row}${m.col}`;

const R = ['V40', 'V41', 'V42', 'V43', 'V44', 'V45'];
const T = ['V40', 'V41', 'V42', 'H52'];
const L = ['V01', 'V11', 'H10', 'H11'];
const P = ['V11', 'H10', 'H11'];

function buildFixture(undrawn: string[], scoreA: number, scoreB: number): DotsAndBoxesState {
  const state = createDotsAndBoxes();
  const skip = new Set(undrawn);
  let n = 0;
  for (let r = 0; r <= 5; r++)
    for (let c = 0; c < 5; c++)
      state.horizontalEdges[r * 5 + c] = skip.has(`H${r}${c}`) ? null : ((n++) % 2) as 0 | 1;
  for (let r = 0; r < 5; r++)
    for (let c = 0; c <= 5; c++)
      state.verticalEdges[r * 6 + c] = skip.has(`V${r}${c}`) ? null : ((n++) % 2) as 0 | 1;
  const claimedIdx: number[] = [];
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 5; c++) {
      const full =
        state.horizontalEdges[r * 5 + c] !== null &&
        state.horizontalEdges[(r + 1) * 5 + c] !== null &&
        state.verticalEdges[r * 6 + c] !== null &&
        state.verticalEdges[r * 6 + c + 1] !== null;
      if (full) claimedIdx.push(r * 5 + c);
    }
  assert.equal(claimedIdx.length, scoreA + scoreB, 'fixture score must match claimed boxes');
  claimedIdx.forEach((box, i) => (state.boxes[box] = i < scoreA ? 0 : 1));
  state.scores = [scoreA, scoreB];
  state.turn = 0;
  state.ply = 60 - undrawn.length;
  return state;
}

const expert = (state: DotsAndBoxesState): DotsAndBoxesMove => {
  const move = chooseDotsExpertMove(state, 'hard', { budgetMs: 5000 });
  assert.ok(move, 'expert must move');
  return move;
};

/** Play the rest of the game with both sides solver-optimal; return the final state. */
function playOutExact(state: DotsAndBoxesState): DotsAndBoxesState {
  let s = state;
  for (let guard = 0; guard < 80 && s.winner === null && !s.drawReason; guard++) {
    const solved = solveExact(s, Date.now() + 20000);
    assert.ok(solved, 'position must stay inside the exact solver');
    s = applyDotsAndBoxes(s, solved.move);
  }
  return s;
}

/** Apply expert moves while the turn stays with the player to move; return the moves. */
function expertTurn(state: DotsAndBoxesState): { moves: DotsAndBoxesMove[]; end: DotsAndBoxesState } {
  const player = state.turn;
  const moves: DotsAndBoxesMove[] = [];
  let s = state;
  for (let guard = 0; guard < 30 && s.turn === player && s.winner === null && !s.drawReason; guard++) {
    const move = expert(s);
    moves.push(move);
    s = applyDotsAndBoxes(s, move);
  }
  return { moves, end: s };
}

test('DB01 take the free box', () => {
  const state = buildFixture(['V00', ...R], 12, 7);
  assert.equal(key(expert(state)), 'V00');
  assert.deepEqual(playOutExact(state).scores, [13, 12]);
});

test('DB02 double finish', () => {
  const state = buildFixture(['V12'], 11, 12);
  const move = expert(state);
  assert.equal(key(move), 'V12');
  const end = applyDotsAndBoxes(state, move);
  assert.deepEqual(end.scores, [13, 12]);
  assert.equal(end.winner, 0);
});

test('DB03 sweep the final chain', () => {
  const state = buildFixture(['V01', 'V02', 'V03', 'V04', 'V05'], 10, 10);
  const { end } = expertTurn(state);
  assert.deepEqual(end.scores, [15, 10]);
  assert.equal(end.winner, 0);
});

test('DB04 maintain control: take three, surrender two', () => {
  const state = buildFixture(['V01', 'V02', 'V03', 'V04', 'V05', ...R], 5, 10);
  const { moves, end } = expertTurn(state);
  // Three single claims, then the far non-scoring handout edge V05.
  assert.deepEqual(moves.map(key), ['V01', 'V02', 'V03', 'V05']);
  assert.equal(end.scores[0], 8, 'expert claimed exactly three boxes in the turn');
  assert.deepEqual(playOutExact(end).scores, [13, 12]);
});

test('DB05 sacrifice while behind: refuse the capture path', () => {
  const state = buildFixture(['V04', 'V05', ...R], 8, 10);
  assert.equal(key(expert(state)), 'V05');
  assert.deepEqual(playOutExact(state).scores, [13, 12]);
});

test('DB06 four-box loop handout', () => {
  const state = buildFixture([...P, ...R], 8, 8);
  assert.equal(key(expert(state)), 'V11');
  assert.deepEqual(playOutExact(state).scores, [13, 12]);
});

test('DB07 reject the unnecessary handout when the rest is cheap', () => {
  const state = buildFixture([...P, ...T], 9, 9);
  const first = expert(state);
  assert.ok(['H10', 'H11'].includes(key(first)), `expected H10 or H11, got ${key(first)}`);
  const { end } = expertTurn(state);
  assert.equal(end.scores[0], 13, 'expert took all four loop boxes');
  assert.deepEqual(playOutExact(end).scores, [13, 12]);
});

test('DB08 open the loop before the chain', () => {
  const state = buildFixture([...L, ...T], 10, 8);
  const first = expert(state);
  assert.ok(L.includes(key(first)), `expected a loop edge, got ${key(first)}`);
  assert.deepEqual(playOutExact(state).scores, [13, 12]);
});

test('DB10 do not open prematurely: the only safe edge', () => {
  const state = buildFixture(['V00', 'V01', 'V02', 'V03', 'V04', 'V05', 'H02'], 9, 11);
  assert.equal(key(expert(state)), 'H02');
  assert.deepEqual(playOutExact(state).scores, [14, 11]);
});

test('DB11 sacrifice a single box', () => {
  const state = buildFixture(['H00', 'V00', ...R], 8, 11);
  const first = expert(state);
  assert.ok(['H00', 'V00'].includes(key(first)), `expected H00 or V00, got ${key(first)}`);
  assert.deepEqual(playOutExact(state).scores, [13, 12]);
});

test('DB12 bisect the two-chain', () => {
  const state = buildFixture(['H00', 'V01', 'H01', ...R], 8, 10);
  assert.equal(key(expert(state)), 'V01');
  assert.deepEqual(playOutExact(state).scores, [13, 12]);
});

test('DB13 relinquish control correctly', () => {
  const state = buildFixture(['V04', 'V05', ...L, ...T], 8, 8);
  const first = expert(state);
  assert.equal(key(first), 'V04');
  const second = expert(applyDotsAndBoxes(state, first));
  assert.equal(key(second), 'V05');
  assert.deepEqual(playOutExact(state).scores, [13, 12]);
});

test('DB14 double capture retains the turn', () => {
  const state = buildFixture(['V12', ...R], 11, 7);
  const move = expert(state);
  assert.equal(key(move), 'V12');
  const end = applyDotsAndBoxes(state, move);
  assert.deepEqual(end.scores, [13, 7]);
  assert.equal(end.turn, 0, 'A moves again after the double capture');
});

test('component solver: known multisets', () => {
  assert.equal(componentValue([]), 0);
  assert.equal(componentValue([{ kind: 'chain', n: 5 }]), 5);
  assert.equal(componentValue([{ kind: 'chain', n: 3 }]), 3);
  assert.equal(componentValue([{ kind: 'loop', n: 4 }]), 4);
  assert.equal(
    componentValue([
      { kind: 'loop', n: 4 },
      { kind: 'chain', n: 3 },
    ]),
    1,
  );
  assert.equal(
    componentValue(Array.from({ length: 5 }, () => ({ kind: 'chain', n: 5 }) as const)),
    9,
  );
});

test('component solver: the five-chain position is -9 for the player to move', () => {
  const state = createDotsAndBoxes();
  // All 30 horizontal edges drawn, every vertical undrawn: five pure 5-chains.
  state.horizontalEdges = state.horizontalEdges.map((_, i) => (i % 2) as 0 | 1);
  state.verticalEdges = state.verticalEdges.map(() => null);
  state.ply = 30;
  const solved = solveComponents(state);
  assert.ok(solved);
  assert.equal(solved.valueBoxes, -9);
  assert.equal(solved.components.length, 5);
  assert.ok(solved.components.every((c) => c.kind === 'chain' && c.boxes.length === 5));
});

test('handout thresholds follow Astra\'s table', () => {
  assert.equal(shouldHandout('chain', 2), false);
  assert.equal(shouldHandout('chain', 3), true);
  assert.equal(shouldHandout('chain', 5), true);
  assert.equal(shouldHandout('loop', 4), false);
  assert.equal(shouldHandout('loop', 5), true);
});

/** Independent brute-force future differential (no memoisation). */
function bruteForce(state: DotsAndBoxesState): number {
  const moves = legalDotsAndBoxesMoves(state);
  if (!moves.length) return 0;
  let best = -Infinity;
  for (const move of moves) {
    const next = applyDotsAndBoxes(state, move);
    const claims = next.scores[state.turn] - state.scores[state.turn];
    const value =
      claims + (next.turn === state.turn ? bruteForce(next) : -bruteForce(next));
    if (value > best) best = value;
  }
  return best;
}

test('exact solver agrees with brute force', () => {
  for (const [undrawn, a, b] of [
    { undrawn: ['V04', 'V05', ...R], a: 8, b: 10 },
    { undrawn: ['V00', ...R], a: 12, b: 7 },
  ].map((x) => [x.undrawn, x.a, x.b] as const)) {
    const state = buildFixture([...undrawn], a, b);
    const solved = solveExact(state, Date.now() + 20000);
    assert.ok(solved);
    assert.equal(solved.valueBoxes, bruteForce(state));
  }
});

test('exact solver refuses positions beyond 16 undrawn edges', () => {
  assert.equal(solveExact(createDotsAndBoxes(), Date.now() + 1000), null);
});

test('chain analysis: DB04 has two 5-chains and a sweep of five', () => {
  const state = buildFixture(['V01', 'V02', 'V03', 'V04', 'V05', ...R], 5, 10);
  const analysis = analyzeBoard(state);
  const chains = analysis.components.filter((c) => c.kind === 'chain');
  assert.equal(chains.length, 2);
  assert.ok(chains.every((c) => c.boxes.length === 5));
  assert.equal(analysis.sweepAvailable, 5);
});

test('geometry: edge id roundtrip and symmetry permutations', () => {
  const state = createDotsAndBoxes();
  for (let id = 0; id < 60; id++) assert.equal(edgeId(state, edgeFromId(state, id)), id);
  const perms = symmetryPermutations(state);
  assert.equal(perms.length, 8);
  for (const perm of perms) {
    assert.deepEqual(
      [...perm].sort((x, y) => x - y),
      Array.from({ length: 60 }, (_, i) => i),
    );
  }
  assert.deepEqual(perms[0], Array.from({ length: 60 }, (_, i) => i));
});

test('expert returns a legal move from the initial position (search path)', () => {
  const state = createDotsAndBoxes();
  const move = chooseDotsExpertMove(state, 'hard', { budgetMs: 300 });
  assert.ok(move);
  assert.ok(
    legalDotsAndBoxesMoves(state).some(
      (m) => m.orientation === move.orientation && m.row === move.row && m.col === move.col,
    ),
  );
});

test('expert returns a legal move in a 20-edge middlegame (search path)', () => {
  const state = createDotsAndBoxes();
  // Draw every horizontal edge plus the first two rows of verticals in
  // columns 0-4: 20 undrawn edges remain, above the exact solver's reach.
  state.horizontalEdges = state.horizontalEdges.map((_, i) => (i % 2) as 0 | 1);
  let n = 0;
  state.verticalEdges = state.verticalEdges.map((_, i) => {
    const row = Math.floor(i / 6);
    const col = i % 6;
    return row < 2 && col < 5 ? ((n++) % 2) as 0 | 1 : null;
  });
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 5; c++) {
      const full =
        state.horizontalEdges[r * 5 + c] !== null &&
        state.horizontalEdges[(r + 1) * 5 + c] !== null &&
        state.verticalEdges[r * 6 + c] !== null &&
        state.verticalEdges[r * 6 + c + 1] !== null;
      if (full) state.boxes[r * 5 + c] = ((r + c) % 2) as 0 | 1;
    }
  state.scores = [
    state.boxes.filter((b) => b === 0).length,
    state.boxes.filter((b) => b === 1).length,
  ];
  state.ply = 40;
  const move = chooseDotsExpertMove(state, 'hard', { budgetMs: 300 });
  assert.ok(move);
  assert.ok(
    legalDotsAndBoxesMoves(state).some(
      (m) => m.orientation === move.orientation && m.row === move.row && m.col === move.col,
    ),
  );
});
