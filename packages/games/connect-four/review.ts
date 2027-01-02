import type { AIOptions } from '../../core/src/ai.ts';
import { opponent, type Difficulty, type Player } from '../../core/src/game.ts';
import { applyConnectFour } from './rules.ts';
import { createConnectFour, type ConnectFourMove, type ConnectFourState } from './state.ts';

/** Rebuild the state after the first `upto` columns of a game's history. */
export function buildConnectFourFromHistory(
  columns: readonly number[],
  upto = columns.length,
): ConnectFourState {
  let state = createConnectFour();
  const n = Math.max(0, Math.min(upto, columns.length));
  for (let i = 0; i < n; i++) state = applyConnectFour(state, { column: columns[i] });
  return state;
}

/** Map from board cell index to the 1-based ply that placed the disc there. */
export function connectFourCellPly(state: ConnectFourState): Map<number, number> {
  const map = new Map<number, number>();
  const heights = [0, 0, 0, 0, 0, 0, 0];
  (state.history ?? []).forEach((column, index) => {
    const row = 5 - heights[column]++;
    map.set(row * 7 + column, index + 1);
  });
  return map;
}

/**
 * Columns where `player` wins immediately by dropping a disc into the
 * current lowest free cell — strictly gravity-playable threats only.
 * Floating (not yet playable) completing cells never count.
 */
export function immediateThreatColumns(state: ConnectFourState, player: Player): number[] {
  if (state.winner !== null || state.drawReason) return [];
  const probe: ConnectFourState =
    state.turn === player ? state : { ...state, turn: player, winner: null, drawReason: null };
  const columns: number[] = [];
  for (let column = 0; column < 7; column++) {
    if (state.board[column] !== null) continue;
    if (applyConnectFour(probe, { column }).winner === player) columns.push(column);
  }
  return columns;
}

/**
 * Cheap, always-legal recovery move (Astra ruling §5D): take an immediate
 * win, otherwise block an immediate opponent win, otherwise the first legal
 * center-out column. Easy keeps its uniform-random policy.
 */
export function connectFourFallbackMove(
  state: ConnectFourState,
  difficulty: Difficulty,
  options: AIOptions = {},
): ConnectFourMove | null {
  if (state.winner !== null || state.drawReason) return null;
  const legal = [3, 2, 4, 1, 5, 0, 6].filter((column) => state.board[column] === null);
  if (!legal.length) return null;
  if (difficulty === 'easy') {
    const rand = options.random ?? Math.random;
    const sample = Math.max(0, Math.min(0.999999, rand()));
    return { column: legal[Math.floor(sample * legal.length)] };
  }
  const wins = immediateThreatColumns(state, state.turn);
  if (wins.length) return { column: wins[0] };
  const threats = immediateThreatColumns(state, opponent(state.turn));
  if (threats.length) return { column: threats[0] };
  return { column: legal[0] };
}

export type ConnectFourLossKind = 'missed-win' | 'unstoppable' | 'missed-block' | 'opened-cell';
export interface ConnectFourLossExplanation {
  kind: ConnectFourLossKind;
  /** 0-based column the sentence points at, when it names one. */
  column?: number;
}

/**
 * One-sentence explanation of a finished game the AI won (Claude ruling):
 * replay to the position before the AI's winning drop and classify what the
 * human's last move missed. Returns null when the game was not lost to a
 * final drop or carries no history (legacy saves).
 */
export function analyzeConnectFourLoss(
  state: ConnectFourState,
): ConnectFourLossExplanation | null {
  const history = state.history;
  if (!history || history.length < 2 || state.winner === null) return null;
  const loser = opponent(state.winner);
  // Position at the start of the loser's final turn.
  const atLoserTurn = buildConnectFourFromHistory(history, history.length - 2);
  if (atLoserTurn.turn !== loser) return null;
  const loserWin = immediateThreatColumns(atLoserTurn, loser);
  if (loserWin.length) return { kind: 'missed-win', column: loserWin[0] };
  const winnerThreats = immediateThreatColumns(atLoserTurn, state.winner);
  if (winnerThreats.length >= 2) return { kind: 'unstoppable' };
  if (winnerThreats.length === 1) {
    // Blocking can still lose when the block disc itself supports a second,
    // previously floating, winning cell directly above it.
    const blocked = applyConnectFour(atLoserTurn, { column: winnerThreats[0] });
    if (immediateThreatColumns(blocked, state.winner).length) return { kind: 'unstoppable' };
    return { kind: 'missed-block', column: winnerThreats[0] };
  }
  // No playable threat existed: the loser's last disc landed directly under
  // the winning cell and made it playable.
  const winColumn = history[history.length - 1];
  const loserColumn = history[history.length - 2];
  if (loserColumn === winColumn) return { kind: 'opened-cell' };
  return { kind: 'unstoppable' };
}
