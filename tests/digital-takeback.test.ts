import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OfflineMatch } from '../packages/core/src/offline.ts';
import { games } from '../packages/games/registry.ts';
import type { ClassicDigitalGameMove } from '../packages/games/digital-game/classic-engine.ts';
import {
  digitalCanTakeback,
  digitalTakebackBlockReason,
} from '../packages/games/digital-game/takeback.ts';
import type {
  DigitalGameState,
  DigitalTile,
  DigitalColor,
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

/** A match where seat 0 (human) can open with a 30-point group. */
function openingMatch() {
  const match = new OfflineMatch(games.get('digitalGame'), 'ai', () => 1_000_000);
  const used = new Set<string>();
  const s = match.current.state as DigitalGameState;
  const r10 = tile(s, 'red', 10, used);
  const b10 = tile(s, 'blue', 10, used);
  const k10 = tile(s, 'black', 10, used);
  const spare = tile(s, 'orange', 2, used);
  const aiTile = tile(s, 'blue', 3, used);
  const rigged: DigitalGameState = {
    ...s,
    racks: [
      [r10, b10, k10, spare],
      [aiTile],
    ],
    rackCounts: [4, 1],
    hasCompletedInitialMeld: [false, true],
    turn: 0,
    startingSeat: 0,
  };
  match.current = { ...match.current, state: rigged };
  return { match, opening: { type: 'commit', table: [{ tiles: [r10, b10, k10] }] } as ClassicDigitalGameMove };
}

test('takeback after the AI reply pops both plies and restores the full state', () => {
  const { match, opening } = openingMatch();
  const before = structuredClone(match.current.state) as DigitalGameState;
  match.move(opening);
  match.move({ type: 'draw' }); // AI reply
  const state = match.current.state as DigitalGameState;
  assert.equal(state.turn, 0);
  assert.equal(digitalCanTakeback(state), true);
  assert.equal(match.takeback(), true);
  const restored = match.current.state as DigitalGameState;
  assert.equal(restored.ply, before.ply);
  assert.deepEqual(restored.racks, before.racks);
  assert.deepEqual(restored.table, before.table);
  // The in-state history truncates with the snapshot: back at the pre-move
  // state there is no recorded history yet, exactly as before the play.
  assert.equal(restored.history, before.history);
});

test('takeback while the AI is thinking pops exactly one ply', () => {
  const { match, opening } = openingMatch();
  match.move(opening);
  const state = match.current.state as DigitalGameState;
  assert.equal(state.turn, 1, 'AI reply still pending');
  assert.equal(digitalCanTakeback(state), true);
  assert.equal(match.takebackPendingReply(), true);
  const restored = match.current.state as DigitalGameState;
  assert.equal(restored.turn, 0);
  assert.equal(restored.table.length, 0);
  assert.equal(restored.racks[0].length, 4);
});

test('takeback is blocked after the player own draw, timeout, pass, or with a draft open', () => {
  // After own draw.
  {
    const { match } = openingMatch();
    match.move({ type: 'draw' }); // human draws instead of opening
    match.move({ type: 'draw' }); // AI reply
    const state = match.current.state as DigitalGameState;
    assert.equal(digitalTakebackBlockReason(state), 'after-draw');
    assert.equal(digitalCanTakeback(state), false);
  }
  // After own timeout (the match applies the timeout move itself).
  {
    const { match } = openingMatch();
    const state = match.current.state as DigitalGameState;
    match.move(match.game.timeoutMove as ClassicDigitalGameMove);
    void state;
    match.move({ type: 'draw' }); // AI reply
    const after = match.current.state as DigitalGameState;
    assert.equal(digitalTakebackBlockReason(after), 'after-timeout');
  }
  // Draft open.
  {
    const { match, opening } = openingMatch();
    match.move(opening);
    match.move({ type: 'draw' });
    const state = match.current.state as DigitalGameState;
    assert.equal(
      digitalTakebackBlockReason({ ...state, manipulationInProgress: true }),
      'draft-open',
    );
  }
});

test('engine declares the takeback budget per difficulty', () => {
  const plugin = games.get('digitalGame');
  assert.equal(plugin.aiTakebacks?.easy, Number.POSITIVE_INFINITY);
  assert.equal(plugin.aiTakebacks?.medium, 3);
  assert.equal(plugin.aiTakebacks?.hard, 0);
});
