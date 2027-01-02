import { validateMeld } from './rules.ts';
import {
  DIGITAL_COLORS,
  type DigitalGameState,
  type MeldType,
} from './state.ts';

/**
 * Legal-meld catalog for the dedicated Digital expert.
 *
 * Every candidate is produced from an explicit tile pool and verified with
 * the authoritative `validateMeld`, so the catalog can never invent a meld
 * the rules engine would reject. Physical tile identity is preserved: two
 * identical red sevens are distinct resources and appear as distinct ids.
 */
export interface CatalogMeld {
  /** Physical tile ids, in meld order (run order is positional). */
  tiles: string[];
  score: number;
  type: MeldType;
}

const meldKey = (tiles: string[]) => [...tiles].sort().join('|');

function combinations<T>(items: T[], count: number): T[][] {
  const out: T[][] = [];
  if (count < 0 || count > items.length) return out;
  const pick = (start: number, chosen: T[]) => {
    if (chosen.length === count) {
      out.push([...chosen]);
      return;
    }
    for (let index = start; index <= items.length - (count - chosen.length); index++) {
      chosen.push(items[index]);
      pick(index + 1, chosen);
      chosen.pop();
    }
  };
  pick(0, []);
  return out;
}

/** Hard cap on candidates per required tile; keeps pathological pools bounded. */
const MAX_CANDIDATES_PER_TILE = 512;

/**
 * All legal melds inside `poolIds` that contain `requiredId`.
 * Mirrors the enumeration strategy of the Classic blocked-round oracle in
 * rules.ts, but returns witnesses (tile arrangements) instead of a boolean.
 */
export function catalogMeldsContaining(
  state: DigitalGameState,
  poolIds: readonly string[],
  requiredId: string,
): CatalogMeld[] {
  const required = state.tiles[requiredId];
  if (!required || !poolIds.includes(requiredId)) return [];
  const pool = new Set(poolIds);
  const jokerIds = poolIds.filter((id) => state.tiles[id]?.isJoker);
  const found = new Map<string, CatalogMeld>();
  const push = (ids: string[]) => {
    if (found.size >= MAX_CANDIDATES_PER_TILE) return;
    if (new Set(ids).size !== ids.length) return;
    const result = validateMeld(ids.map((id) => state.tiles[id]));
    if (!result.ok) return;
    const key = meldKey(ids);
    if (!found.has(key)) found.set(key, { tiles: [...ids], score: result.score, type: result.type });
  };

  // Groups containing the required tile.
  if (required.isJoker) {
    for (let value = 1; value <= 13; value++) {
      const eligible = poolIds.filter((id) => {
        if (id === requiredId) return false;
        const tile = state.tiles[id];
        return tile?.isJoker || tile?.value === value;
      });
      for (const size of [3, 4])
        for (const rest of combinations(eligible, size - 1)) push([requiredId, ...rest]);
    }
  } else {
    const eligible = poolIds.filter((id) => {
      if (id === requiredId) return false;
      const tile = state.tiles[id];
      return tile?.isJoker || tile?.value === required.value;
    });
    for (const size of [3, 4])
      for (const rest of combinations(eligible, size - 1)) push([requiredId, ...rest]);
  }

  // Runs containing the required tile.
  const runChoices = (
    color: (typeof DIGITAL_COLORS)[number],
    start: number,
    end: number,
    fixedJokerPosition: number | null,
  ) => {
    const values = Array.from({ length: end - start + 1 }, (_, index) => start + index);
    const chosen: string[] = [];
    const used = new Set<string>();
    const recurse = (index: number) => {
      if (found.size >= MAX_CANDIDATES_PER_TILE) return;
      if (index === values.length) {
        if (chosen.includes(requiredId)) push(chosen);
        return;
      }
      const value = values[index];
      if (!required.isJoker && value === required.value) {
        chosen.push(requiredId);
        used.add(requiredId);
        recurse(index + 1);
        used.delete(requiredId);
        chosen.pop();
        return;
      }
      if (required.isJoker && index === fixedJokerPosition) {
        chosen.push(requiredId);
        used.add(requiredId);
        recurse(index + 1);
        used.delete(requiredId);
        chosen.pop();
        return;
      }
      const numbered = poolIds.filter((id) => {
        if (used.has(id) || id === requiredId || !pool.has(id)) return false;
        const tile = state.tiles[id];
        return !tile?.isJoker && tile?.color === color && tile?.value === value;
      });
      const jokers = jokerIds.filter((id) => id !== requiredId && !used.has(id));
      for (const id of [...numbered, ...jokers]) {
        chosen.push(id);
        used.add(id);
        recurse(index + 1);
        used.delete(id);
        chosen.pop();
      }
    };
    recurse(0);
  };
  if (required.isJoker) {
    for (const color of DIGITAL_COLORS)
      for (let start = 1; start <= 11; start++)
        for (let end = start + 2; end <= 13; end++)
          for (let jokerPosition = 0; jokerPosition <= end - start; jokerPosition++)
            runChoices(color, start, end, jokerPosition);
  } else if (required.color && required.value !== null) {
    for (let start = 1; start <= required.value; start++)
      for (let end = Math.max(start + 2, required.value); end <= 13; end++)
        if (start <= required.value && required.value <= end)
          runChoices(required.color, start, end, null);
  }
  return [...found.values()];
}

/** All legal melds that can be formed from a rack alone (deduplicated). */
export function catalogRackMelds(state: DigitalGameState, rackIds: readonly string[]): CatalogMeld[] {
  const found = new Map<string, CatalogMeld>();
  for (const id of rackIds)
    for (const meld of catalogMeldsContaining(state, rackIds, id))
      found.set(meldKey(meld.tiles), meld);
  return [...found.values()];
}
