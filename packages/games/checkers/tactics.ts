import { applyCheckers, checkersLegalMoves } from './rules.ts';
import type { CheckersState, CheckersMove } from './state.ts';

/**
 * Whole-move tactics for American/English draughts.
 *
 * The engine protocol is step-based (a capture chain is several steps under
 * `forcedFrom`), but search and tactics reason about COMPLETE moves: one full
 * turn, i.e. a quiet step or an entire capture chain. A CompleteMove carries
 * its step list (the caller plays steps[0]; the engine asks again mid-chain)
 * and the state after the final step.
 */
export interface CompleteMove {
  steps: CheckersMove[];
  end: CheckersState;
  captures: number;
  promotion: boolean;
}

export const isCaptureStep = (state: CheckersState, m: CheckersMove): boolean =>
  Math.abs(Math.floor(m.to / 8) - Math.floor(m.from / 8)) === 2;

/** Every complete move available to the side to move (chains fully expanded). */
export function completeMoves(state: CheckersState): CompleteMove[] {
  const results: CompleteMove[] = [];
  const expand = (s: CheckersState, steps: CheckersMove[], captures: number, promotion: boolean) => {
    if (steps.length > 0 && s.forcedFrom === null) {
      results.push({ steps, end: s, captures, promotion });
      return;
    }
    const moves = checkersLegalMoves(s);
    if (!moves.length) {
      if (steps.length > 0) results.push({ steps, end: s, captures, promotion });
      return;
    }
    for (const m of moves) {
      const next = applyCheckers(s, m);
      const cap = isCaptureStep(s, m);
      const promo = promotion || (next.board[m.to]?.king === true && s.board[m.from]?.king !== true);
      if (cap && next.forcedFrom !== null) expand(next, [...steps, m], captures + 1, promo);
      else results.push({ steps: [...steps, m], end: next, captures: captures + (cap ? 1 : 0), promotion: promo });
    }
  };
  expand(state, [], 0, false);
  return results;
}

/** Squares of `owner` pieces that an enemy piece could capture right now (static geometry). */
export function capturableSquares(state: CheckersState, owner: 0 | 1): Set<number> {
  const board = state.board;
  const enemy = (owner === 0 ? 1 : 0) as 0 | 1;
  const out = new Set<number>();
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p || p.owner !== enemy) continue;
    const row = Math.floor(i / 8),
      col = i % 8;
    const dirs = p.king ? [-1, 1] : [enemy === 0 ? -1 : 1];
    for (const dr of dirs)
      for (const dc of [-1, 1]) {
        const midR = row + dr,
          midC = col + dc,
          landR = row + dr * 2,
          landC = col + dc * 2;
        if (landR < 0 || landR > 7 || landC < 0 || landC > 7) continue;
        const mid = board[midR * 8 + midC];
        if (mid?.owner === owner && board[landR * 8 + landC] === null) out.add(midR * 8 + midC);
      }
  }
  return out;
}

/** Step destinations (quiet + capture landings) available to the piece on `from`. */
export function stepDestinations(state: CheckersState, from: number): number[] {
  const p = state.board[from];
  if (!p) return [];
  const row = Math.floor(from / 8),
    col = from % 8;
  const out: number[] = [];
  const dirs = p.king ? [-1, 1] : [p.owner === 0 ? -1 : 1];
  for (const dr of dirs)
    for (const dc of [-1, 1]) {
      const r1 = row + dr,
        c1 = col + dc;
      if (r1 < 0 || r1 > 7 || c1 < 0 || c1 > 7) continue;
      const mid = state.board[r1 * 8 + c1];
      if (mid === null) out.push(r1 * 8 + c1);
      else if (mid.owner !== p.owner) {
        const r2 = row + dr * 2,
          c2 = col + dc * 2;
        if (r2 >= 0 && r2 <= 7 && c2 >= 0 && c2 <= 7 && state.board[r2 * 8 + c2] === null)
          out.push(r2 * 8 + c2);
      }
    }
  return out;
}

/** Complete moves that win the game immediately for the side to move. */
export function immediateWinningMoves(state: CheckersState): CompleteMove[] {
  return completeMoves(state).filter((m) => m.end.winner === state.turn);
}
