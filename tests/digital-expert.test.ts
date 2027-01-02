import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseMove } from '../packages/core/src/ai.ts';
import { asPlugin } from '../packages/core/src/game.ts';
import {
  applyClassicDigital,
  classicDigitalGameEngine,
  validateClassicDigital,
  type ClassicDigitalGameMove,
} from '../packages/games/digital-game/classic-engine.ts';
import {
  buildDigitalExpertInput,
  chooseDigitalExpertMove,
  chooseDigitalExpertMoveDetailed,
  type DigitalExpertOptions,
} from '../packages/games/digital-game/expert.ts';
import {
  buildDigitalFixture,
  DIGITAL_BENCHMARK,
  DIGITAL_FIXTURES,
  type BenchmarkFixture,
  type DigitalFixture,
} from '../packages/games/digital-game/expertFixtures.ts';
import type { DigitalGameState } from '../packages/games/digital-game/state.ts';

/** Deterministic budgets: node-capped only, no wall clock. */
const DETERMINISTIC: DigitalExpertOptions = {
  budgetMs: Number.POSITIVE_INFINITY,
  targetMs: Number.POSITIVE_INFINITY,
  cutoffMs: Number.POSITIVE_INFINITY,
  maxNodes: 2_000_000,
};

function shedOf(state: DigitalGameState, move: ClassicDigitalGameMove): number {
  if (move.type !== 'commit') return 0;
  const next = applyClassicDigital(state, move);
  return (state.racks[state.turn]?.length ?? 0) - (next.racks[state.turn]?.length ?? 0);
}

function checkFixture(fixture: DigitalFixture) {
  const state = buildDigitalFixture(fixture);
  const result = chooseDigitalExpertMoveDetailed(state, DETERMINISTIC);
  assert.ok(result, `${fixture.id}: expert returned no result`);
  if (fixture.expect.kind === 'none') {
    assert.notEqual(result.move.type, 'commit', `${fixture.id}: expected no play, got a commit`);
    assert.equal(result.status, 'PROVEN_NONE', `${fixture.id}: expected a proven none`);
    return;
  }
  assert.equal(result.move.type, 'commit', `${fixture.id}: expected a commit, got ${result.move.type} (${result.status})`);
  const validation = validateClassicDigital(state, result.move);
  assert.ok(validation.ok, `${fixture.id}: commit rejected by authoritative validation`);
  assert.ok(
    result.tilesShed >= fixture.expect.minTilesShed,
    `${fixture.id}: shed ${result.tilesShed} < required ${fixture.expect.minTilesShed}`,
  );
  if (fixture.expect.emptyRack) {
    const next = applyClassicDigital(state, result.move);
    assert.equal(next.racks[0].length, 0, `${fixture.id}: rack not emptied`);
    assert.equal(next.winner, 0, `${fixture.id}: rack-out not scored as a win`);
  }
}

test('Digital expert certification corpus: 48/48 frozen positions', () => {
  assert.equal(DIGITAL_FIXTURES.length, 48);
  for (const fixture of DIGITAL_FIXTURES) checkFixture(fixture);
});

test('draw-probe: forced manipulation win is never answered with a draw', () => {
  const probe = DIGITAL_FIXTURES.find((fixture) => fixture.id === 'DP-1');
  assert.ok(probe);
  const state = buildDigitalFixture(probe);
  const result = chooseDigitalExpertMoveDetailed(state, DETERMINISTIC);
  assert.ok(result);
  assert.equal(result.move.type, 'commit');
  assert.equal(result.status, 'FOUND');
  assert.equal(result.tilesShed, 2);
});

test('expert decisions are deterministic under node budgets', () => {
  for (const fixture of [DIGITAL_FIXTURES[16], DIGITAL_FIXTURES[30], DIGITAL_FIXTURES[44]]) {
    const state = buildDigitalFixture(fixture);
    const first = chooseDigitalExpertMoveDetailed(state, DETERMINISTIC);
    const second = chooseDigitalExpertMoveDetailed(state, DETERMINISTIC);
    assert.deepEqual(second?.move, first?.move, `${fixture.id}: non-deterministic move`);
  }
});

