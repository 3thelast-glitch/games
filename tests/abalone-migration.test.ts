import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAbalone,
  abaloneLegalMoves,
} from '../packages/games/abalone/rules.ts';
import {
  createAbalone,
  migrateAbaloneState,
  type AbaloneState,
} from '../packages/games/abalone/state.ts';

// A save written before NAQLA-3-160-V1: the state has no draw fields at all.
function legacyState(base: AbaloneState = createAbalone()): AbaloneState {
  const legacy = { ...base } as unknown as Record<string, unknown>;
  delete legacy.positions;
  delete legacy.pliesSinceEjection;
  delete legacy.drawReason;
  return legacy as unknown as AbaloneState;
}

test('legacy save migrates to a complete, still-live state', () => {
  const migrated = migrateAbaloneState(legacyState());
  assert.equal(migrated.drawReason, null);
  assert.ok(Array.isArray(migrated.positions));
  assert.equal(migrated.positions.length, 1); // seeded with the restored position
  assert.equal(migrated.pliesSinceEjection, 0);
  // The board's game-over predicate (ui.tsx) must read it as live.
  assert.equal(migrated.winner !== null || migrated.drawReason != null, false);
});

test('first quiet move on a legacy save applies instead of throwing', () => {
  const legacy = legacyState();
  const move = abaloneLegalMoves(legacy)[0];
  assert.ok(move, 'a legal move exists at the start');
  // Before the migration fix this threw
  // "TypeError: state.positions is not iterable" at rules.ts (quiet branch).
  const next = applyAbalone(legacy, move);
  assert.equal(next.pliesSinceEjection, 1);
  assert.equal(next.positions.length, 2); // seeded key + the new position key
  assert.equal(next.drawReason, null);
});

test('mid-game legacy save migrates and play continues', () => {
  let state = createAbalone();
  for (let i = 0; i < 3; i++) state = applyAbalone(state, abaloneLegalMoves(state)[0]);
  const migrated = migrateAbaloneState(legacyState(state));
  assert.equal(migrated.ply, 3);
  const next = applyAbalone(migrated, abaloneLegalMoves(migrated)[0]);
  assert.equal(next.ply, 4);
  assert.equal(next.pliesSinceEjection, 1);
});

test('a complete state passes through migration unchanged', () => {
  const state = createAbalone();
  assert.equal(migrateAbaloneState(state), state); // same reference, no copy
});
