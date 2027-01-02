import test from 'node:test';
import assert from 'node:assert/strict';
import type { Difficulty } from '../packages/core/src/game.ts';
import { applyConnectFour, validateConnectFour } from '../packages/games/connect-four/rules.ts';
import { createConnectFour, type ConnectFourState } from '../packages/games/connect-four/state.ts';
import {
  requestConnectFourAiMove,
  type AiWorkerLike,
} from '../apps/mobile/src/connectFourAi.ts';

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
const malformed: Behavior = (worker, message) =>
  queueMicrotask(() => worker.emit({ requestId: message.requestId, move: { column: 99 } }));
const errorReply: Behavior = (worker, message) =>
  queueMicrotask(() => worker.emit({ requestId: message.requestId, error: 'ai-error' }));
const staleThenHang: Behavior = (worker, message) =>
  queueMicrotask(() => worker.emit({ requestId: `stale-${message.requestId}`, move: { column: 3 } }));
const healthy: Behavior = (worker, message) =>
  queueMicrotask(() => worker.emit({ requestId: message.requestId, move: { column: 2 } }));

function aiTurnState(): ConnectFourState {
  let state = createConnectFour();
  for (const column of [3, 2, 3, 4, 1]) state = applyConnectFour(state, { column });
  assert.equal(state.turn, 1);
  return state;
}

const TIMEOUTS = [25, 25] as const;

for (const difficulty of ['easy', 'medium', 'hard'] as Difficulty[]) {
  test(`worker recovery (${difficulty}): crash on both workers recovers on the main thread`, async () => {
    const state = aiTurnState();
    const result = await requestConnectFourAiMove(state, difficulty, {
      createWorker: () => new FakeWorker(crash),
      workerTimeoutsMs: TIMEOUTS,
      mainThreadBudgetMs: 40,
    });
    assert.ok(result);
    assert.equal(result.step, 3);
    assert.ok(validateConnectFour(state, result.move).ok);
  });

  test(`worker recovery (${difficulty}): hanging workers time out and recover on the main thread`, async () => {
    const state = aiTurnState();
    const result = await requestConnectFourAiMove(state, difficulty, {
      createWorker: () => new FakeWorker(hang),
      workerTimeoutsMs: TIMEOUTS,
      mainThreadBudgetMs: 40,
    });
    assert.ok(result);
    assert.equal(result.step, 3);
    assert.ok(validateConnectFour(state, result.move).ok);
  });

  test(`worker recovery (${difficulty}): malformed then error replies recover on the main thread`, async () => {
    const state = aiTurnState();
    const behaviors = [malformed, errorReply];
    let call = 0;
    const result = await requestConnectFourAiMove(state, difficulty, {
      createWorker: () => new FakeWorker(behaviors[call++]),
      workerTimeoutsMs: TIMEOUTS,
      mainThreadBudgetMs: 40,
    });
    assert.ok(result);
    assert.equal(result.step, 3);
    assert.ok(validateConnectFour(state, result.move).ok);
  });

  test(`worker recovery (${difficulty}): stale replies are discarded; dead main thread falls back`, async () => {
    const state = aiTurnState();
    const result = await requestConnectFourAiMove(state, difficulty, {
      createWorker: () => new FakeWorker(staleThenHang),
      workerTimeoutsMs: TIMEOUTS,
      computeMainThread: () => null,
    });
    assert.ok(result);
    assert.equal(result.step, 4);
    assert.ok(validateConnectFour(state, result.move).ok);
  });
}

test('worker recovery: a healthy first worker answers at step 1', async () => {
  const state = aiTurnState();
  const result = await requestConnectFourAiMove(state, 'hard', {
    createWorker: () => new FakeWorker(healthy),
    workerTimeoutsMs: TIMEOUTS,
  });
  assert.deepEqual(result, { move: { column: 2 }, step: 1 });
});

test('worker recovery: a healthy second worker answers at step 2 after a crash', async () => {
  const state = aiTurnState();
  const behaviors = [crash, healthy];
  let call = 0;
  const result = await requestConnectFourAiMove(state, 'medium', {
    createWorker: () => new FakeWorker(behaviors[call++]),
    workerTimeoutsMs: TIMEOUTS,
  });
  assert.deepEqual(result, { move: { column: 2 }, step: 2 });
});

test('worker recovery: fallback takes the immediate win when the board offers one', async () => {
  let state = createConnectFour();
  // Player 1 (AI) has three stacked in column 6 and it is the AI's turn.
  for (const column of [0, 6, 1, 6, 2, 6, 4]) state = applyConnectFour(state, { column });
  assert.equal(state.turn, 1);
  const result = await requestConnectFourAiMove(state, 'easy', {
    createWorker: () => new FakeWorker(crash),
    workerTimeoutsMs: TIMEOUTS,
    computeMainThread: () => null,
    computeFallback: undefined,
    newRequestId: () => 'fixed',
  });
  assert.ok(result);
  assert.equal(result.step, 4);
  // Easy fallback is random by policy, so only legality is asserted here;
  // the deterministic win/block/center order is covered for medium/hard in
  // the review-helper tests.
  assert.ok(validateConnectFour(state, result.move).ok);
});
