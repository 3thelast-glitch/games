import { hasCompleteDigitalHistory } from './history.ts';
import type { DigitalGameState } from './state.ts';
import type { Seat } from '../../core/src/game.ts';

/**
 * Takeback availability for the Digital Game (Claude flow spec §2). A
 * takeback returns to the start of the player's most recent COMMITTED play;
 * after their own draw, timeout penalty, or pass it is never available, and
 * never while a manipulation draft is open. The move history is the
 * authority: the player's last recorded action decides, whether the AI has
 * already replied or is still thinking.
 */
export type DigitalTakebackBlock =
  | 'no-history'
  | 'draft-open'
  | 'after-draw'
  | 'after-timeout'
  | 'after-pass';

export function digitalTakebackBlockReason(
  state: DigitalGameState,
  humanSeat: Seat = 0,
): DigitalTakebackBlock | null {
  if (state.manipulationInProgress) return 'draft-open';
  if (hasCompleteDigitalHistory(state)) {
    const entries = state.history ?? [];
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      if (entry.t === 'deal' || entry.seat !== humanSeat) continue;
      if (entry.t === 'play') return null;
      if (entry.t === 'pass') return 'after-pass';
      return entry.why === 'chosen' ? 'after-draw' : 'after-timeout';
    }
    return 'no-history';
  }
  // No recorded history (a round restored from before history shipped):
  // only the pending-reply case is decidable, from the state's last action.
  if (state.turn === humanSeat) return 'no-history';
  switch (state.lastAction) {
    case 'commit':
      return null;
    case 'draw':
      return 'after-draw';
    case 'timeout':
      return 'after-timeout';
    case 'pass':
      return 'after-pass';
    default:
      return 'no-history';
  }
}

export function digitalCanTakeback(state: DigitalGameState, humanSeat: Seat = 0): boolean {
  return digitalTakebackBlockReason(state, humanSeat) === null;
}
