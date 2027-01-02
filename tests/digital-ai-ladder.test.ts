import test from 'node:test';
import assert from 'node:assert/strict';
import { validateClassicDigital } from '../packages/games/digital-game/classic-engine.ts';
import {
  createDigitalGame,
  type DigitalGameState,
  type DigitalTile,
  type DigitalColor,
} from '../packages/games/digital-game/state.ts';
import {
  requestDigitalAiMove,
  type DigitalAiOptions,
} from '../apps/mobile/src/digitalAi.ts';
import type { AiWorkerLike } from '../apps/mobile/src/connectFourAi.ts';

type Behavior = (worker: FakeWorker, message: { requestId: string }) => void;
class FakeWorker implements AiWorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  terminated = false;
  constructor(private behavior: Behavior) {}
  postMessage(message: unknown) {
    this.behavior(this, message as { requestId: string });
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: unknown) {
    this.onmessage?.({ data });
  }
  crash() {
    this.onerror?.(new Error('worker-crash'));
  }
}

const crash: Behavior = (worker) => queueMicrotask(() => worker.crash());
const hang: Behavior = () => {};
const errorReply: Behavior = (worker, message) =>
  queueMicrotask(() => worker.emit({ requestId: message.requestId, error: 'ai-error' }));
const illegalReply: Behavior = (worker, message) =>
  queueMicrotask(() =>
    worker.emit({ requestId: message.requestId, move: { type: 'commit', table: [] } }),
  );
const drawReply: Behavior = (worker, message) =>
  queueMicrotask(() => worker.emit({ requestId: message.requestId, move: { type: 'draw' } }));
const staleThenDraw: Behavior = (worker, message) => {
  queueMicrotask(() =>
    worker.emit({ requestId: `stale-${message.requestId}`, move: { type: 'pass' } }),
  );
  setTimeout(() => worker.emit({ requestId: message.requestId, move: { type: 'draw' } }), 5);
};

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

/** AI-to-move state where the AI (seat 1) can open with a 30-point group. */
function aiTurnState(): DigitalGameState {
  const used = new Set<string>();
  const s = createDigitalGame(7, 2);
  const r10 = tile(s, 'red', 10, used);
  const b10 = tile(s, 'blue', 10, used);
  const k10 = tile(s, 'black', 10, used);
  s.racks = [
    [tile(s, 'orange', 2, used)],
    [r10, b10, k10, tile(s, 'orange', 5, used)],
  ];
  s.rackCounts = [1, 4];
  s.hasCompletedInitialMeld = [true, false];
  s.turn = 1;
  s.startingSeat = 1;
  return s;
}

const TIMEOUTS = [30, 30] as const;
const baseOptions = (behavior: Behavior): DigitalAiOptions => ({
  createWorker: () => new FakeWorker(behavior),
  workerTimeoutsMs: TIMEOUTS,
  mainThreadBudgetMs: 60,
});

test('ladder: healthy worker answers at step 1', async () => {
  const state = aiTurnState();
  const result = await requestDigitalAiMove(state, 'hard', baseOptions(drawReply));
  assert.ok(result);
  assert.equal(result.step, 1);
  assert.equal(result.move.type, 'draw');
});

test('ladder: stale response is ignored, the matching one is used', async () => {
  const state = aiTurnState();
  const result = await requestDigitalAiMove(state, 'hard', baseOptions(staleThenDraw));
  assert.ok(result);
  assert.equal(result.step, 1);
  assert.equal(result.move.type, 'draw');
});

test('ladder: crash on both workers recovers with the expert on the main thread', async () => {
  const state = aiTurnState();
  const result = await requestDigitalAiMove(state, 'hard', baseOptions(crash));
  assert.ok(result);
  assert.equal(result.step, 3);
  assert.equal(result.move.type, 'commit', 'the expert finds the opening on the main thread');
  assert.ok(validateClassicDigital(state, result.move).ok);
});

test('ladder: hanging workers time out and recover on the main thread', async () => {
  const state = aiTurnState();
  const result = await requestDigitalAiMove(state, 'hard', baseOptions(hang));
  assert.ok(result);
  assert.equal(result.step, 3);
  assert.ok(validateClassicDigital(state, result.move).ok);
});

test('ladder: illegal then error replies recover on the main thread', async () => {
  const state = aiTurnState();
  const behaviors = [illegalReply, errorReply];
  let call = 0;
  const result = await requestDigitalAiMove(state, 'hard', {
    ...baseOptions(hang),
    createWorker: () => new FakeWorker(behaviors[call++]),
  });
  assert.ok(result);
  assert.equal(result.step, 3);
  assert.ok(validateClassicDigital(state, result.move).ok);
});

test('ladder: a broken main-thread step falls back to the validated fallback', async () => {
  const state = aiTurnState();
  const result = await requestDigitalAiMove(state, 'hard', {
    ...baseOptions(crash),
    computeMainThread: () => null,
  });
  assert.ok(result);
  assert.equal(result.step, 4);
  assert.ok(validateClassicDigital(state, result.move).ok);
});

test('ladder: a finished game yields no move', async () => {
  const state = { ...aiTurnState(), winner: 0 as const };
  const result = await requestDigitalAiMove(state, 'hard', baseOptions(drawReply));
  assert.equal(result, null);
});
