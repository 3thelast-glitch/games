import type { Difficulty } from '../../../packages/core/src/game.ts';
import {
  parseClassicDigitalMove,
  validateClassicDigital,
  type ClassicDigitalGameMove,
} from '../../../packages/games/digital-game/classic-engine.ts';
import {
  chooseDigitalExpertMove,
  digitalFallbackMove,
} from '../../../packages/games/digital-game/expert.ts';
import type { DigitalGameState } from '../../../packages/games/digital-game/state.ts';
import type { AiWorkerLike } from './connectFourAi.ts';

/**
 * Worker-failure recovery ladder for the Digital Game (same shape as
 * Connect Four's, Claude flow spec): the AI always moves. Step 1: the
 * current worker (4s). Step 2: a fresh worker (3s). Step 3: the expert on
 * the main thread with a 250ms cap. Step 4: the first-validated-commit /
 * draw fallback. The latest validated move is what the caller applies; it
 * never lives inside the killable worker. Every candidate is validated
 * against the current position and stale request ids are discarded.
 */
export type DigitalRecoveryStep = 1 | 2 | 3 | 4;
export interface DigitalAiResult {
  move: ClassicDigitalGameMove;
  step: DigitalRecoveryStep;
}

export interface DigitalAiOptions {
  createWorker: () => AiWorkerLike;
  /** Watchdog limits for the two worker attempts. Default [4000, 3000]. */
  workerTimeoutsMs?: readonly [number, number];
  /** Main-thread search cap for step 3. Default 250ms. */
  mainThreadBudgetMs?: number;
  /** Injectable for tests; defaults to the production chooser. */
  computeMainThread?: (
    state: DigitalGameState,
    difficulty: Difficulty,
  ) => ClassicDigitalGameMove | null;
  /** Injectable for tests; defaults to the validated-commit fallback. */
  computeFallback?: (
    state: DigitalGameState,
    difficulty: Difficulty,
  ) => ClassicDigitalGameMove | null;
  newRequestId?: () => string;
}

function validMove(state: DigitalGameState, candidate: unknown): ClassicDigitalGameMove | null {
  try {
    const parsed = parseClassicDigitalMove(candidate);
    if (parsed.type === 'manipulation-start' || parsed.type === 'manipulation-reset') return null;
    // parseClassicDigitalMove only constructs public moves; the timeout
    // sentinel in its declared return type needs the stamped symbol and can
    // never arrive from a worker message.
    const move = parsed as ClassicDigitalGameMove;
    return validateClassicDigital(state, move).ok ? move : null;
  } catch {
    return null;
  }
}

function attemptWorker(
  worker: AiWorkerLike,
  state: DigitalGameState,
  difficulty: Difficulty,
  timeoutMs: number,
  requestId: string,
): Promise<ClassicDigitalGameMove> {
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

export async function requestDigitalAiMove(
  state: DigitalGameState,
  difficulty: Difficulty,
  options: DigitalAiOptions,
): Promise<DigitalAiResult | null> {
  if (state.winner !== null || state.drawReason) return null;
  const timeouts = options.workerTimeoutsMs ?? [4000, 3000];
  const newRequestId =
    options.newRequestId ??
    (() => globalThis.crypto?.randomUUID?.() ?? `dg-${Date.now()}-${Math.random()}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const worker = options.createWorker();
      const move = await attemptWorker(worker, state, difficulty, timeouts[attempt], newRequestId());
      return { move, step: (attempt + 1) as DigitalRecoveryStep };
    } catch {
      // fall through to the next rung
    }
  }
  const budget = options.mainThreadBudgetMs ?? 250;
  const computeMainThread =
    options.computeMainThread ??
    ((s: DigitalGameState, d: Difficulty) =>
      chooseDigitalExpertMove(s, d, { budgetMs: budget, targetMs: budget, cutoffMs: budget }));
  const mainThreadMove = validMove(state, computeMainThread(state, difficulty));
  if (mainThreadMove) return { move: mainThreadMove, step: 3 };
  const computeFallback =
    options.computeFallback ?? ((s: DigitalGameState) => digitalFallbackMove(s));
  const fallbackMove = validMove(state, computeFallback(state, difficulty));
  if (fallbackMove) return { move: fallbackMove, step: 4 };
  return null;
}
