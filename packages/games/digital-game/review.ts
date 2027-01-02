import { validateMeld } from './rules.ts';
import type { DigitalGameState, DigitalMeld } from './state.ts';

/**
 * In-board post-round review for the Digital Game (Claude flow spec §3.7).
 * Rebuilds the display state after the first `upto` history entries (entry
 * 0 is the deal). Play entries are lossless: drop every table meld sharing
 * a tile with a recorded new set, then add the new sets. Seats whose drawn
 * tiles are hidden in a projected history are reconstructed as count-only
 * placeholder racks, matching the online privacy projection.
 */
export function buildDigitalFromHistory(state: DigitalGameState, upto: number): DigitalGameState {
  const entries = state.history;
  if (!entries || entries[0]?.t !== 'deal') return state;
  const deal = entries[0];
  const playerCount = deal.racks.length;
  const racks: string[][] = deal.racks.map((rack) => [...rack]);
  const opened = Array.from({ length: playerCount }, () => false);
  let table: DigitalMeld[] = [];
  const last = Math.min(upto, entries.length - 1);

  for (let index = 1; index <= last; index++) {
    const entry = entries[index];
    if (entry.t === 'play') {
      const newTiles = new Set(entry.sets.flat());
      table = table.filter((meld) => !meld.tiles.some((id) => newTiles.has(id)));
      const rack = racks[entry.seat];
      for (const set of entry.sets) {
        for (const id of set) {
          const at = rack.indexOf(id);
          if (at >= 0) rack.splice(at, 1);
        }
      }
      entry.sets.forEach((set, setIndex) => {
        const validation = validateMeld(set.map((id) => state.tiles[id]).filter(Boolean));
        table.push({
          id: `review-${index}-${setIndex}`,
          tiles: [...set],
          type: validation.ok ? validation.type : 'group',
        });
      });
      opened[entry.seat] = true;
    } else if (entry.t === 'draw') {
      const rack = racks[entry.seat];
      if (entry.tiles) rack.push(...entry.tiles);
      else
        for (let item = 0; item < entry.count; item++)
          rack.push(`hidden-review-${entry.seat}-${index}-${item}`);
    }
  }

  // Pool size at this point: the final pool plus every later draw put back.
  let poolCount = state.drawPool.length;
  for (let index = last + 1; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.t === 'draw') poolCount += entry.count;
  }
  const isFinal = last === entries.length - 1;
  const nextEntry = entries[last + 1];
  const turn =
    nextEntry && nextEntry.t !== 'deal' ? nextEntry.seat : isFinal ? state.turn : deal.startingSeat;

  return {
    ...state,
    tiles: state.tiles,
    racks,
    rackCounts: racks.map((rack) => rack.length),
    drawPool: Array.from({ length: poolCount }, (_, index) => `review-pool-${index}`),
    table,
    hasCompletedInitialMeld: opened,
    scores: isFinal ? state.scores : state.scores.map(() => 0),
    winner: isFinal ? state.winner : null,
    drawReason: isFinal ? state.drawReason : null,
    turn,
    ply: last,
    lastAction:
      entries[last]?.t === 'play'
        ? 'commit'
        : entries[last]?.t === 'draw'
          ? entries[last].why === 'chosen'
            ? 'draw'
            : 'timeout'
          : entries[last]?.t === 'pass'
            ? 'pass'
            : null,
    manipulationInProgress: false,
  };
}
