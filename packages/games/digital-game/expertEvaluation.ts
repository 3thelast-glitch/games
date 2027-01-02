import { catalogRackMelds } from './meldCatalog.ts';
import { rackPenalty } from './rules.ts';
import type { DigitalGameState } from './state.ts';
import type { Seat } from '../../core/src/game.ts';

/**
 * Strategic scoring for the Digital expert (Astra spec §3): a single-turn,
 * information-safe evaluation over the transition a candidate commit makes.
 * Weights are tunable starting coefficients, not certified values.
 */
export const EXPERT_WEIGHTS = {
  rackOut: 1_000_000,
  penaltyPointRemoved: 4,
  tileRemoved: 24,
  becameOpened: 80,
  meldOpportunity: 10,
  flexibleConnection: 5,
  isolatedHighRetained: -8,
  excessRackTile: -6,
  rackJokerRetained: 35,
  opponentPressurePerTile: 15,
} as const;

function rackPotential(state: DigitalGameState, rack: readonly string[]): number {
  if (!rack.length) return 0;
  const melds = catalogRackMelds(state, rack);
  const sorted = [...melds].sort((a, b) => b.score - a.score || b.tiles.length - a.tiles.length);
  const used = new Set<string>();
  let meldCount = 0;
  for (const meld of sorted) {
    if (meld.tiles.some((id) => used.has(id))) continue;
    meldCount++;
    for (const id of meld.tiles) used.add(id);
  }
  const participating = new Set(melds.flatMap((meld) => meld.tiles));
  let connections = 0;
  for (const id of rack) if (!used.has(id) && participating.has(id)) connections++;
  return meldCount * EXPERT_WEIGHTS.meldOpportunity + connections * EXPERT_WEIGHTS.flexibleConnection;
}

function isolatedHighTiles(state: DigitalGameState, rack: readonly string[]): number {
  if (!rack.length) return 0;
  const participating = new Set(catalogRackMelds(state, rack).flatMap((meld) => meld.tiles));
  let count = 0;
  for (const id of rack) {
    const tile = state.tiles[id];
    if (!tile || tile.isJoker || (tile.value ?? 0) < 10) continue;
    if (!participating.has(id)) count++;
  }
  return count;
}

/**
 * Score the transition `before -> after` for `player`. Both states are the
 * expert's information-safe view (opponent racks are counts only), so this
 * function reads the player's own rack and the public opponent counts.
 */
export function evaluateExpertTransition(
  before: DigitalGameState,
  after: DigitalGameState,
  player: Seat,
  opponentCounts: readonly number[],
): number {
  const beforeRack = before.racks[player] ?? [];
  const afterRack = after.racks[player] ?? [];
  const tilesRemoved = beforeRack.length - afterRack.length;
  let score = 0;
  if (afterRack.length === 0) score += EXPERT_WEIGHTS.rackOut;
  score += (rackPenalty(before, player) - rackPenalty(after, player)) * EXPERT_WEIGHTS.penaltyPointRemoved;
  score += tilesRemoved * EXPERT_WEIGHTS.tileRemoved;
  if (!before.hasCompletedInitialMeld[player] && after.hasCompletedInitialMeld[player])
    score += EXPERT_WEIGHTS.becameOpened;
  score += rackPotential(after, afterRack) - rackPotential(before, beforeRack);
  score += isolatedHighTiles(after, afterRack) * EXPERT_WEIGHTS.isolatedHighRetained;
  score += Math.max(0, afterRack.length - 10) * EXPERT_WEIGHTS.excessRackTile;
  if (afterRack.length > 0 && afterRack.some((id) => after.tiles[id]?.isJoker))
    score += EXPERT_WEIGHTS.rackJokerRetained;
  if (tilesRemoved > 0 && opponentCounts.some((count) => count <= 3))
    score += tilesRemoved * EXPERT_WEIGHTS.opponentPressurePerTile;
  return score;
}
