import { validateMeld } from './rules.ts';
import type {
  DigitalGameState,
  DigitalHistoryEntry,
} from './state.ts';
import type { Seat } from '../../core/src/game.ts';

/**
 * Recording and reading the Classic move history. The Classic engine calls
 * `recordClassicHistory` inside its apply, so the entry lands in the same
 * state transition (and, online, the same CAS write) as the move itself.
 */

const meldSignature = (tiles: string[]) => [...tiles].sort().join('|');

/** New or changed melds of `next` relative to `state`, as tile-id arrays. */
export function changedMeldSets(state: DigitalGameState, next: DigitalGameState): string[][] {
  const remaining = new Map<string, number>();
  for (const meld of state.table) {
    const key = meldSignature(meld.tiles);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const changed: string[][] = [];
  for (const meld of next.table) {
    const key = meldSignature(meld.tiles);
    const count = remaining.get(key) ?? 0;
    if (count > 0) {
      remaining.set(key, count - 1);
    } else {
      changed.push([...meld.tiles]);
    }
  }
  return changed;
}

function addedRackTiles(before: string[], after: string[]): string[] {
  const beforeSet = new Set(before);
  return after.filter((id) => !beforeSet.has(id));
}

export type ClassicHistoryMove =
  | { type: 'draw' }
  | { type: 'pass' }
  | { type: 'commit' }
  | { type: 'timeout' };

/**
 * Derive the history entry for an applied Classic move and return the next
 * state's entry list. `move` is the semantic kind (the caller maps the
 * internal timeout sentinel to 'timeout'). Metadata moves never reach this
 * function. The deal entry is seeded lazily from the pre-move state when a
 * match starts recording at ply 0; a state that already has plies but no
 * history starts an incomplete list whose review stays unavailable.
 */
export function recordClassicHistory(
  state: DigitalGameState,
  move: ClassicHistoryMove,
  next: DigitalGameState,
): DigitalHistoryEntry[] {
  const base: DigitalHistoryEntry[] = state.history
    ? [...state.history]
    : state.ply === 0
      ? [
          {
            t: 'deal',
            racks: state.racks.map((rack) => [...rack]),
            startingSeat: state.startingSeat,
          },
        ]
      : [];
  const seat = state.turn;
  if (move.type === 'timeout') {
    const tiles = addedRackTiles(state.racks[seat] ?? [], next.racks[seat] ?? []);
    base.push({
      t: 'draw',
      seat,
      why: state.manipulationInProgress ? 'timeout_draft' : 'timeout',
      count: tiles.length,
      tiles,
    });
    return base;
  }
  if (move.type === 'pass') {
    base.push({ t: 'pass', seat });
    return base;
  }
  if (move.type === 'draw') {
    // The Classic adapter turns a legacy draw on an empty pool into a pass.
    if (next.lastAction === 'pass') {
      base.push({ t: 'pass', seat });
      return base;
    }
    const tiles = addedRackTiles(state.racks[seat] ?? [], next.racks[seat] ?? []);
    base.push({ t: 'draw', seat, why: 'chosen', count: tiles.length, tiles });
    return base;
  }
  // commit
  const sets = changedMeldSets(state, next);
  const entry: Extract<DigitalHistoryEntry, { t: 'play' }> = { t: 'play', seat, sets };
  if (!state.hasCompletedInitialMeld[seat] && next.hasCompletedInitialMeld[seat]) {
    entry.openingPoints = sets.reduce((sum, tiles) => {
      const result = validateMeld(tiles.map((id) => next.tiles[id]));
      return sum + (result.ok ? result.score : 0);
    }, 0);
  }
  base.push(entry);
  return base;
}

/** A history is reviewable only when it starts with the deal. */
export function hasCompleteDigitalHistory(state: DigitalGameState): boolean {
  return !!state.history && state.history[0]?.t === 'deal';
}

export interface DigitalPenaltyTotals {
  timeouts: number;
  penaltyTiles: number;
}

/** Per-seat timeout audit totals for the round summary (hidden at zero). */
export function digitalPenaltySummary(
  entries: readonly DigitalHistoryEntry[],
  playerCount: number,
): DigitalPenaltyTotals[] {
  const totals: DigitalPenaltyTotals[] = Array.from({ length: playerCount }, () => ({
    timeouts: 0,
    penaltyTiles: 0,
  }));
  for (const entry of entries) {
    if (entry.t === 'draw' && entry.why !== 'chosen') {
      const seatTotals = totals[entry.seat];
      if (seatTotals) {
        seatTotals.timeouts++;
        seatTotals.penaltyTiles += entry.count;
      }
    }
  }
  return totals;
}

export interface DigitalTimeoutEvent {
  index: number;
  seat: Seat;
  why: 'timeout' | 'timeout_draft';
  count: number;
}

/** The most recent timeout entry, for the event line and the notice. */
export function latestDigitalTimeout(
  entries: readonly DigitalHistoryEntry[],
): DigitalTimeoutEvent | null {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry.t === 'draw' && entry.why !== 'chosen')
      return { index, seat: entry.seat, why: entry.why, count: entry.count };
  }
  return null;
}

/** All timeout entries with their positions, for review scrubber markers. */
export function digitalTimeoutMarkers(
  entries: readonly DigitalHistoryEntry[],
): DigitalTimeoutEvent[] {
  const markers: DigitalTimeoutEvent[] = [];
  entries.forEach((entry, index) => {
    if (entry.t === 'draw' && entry.why !== 'chosen')
      markers.push({ index, seat: entry.seat, why: entry.why, count: entry.count });
  });
  return markers;
}
