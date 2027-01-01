import { opponent, type Player } from '../../core/src/game.ts';
import type { AbaloneState } from './state.ts';
import {
  DIST,
  NEXT,
  confirmedThreatTargets,
  ejectableTargets,
  posLegalMoveCount,
  toPos,
  type Pos,
} from './tactics.ts';

/**
 * Abalone expert evaluation (Astra's frozen numbers, 2027-01-01):
 * Eval(P) = F(P) − F(O) + tempo, tempo = +6 when P is to move, −6 when O is.
 *
 * F(P) =
 *   ejection value of the ejection difference (table below, signed)
 *   + Σ over P's marbles of centre[d] + cohesion[d] × friendly neighbours
 *     + edge[d]      (d = the marble's distance from the centre; cohesion
 *     is indexed by the marble's OWN distance, per Astra's table layout)
 *   + threat value by DISTINCT confirmed targets (0/1/2/3+ → base value,
 *     or the at-5-ejections value when P has already scored 5)
 *   − 50 × P's rim marbles the opponent can eject in one move
 * Mobility is symmetric (+3 per move of difference, capped ±30) and the
 * terminal score is ±1,000,000 ∓ ply from the evaluated player's view.
 */
export const WIN_SCORE = 1_000_000;

const EJECTION_TABLE = [0, 1000, 2075, 3250, 4600, 6250];
const CENTRE = [25, 20, 10, 0, -10];
const COHESION = [10, 8, 4, 2, 1];
const EDGE = [0, 0, 0, -15, -50];
const THREAT_BASE = [0, 300, 410, 520];
const THREAT_AT_FIVE = [0, 780, 1080, 1380];
export const TEMPO = 6;

function positional(pos: Pos, player: Player): number {
  let score = 0;
  for (let i = 0; i < pos.cells.length; i++) {
    const marble = pos.cells[i];
    if (!marble || marble.owner !== player) continue;
    const d = DIST[i];
    let neighbours = 0;
    for (let dir = 0; dir < 6; dir++) {
      const n = NEXT[i * 6 + dir];
      if (n >= 0 && pos.cells[n]?.owner === player) neighbours++;
    }
    score += CENTRE[d] + COHESION[d] * neighbours + EDGE[d];
  }
  const threats = Math.min(confirmedThreatTargets(pos, player).size, 3);
  score += (pos.captured[player] >= 5 ? THREAT_AT_FIVE : THREAT_BASE)[threats];
  score -= 50 * ejectableTargets(pos, opponent(player)).size;
  return score;
}

/** Static evaluation of a position from `player`'s perspective. */
export function evaluatePos(pos: Pos, player: Player): number {
  if (pos.winner !== null) return pos.winner === player ? WIN_SCORE : -WIN_SCORE;
  const foe = opponent(player);
  const diff = pos.captured[player] - pos.captured[foe];
  const ejectionSigned =
    diff >= 0 ? EJECTION_TABLE[Math.min(diff, 5)] : -EJECTION_TABLE[Math.min(-diff, 5)];
  // Mobility saturates at a 10-move difference (±30), so the player's
  // count can stop early once it is 10 ahead of the foe's exact count.
  const foeMoves = posLegalMoveCount(pos, foe);
  const playerMoves = posLegalMoveCount(pos, player, foeMoves + 10);
  const mobility =
    playerMoves >= foeMoves + 10
      ? 30
      : Math.max(-30, Math.min(30, 3 * (playerMoves - foeMoves)));
  return (
    ejectionSigned +
    positional(pos, player) -
    positional(pos, foe) +
    mobility +
    (pos.turn === player ? TEMPO : -TEMPO)
  );
}

/** Static evaluation of a game state from `player`'s perspective. */
export function evaluateAbaloneExpert(state: AbaloneState, player: Player): number {
  return evaluatePos(toPos(state), player);
}