test('expert input hides opponent tiles and draw order (information equivalence)', () => {
  const fixture = DIGITAL_FIXTURES.find((item) => item.id === 'MA-10');
  assert.ok(fixture);
  const base = buildDigitalFixture(fixture);
  const variant: DigitalGameState = {
    ...base,
    racks: [base.racks[0], [base.tiles.t099.id, base.tiles.t050.id]],
    rackCounts: [base.racks[0].length, 2],
    drawPool: [...base.drawPool].reverse(),
  };
  const inputA = buildDigitalExpertInput(base);
  const inputB = buildDigitalExpertInput(variant);
  assert.deepEqual(inputB.state.racks[1], []);
  assert.equal(inputB.state.drawPool.length, inputA.state.drawPool.length);
  const moveA = chooseDigitalExpertMoveDetailed(base, DETERMINISTIC);
  const moveB = chooseDigitalExpertMoveDetailed(variant, DETERMINISTIC);
  assert.deepEqual(moveB?.move, moveA?.move, 'hidden information changed the expert decision');
});

test('worker chooser: Hard uses the expert, Easy/Medium stay generic and legal', () => {
  const fixture = DIGITAL_FIXTURES.find((item) => item.id === 'DP-1');
  assert.ok(fixture);
  const state = buildDigitalFixture(fixture);
  const hard = chooseDigitalExpertMove(state, 'hard', DETERMINISTIC);
  assert.equal(hard?.type, 'commit');
  for (const difficulty of ['easy', 'medium'] as const) {
    const move = chooseDigitalExpertMove(state, difficulty, { budgetMs: 50 });
    assert.ok(move, `${difficulty}: no move`);
    assert.ok(validateClassicDigital(state, move).ok, `${difficulty}: illegal move`);
  }
});

// --- Paired decision benchmark (Astra §10.1) ---

const legacyPlugin = asPlugin(classicDigitalGameEngine);

function legacyShed(state: DigitalGameState): number {
  // budgetMs 1 collapses legacy Hard to its deterministic greedy first ply;
  // the comparison targets its move generator, which is the known defect.
  const move = chooseMove(legacyPlugin, state, 'hard', { budgetMs: 1 }) as
    | ClassicDigitalGameMove
    | null;
  if (!move) return 0;
  assert.ok(validateClassicDigital(state, move).ok, 'legacy move illegal');
  return shedOf(state, move);
}

test('paired decision benchmark: 40 frozen positions vs legacy Hard', () => {
  assert.equal(DIGITAL_BENCHMARK.length, 40);
  let manipulationCount = 0;
  let discovered = 0;
  let expertManipulationShed = 0;
  let legacyManipulationShed = 0;
  for (const fixture of DIGITAL_BENCHMARK as BenchmarkFixture[]) {
    const state = buildDigitalFixture(fixture);
    const result = chooseDigitalExpertMoveDetailed(state, DETERMINISTIC);
    assert.ok(result, `${fixture.id}: no result`);
    if (result.move.type === 'commit')
      assert.ok(validateClassicDigital(state, result.move).ok, `${fixture.id}: illegal commit`);
    if (fixture.expect.kind === 'play') {
      assert.equal(result.move.type, 'commit', `${fixture.id}: expert drew on a playable position`);
      assert.ok(result.tilesShed >= fixture.witnessShed, `${fixture.id}: shed below witness`);
    } else {
      assert.notEqual(result.move.type, 'commit', `${fixture.id}: expert played on a blocked position`);
    }
    if (fixture.kind === 'manipulation') {
      manipulationCount++;
      if (result.tilesShed > fixture.decoyShed) discovered++;
      expertManipulationShed += result.tilesShed;
      legacyManipulationShed += legacyShed(state);
    }
  }
  assert.equal(manipulationCount, 16);
  assert.ok(
    discovered / manipulationCount >= 0.9,
    `manipulation discovery ${discovered}/${manipulationCount} < 90%`,
  );
  const improvement =
    (expertManipulationShed - legacyManipulationShed) / Math.max(1, legacyManipulationShed);
  assert.ok(
    improvement >= 0.25,
    `tiles-shed improvement ${(improvement * 100).toFixed(1)}% < 25% (expert ${expertManipulationShed} vs legacy ${legacyManipulationShed})`,
  );
});
