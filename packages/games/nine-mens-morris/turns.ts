import { isGameOver, opponent } from '../../core/src/game.ts';
import { captureTargets, inMill, morrisLegalMoves } from './rules.ts';
import { morrisPosition, type MorrisMove, type MorrisState } from './state.ts';

/**
 * Complete-turn enumeration for Nine Men's Morris (Astra design, 2026-12-31).
 *
 * The engine protocol is step-based: a mill-forming action returns a
 * capture-pending state and the SAME player then plays a separate capture
 * step. Search and tactics reason about COMPLETE turns instead: one action
 * plus its capture (when a mill is formed) as a single ply. Depth decrements
 * only when control passes to the opponent. Capture choices are always
 * enumerated and searched — never resolved by a fixed rule — because taking
 * the wrong piece can hand the opponent an immediate flying win.
 *
 * A CompleteTurn carries its step list (the caller plays steps[0]; when the
 * turn includes a capture, the expert caches steps[1] against the resulting
 * capture-pending state) and the state after the final step.
 */
export interface CompleteTurn {
  steps: MorrisMove[];
  end: MorrisState;
}

/**
 * applyMorris without the validation round-trip, for moves that come from
 * morrisLegalMoves and are therefore legal by construction. Morris search
 * enumerates complete turns at every node and the validating applier
 * (legal-move regeneration + JSON comparison per move) is the bottleneck;
 * this mirrors applyMorris statement for statement, and a regression test
 * asserts both appliers agree on every complete turn of sample positions.
 */
export function applyMorrisUnchecked(s: MorrisState, m: MorrisMove): MorrisState {
  const next: MorrisState = {
    ...s,
    board: [...s.board],
    remaining: [...s.remaining],
    ply: s.ply + 1,
    capturing: false,
  };
  if (m.kind === 'capture') next.board[m.at] = null;
  else {
    if (m.kind === 'move') next.board[m.from] = null;
    else next.remaining[s.turn]--;
    next.board[m.to] = s.turn;
    next.lastMove = m.to;
    if (inMill(next, m.to) && captureTargets(next).length) {
      next.capturing = true;
      return next;
    }
  }
  next.turn = opponent(s.turn);
  const key = morrisPosition(next);
  next.positions = m.kind === 'capture' || m.kind === 'place' ? [key] : [...s.positions, key];
  if (
    next.board.filter((c) => c === next.turn).length + next.remaining[next.turn] < 3 ||
    (next.remaining.every((n) => n === 0) && !morrisLegalMoves(next).length)
  )
    next.winner = s.turn;
  else if (next.positions.filter((p) => p === key).length >= 3)
    next.drawReason = 'threefold-repetition';
  return next;
}

export function completeTurns(state: MorrisState): CompleteTurn[] {
  if (isGameOver(state)) return [];
  const out: CompleteTurn[] = [];
  const seen = new Set<string>();
  const push = (steps: MorrisMove[], end: MorrisState) => {
    const key = `${morrisPosition(end)}|${end.capturing ? 'c' : '-'}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ steps, end });
  };
  if (state.capturing) {
    for (const at of captureTargets(state))
      push([{ kind: 'capture', at }], applyMorrisUnchecked(state, { kind: 'capture', at }));
    return out;
  }
  for (const action of morrisLegalMoves(state)) {
    const mid = applyMorrisUnchecked(state, action);
    if (mid.capturing) {
      for (const at of captureTargets(mid))
        push(
          [action, { kind: 'capture', at }],
          applyMorrisUnchecked(mid, { kind: 'capture', at }),
        );
    } else push([action], mid);
  }
  return out;
}

/** Complete turns that win the game immediately for the side to move. */
export function immediateWinningTurns(state: MorrisState): CompleteTurn[] {
  return completeTurns(state).filter((t) => t.end.winner === state.turn);
}
