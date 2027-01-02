import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyClassicDigital,
  classicDigitalGameEngine,
  type ClassicDigitalGameMove,
} from '../packages/games/digital-game/classic-engine.ts';

const timeoutMove = () =>
  classicDigitalGameEngine.timeoutMove as unknown as ClassicDigitalGameMove;
const draftStart = (state: DigitalGameState) =>
  ({ type: 'manipulation-start', ply: state.ply }) as unknown as ClassicDigitalGameMove;
import {
  digitalPenaltySummary,
  hasCompleteDigitalHistory,
  latestDigitalTimeout,
} from '../packages/games/digital-game/history.ts';
import { projectDigitalState } from '../packages/games/digital-game/rules.ts';
import { buildDigitalFromHistory } from '../packages/games/digital-game/review.ts';
import {
  createDigitalGame,
  type DigitalGameState,
  type DigitalTile,
  type DigitalColor,
} from '../packages/games/digital-game/state.ts';

function tile(
  state: DigitalGameState,
  color: DigitalColor,
  value: number,
  used: Set<string>,
): string {
  const found = Object.values(state.tiles).find(
    (item: DigitalTile) =>
      !item.isJoker && item.color === color && item.value === value && !used.has(item.id),
  );
  assert.ok(found, `missing ${color} ${value}`);
  used.add(found.id);
  return found.id;
}

const signatures = (state: DigitalGameState) =>
  state.table.map((meld) => [...meld.tiles].sort().join('|')).sort();

function assertReplayMatches(state: DigitalGameState) {
  assert.ok(state.history);
  const replayed = buildDigitalFromHistory(state, state.history.length - 1);
  assert.deepEqual(signatures(replayed), signatures(state), 'review table diverges from live table');
  assert.deepEqual(
    replayed.racks.map((rack) => rack.length),
    state.racks.map((rack) => rack.length),
    'review rack counts diverge',
  );
}

test('Classic history records deal, plays, draws and both timeout kinds', () => {
  const used = new Set<string>();
  let s = createDigitalGame(42, 2);
  const r10 = tile(s, 'red', 10, used);
  const b10 = tile(s, 'blue', 10, used);
  const k10 = tile(s, 'black', 10, used);
  const filler = tile(s, 'orange', 2, used);
  s.racks = [
    [r10, b10, k10, filler],
    [tile(s, 'blue', 3, used)],
  ];
  s.rackCounts = [4, 1];
  s.hasCompletedInitialMeld = [false, true];
  s.turn = 0;
  assert.equal(s.history, undefined);

  // Opening commit.
  s = applyClassicDigital(s, {
    type: 'commit',
    table: [{ tiles: [r10, b10, k10] }],
  } satisfies ClassicDigitalGameMove);
  assert.ok(s.history);
  assert.equal(s.history.length, 2);
  assert.equal(s.history[0].t, 'deal');
  const play = s.history[1];
  assert.equal(play.t, 'play');
  if (play.t === 'play') {
    assert.equal(play.openingPoints, 30);
    assert.deepEqual(play.sets, [[r10, b10, k10]]);
  }
  assertReplayMatches(s);

  // Chosen draw by seat 1.
  s = applyClassicDigital(s, { type: 'draw' });
  const draw = s.history![2];
  assert.equal(draw.t, 'draw');
  if (draw.t === 'draw') {
    assert.equal(draw.why, 'chosen');
    assert.equal(draw.count, 1);
    assert.equal(draw.tiles?.length, 1);
  }
  assertReplayMatches(s);

  // Timeout with an open draft for seat 0: cancel + draw 3.
  s = applyClassicDigital(s, draftStart(s));
  assert.equal(s.history!.length, 3, 'metadata moves record nothing');
  s = applyClassicDigital(s, timeoutMove());
  const draftTimeout = s.history![3];
  assert.equal(draftTimeout.t, 'draw');
  if (draftTimeout.t === 'draw') {
    assert.equal(draftTimeout.why, 'timeout_draft');
    assert.equal(draftTimeout.count, 3);
    assert.equal(draftTimeout.seat, 0);
  }
  assertReplayMatches(s);

  // Clean timeout for seat 1: draw 1.
  s = applyClassicDigital(s, timeoutMove());
  const cleanTimeout = s.history![4];
  assert.equal(cleanTimeout.t, 'draw');
  if (cleanTimeout.t === 'draw') {
    assert.equal(cleanTimeout.why, 'timeout');
    assert.equal(cleanTimeout.count, 1);
    assert.equal(cleanTimeout.seat, 1);
  }

  const summary = digitalPenaltySummary(s.history!, 2);
  assert.deepEqual(summary[0], { timeouts: 1, penaltyTiles: 3 });
  assert.deepEqual(summary[1], { timeouts: 1, penaltyTiles: 1 });
  assert.equal(latestDigitalTimeout(s.history!)?.seat, 1);
  assert.equal(hasCompleteDigitalHistory(s), true);
});

