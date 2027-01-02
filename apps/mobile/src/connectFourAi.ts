import type { Difficulty } from '../../../packages/core/src/game.ts';
import { chooseConnectFourExpertMove } from '../../../packages/games/connect-four/expert.ts';
import { connectFourFallbackMove } from '../../../packages/games/connect-four/review.ts';
import {
  parseConnectFourMove,
  validateConnectFour,
} from '../../../packages/games/connect-four/rules.ts';
import type {
  ConnectFourMove,
  ConnectFourState,
} from '../../../packages/games/connect-four/state.ts';

/**
 * Worker-failure recovery ladder for Connect Four (Claude ruling, build
 * priority #1): the AI always moves. Step 1: the current worker (4s).
 * Step 2: a fresh worker (3s). Step 3: the same engine on the main thread
 * with a 250ms cap. Step 4: the precomputed win/block/center fallback.
 * Every candidate move is validated against the current position, and
 * responses carrying a stale request id are discarded.
 */
export interface AiWorkerLike {
  postMessage: (message: unknown) => void;
  terminate: () => void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type ConnectFourRecoveryStep = 1 | 2 | 3 | 4;
export interface ConnectFourAiResult {
  move: ConnectFourMove;
  step: ConnectFourRecoveryStep;
}

export interface ConnectFourAiOptions {
  createWorker: () => AiWorkerLike;
  /** Watchdog limits for the two worker attempts. Default [4000, 3000]. */
  workerTimeoutsMs?: readonly [number, number];
  /** Main-thread search cap for step 3. Default 250ms. */
  mainThreadBudgetMs?: number;
  /** Injectable for tests; defaults to the production expert. */
  computeMainThread?: (
    state: ConnectFourState,
    difficulty: Difficulty,
  ) => ConnectFourMove | null;
  /** Injectable for tests; defaults to the win/block/center fallback. */
  computeFallback?: (
    state: ConnectFourState,
    difficulty: Difficulty,
  ) => ConnectFourMove | null;
  newRequestId?: () => string;
}

function validMove(state: ConnectFourState, candidate: unknown): ConnectFourMove | null {
  try {
    const move = parseConnectFourMove(candidate);
    return validateConnectFour(state, move).ok ? move : null;
  } catch {
    return null;
  }
}

function attemptWorker(
  worker: AiWorkerLike,
  state: ConnectFourState,
  difficulty: Difficulty,
  timeoutMs: number,
  requestId: string,
): Promise<ConnectFourMove> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      action();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('ai-timeout'))), timeoutMs);
    worker.onmessage = (event) => {
      const data = event.data as { requestId?: string; move?: unknown; error?: unknown } | null;
      if (!data || data.requestId !== requestId) return; // stale response: keep waiting
      if (data.error) {
        finish(() => reject(new Error('ai-error')));
        return;
      }
      const move = validMove(state, data.move);
      if (move) finish(() => resolve(move));
      else finish(() => reject(new Error('ai-invalid-move')));
    };
    worker.onerror = () => finish(() => reject(new Error('ai-crash')));
    try {
      worker.postMessage({ state, difficulty, requestId });
    } catch {
      finish(() => reject(new Error('ai-crash')));
    }
  });
}

export async function requestConnectFourAiMove(
  state: ConnectFourState,
  difficulty: Difficulty,
  options: ConnectFourAiOptions,
): Promise<ConnectFourAiResult | null> {
  if (state.winner !== null || state.drawReason) return null;
  const timeouts = options.workerTimeoutsMs ?? [4000, 3000];
  const newRequestId =
    options.newRequestId ??
    (() => globalThis.crypto?.randomUUID?.() ?? `c4-${Date.now()}-${Math.random()}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const worker = options.createWorker();
      const move = await attemptWorker(
        worker,
        state,
        difficulty,
        timeouts[attempt],
        newRequestId(),
      );
      return { move, step: (attempt + 1) as ConnectFourRecoveryStep };
    } catch {
      // fall through to the next rung
    }
  }
  const computeMainThread =
    options.computeMainThread ??
    ((s: ConnectFourState, d: Difficulty) =>
      chooseConnectFourExpertMove(s, d, { budgetMs: options.mainThreadBudgetMs ?? 250 }));
  const mainThreadMove = validMove(state, computeMainThread(state, difficulty));
  if (mainThreadMove) return { move: mainThreadMove, step: 3 };
  const computeFallback =
    options.computeFallback ??
    ((s: ConnectFourState, d: Difficulty) => connectFourFallbackMove(s, d));
  const fallbackMove = validMove(state, computeFallback(state, difficulty));
  if (fallbackMove) return { move: fallbackMove, step: 4 };
  return null;
}