test('timeout records the actual count when the pool runs short', () => {
  const used = new Set<string>();
  let s = createDigitalGame(43, 2);
  s.racks = [[tile(s, 'red', 4, used)], [tile(s, 'blue', 4, used)]];
  s.rackCounts = [1, 1];
  s.hasCompletedInitialMeld = [true, true];
  s.drawPool = s.drawPool.slice(0, 2);
  s.turn = 0;
  s = applyClassicDigital(s, draftStart(s));
  s = applyClassicDigital(s, timeoutMove());
  const entry = s.history?.at(-1);
  assert.equal(entry?.t, 'draw');
  if (entry?.t === 'draw') {
    assert.equal(entry.why, 'timeout_draft');
    assert.equal(entry.count, 2, 'records what was actually drawn, not the nominal 3');
  }
});

test('manipulation commit records only the changed sets', () => {
  const used = new Set<string>();
  let s = createDigitalGame(44, 2);
  const r10 = tile(s, 'red', 10, used);
  const b10 = tile(s, 'blue', 10, used);
  const k10 = tile(s, 'black', 10, used);
  const r3 = tile(s, 'red', 3, used);
  const r4 = tile(s, 'red', 4, used);
  const r5 = tile(s, 'red', 5, used);
  const r6 = tile(s, 'red', 6, used);
  const o7 = tile(s, 'orange', 7, used);
  const o8 = tile(s, 'orange', 8, used);
  const o9 = tile(s, 'orange', 9, used);
  const spare = tile(s, 'blue', 2, used);
  s.racks = [
    [r10, b10, k10, r3, r4, r5, o7, o8, o9, r6, spare],
    [tile(s, 'black', 2, used)],
  ];
  s.rackCounts = [11, 1];
  s.hasCompletedInitialMeld = [false, true];
  s.turn = 0;
  // Opening turn: the 30-point group qualifies; both small runs ride along.
  s = applyClassicDigital(s, {
    type: 'commit',
    table: [
      { tiles: [r10, b10, k10] },
      { tiles: [r3, r4, r5] },
      { tiles: [o7, o8, o9] },
    ],
  });
  s = applyClassicDigital(s, { type: 'draw' }); // seat 1
  s = applyClassicDigital(s, draftStart(s));
  s = applyClassicDigital(s, {
    type: 'commit',
    table: [
      { tiles: [r10, b10, k10] },
      { tiles: [r3, r4, r5, r6] },
      { tiles: [o7, o8, o9] },
    ],
  });
  const entry = s.history?.at(-1);
  assert.equal(entry?.t, 'play');
  if (entry?.t === 'play') {
    assert.equal(entry.sets.length, 1, 'the untouched melds are not re-recorded');
    assert.deepEqual(entry.sets[0], [r3, r4, r5, r6]);
    assert.equal(entry.openingPoints, undefined);
  }
  assertReplayMatches(s);
});

test('empty-pool draw records a pass entry', () => {
  const used = new Set<string>();
  let s = createDigitalGame(45, 2);
  s.racks = [[tile(s, 'red', 4, used)], [tile(s, 'blue', 9, used)]];
  s.rackCounts = [1, 1];
  s.hasCompletedInitialMeld = [true, true];
  s.drawPool = [];
  s.turn = 0;
  s = applyClassicDigital(s, { type: 'draw' });
  const entry = s.history?.at(-1);
  assert.equal(entry?.t, 'pass');
});

test('online projection hides other seats drawn tiles and deal racks only', () => {
  const used = new Set<string>();
  let s = createDigitalGame(46, 2);
  const r10 = tile(s, 'red', 10, used);
  const b10 = tile(s, 'blue', 10, used);
  const k10 = tile(s, 'black', 10, used);
  const spare = tile(s, 'orange', 2, used);
  s.racks = [
    [r10, b10, k10, spare],
    [tile(s, 'blue', 3, used)],
  ];
  s.rackCounts = [4, 1];
  s.hasCompletedInitialMeld = [false, true];
  s.turn = 0;
  s = applyClassicDigital(s, { type: 'commit', table: [{ tiles: [r10, b10, k10] }] });
  s = applyClassicDigital(s, { type: 'draw' }); // seat 1 draws
  s = applyClassicDigital(s, { type: 'draw' }); // seat 0 draws

  const projected = projectDigitalState(s, 0);
  assert.ok(projected.history);
  const deal = projected.history[0];
  assert.equal(deal.t, 'deal');
  if (deal.t === 'deal') {
    assert.deepEqual(deal.racks[0], [r10, b10, k10, spare]);
    assert.ok(deal.racks[1].every((id) => id.startsWith('hidden-rack-1-')));
  }
  const seat1Draw = projected.history.find((entry) => entry.t === 'draw' && entry.seat === 1);
  assert.ok(seat1Draw && seat1Draw.t === 'draw');
  assert.equal(seat1Draw.tiles, undefined, 'another seat drawn tile stays hidden');
  assert.equal(seat1Draw.count, 1, 'the audit count stays public');
  const seat0Draw = projected.history.find((entry) => entry.t === 'draw' && entry.seat === 0);
  assert.ok(seat0Draw && seat0Draw.t === 'draw');
  assert.equal(seat0Draw.tiles?.length, 1, 'own drawn tile is visible');
});
