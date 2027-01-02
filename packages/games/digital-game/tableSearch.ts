import { catalogMeldsContaining, type CatalogMeld } from './meldCatalog.ts';
import type { DigitalGameState } from './state.ts';

/**
 * Bounded exact-cover reconstruction search for the Digital expert.
 *
 * The search selects legal melds from a tile pool so that every mandatory
 * tile (released table tiles) is covered exactly once and every optional
 * tile (rack tiles) at most once, maximising the number of optional tiles
 * shed (then total meld score). Results are three-valued: a search that ran
 * out of budget reports UNKNOWN with its best incumbent — never a proof
 * that no play exists.
 */
export interface SearchBudget {
  nodes: number;
  maxNodes: number;
  /** Millisecond deadline timestamp; `Number.POSITIVE_INFINITY` disables the clock. */
  deadline: number;
  now: () => number;
  exhausted: boolean;
}

export function createSearchBudget(options: {
  maxNodes?: number;
  budgetMs?: number;
  now?: () => number;
}): SearchBudget {
  const now = options.now ?? Date.now;
  return {
    nodes: 0,
    maxNodes: options.maxNodes ?? 40_000,
    deadline:
      options.budgetMs === undefined || !Number.isFinite(options.budgetMs)
        ? Number.POSITIVE_INFINITY
        : now() + options.budgetMs,
    now,
    exhausted: false,
  };
}

function budgetExhausted(budget: SearchBudget): boolean {
  if (budget.exhausted) return true;
  if (budget.nodes >= budget.maxNodes) {
    budget.exhausted = true;
    return true;
  }
  // Clock checks are amortised to every 64 nodes (Astra budget table).
  if (budget.nodes % 64 === 0 && budget.now() > budget.deadline) {
    budget.exhausted = true;
    return true;
  }
  return false;
}

export interface CoverRequest {
  state: DigitalGameState;
  /** Tiles that must be covered exactly once (released table tiles). */
  mandatoryIds: readonly string[];
  /** Tiles that may be covered at most once (rack tiles). */
  optionalIds: readonly string[];
  /** Rack-out search: every optional tile must be covered too. */
  requireAllOptional?: boolean;
  budget: SearchBudget;
}

export interface CoverSolution {
  melds: string[][];
  optionalUsed: number;
  score: number;
}

export interface CoverOutcome {
  status: 'FOUND' | 'PROVEN_NONE' | 'UNKNOWN';
  best: CoverSolution | null;
  /** True when the search space was exhausted (status is a proof). */
  completed: boolean;
  nodes: number;
}

const MAX_MEMO_ENTRIES = 20_000;

export function searchCover(request: CoverRequest): CoverOutcome {
  const { state, budget } = request;
  const mandatory = new Set(request.mandatoryIds);
  const optional = new Set(request.optionalIds);
  const poolIds = [...request.mandatoryIds, ...request.optionalIds];
  const pool = new Set(poolIds);

  // Candidate melds per tile, restricted to the pool.
  const meldsByTile = new Map<string, CatalogMeld[]>();
  for (const id of poolIds) {
    meldsByTile.set(
      id,
      catalogMeldsContaining(state, poolIds, id).filter((meld) =>
        meld.tiles.every((tile) => pool.has(tile)),
      ),
    );
  }

  const used = new Set<string>();
  const uncoveredMandatory = new Set(mandatory);
  const selected: CatalogMeld[] = [];
  const deadMemo = new Set<string>();
  let selectedScore = 0;
  let optionalUsed = 0;
  let best: CoverSolution | null = null;

  const compatible = (tile: string): CatalogMeld[] =>
    (meldsByTile.get(tile) ?? []).filter((meld) => meld.tiles.every((id) => !used.has(id)));

  const recordIncumbent = () => {
    // A cover that sheds no rack tile is not a play; never record it.
    if (optionalUsed < 1) return;
    if (
      !best ||
      optionalUsed > best.optionalUsed ||
      (optionalUsed === best.optionalUsed && selectedScore > best.score)
    ) {
      best = {
        melds: selected.map((meld) => [...meld.tiles]),
        optionalUsed,
        score: selectedScore,
      };
    }
  };

  const select = (meld: CatalogMeld) => {
    selected.push(meld);
    selectedScore += meld.score;
    for (const id of meld.tiles) {
      used.add(id);
      if (mandatory.has(id)) uncoveredMandatory.delete(id);
      if (optional.has(id)) optionalUsed++;
    }
  };
  const unselect = (meld: CatalogMeld) => {
    selected.pop();
    selectedScore -= meld.score;
    for (const id of meld.tiles) {
      used.delete(id);
      if (mandatory.has(id)) uncoveredMandatory.add(id);
      if (optional.has(id)) optionalUsed--;
    }
  };

  /** Extension phase: all mandatory tiles covered; try to shed more rack tiles. */
  const extend = (blocked: Set<string>) => {
    if (budgetExhausted(budget)) return;
    budget.nodes++;
    recordIncumbent();
    // Bound: even covering every remaining optional tile cannot beat the incumbent.
    let remainingOptional = 0;
    for (const id of optional) if (!used.has(id) && !blocked.has(id)) remainingOptional++;
    if (best && optionalUsed + remainingOptional < best.optionalUsed) return;
    if (!remainingOptional) return;
    // Pick the uncovered optional tile with the fewest compatible melds.
    let chosen: string | null = null;
    let chosenMelds: CatalogMeld[] = [];
    for (const id of optional) {
      if (used.has(id) || blocked.has(id)) continue;
      const list = compatible(id);
      if (chosen === null || list.length < chosenMelds.length) {
        chosen = id;
        chosenMelds = list;
      }
    }
    if (chosen === null) return;
    const ordered = [...chosenMelds].sort(
      (a, b) =>
        b.tiles.filter((id) => optional.has(id)).length -
          a.tiles.filter((id) => optional.has(id)).length || b.score - a.score,
    );
    for (const meld of ordered) {
      select(meld);
      extend(blocked);
      unselect(meld);
      if (budget.exhausted) return;
    }
    // Branch: leave this tile in the rack.
    blocked.add(chosen);
    extend(blocked);
    blocked.delete(chosen);
  };

  const cover = (): boolean => {
    // Returns true when the subtree proved a completion exists below.
    if (budgetExhausted(budget)) return false;
    budget.nodes++;
    if (!uncoveredMandatory.size) {
      if (request.requireAllOptional) {
        const remaining = [...optional].filter((id) => !used.has(id));
        if (remaining.length) {
          // Optional tiles become mandatory: branch on the most constrained.
          let chosen: string | null = null;
          let chosenMelds: CatalogMeld[] = [];
          for (const id of remaining) {
            const list = compatible(id);
            if (!list.length) return false;
            if (chosen === null || list.length < chosenMelds.length) {
              chosen = id;
              chosenMelds = list;
            }
          }
          if (chosen === null) return false;
          for (const meld of chosenMelds) {
            select(meld);
            const done = cover();
            unselect(meld);
            if (done && budget.exhausted) return true;
            if (budget.exhausted) return false;
          }
          return false;
        }
      }
      extend(new Set());
      return true;
    }
    const memoKey = `${[...uncoveredMandatory].sort().join(',')}|${[...used]
      .filter((id) => optional.has(id))
      .sort()
      .join(',')}`;
    if (deadMemo.has(memoKey)) return false;
    // Branch on the uncovered mandatory tile with the fewest compatible melds.
    let chosen: string | null = null;
    let chosenMelds: CatalogMeld[] = [];
    for (const id of uncoveredMandatory) {
      const list = compatible(id);
      if (!list.length) {
        if (deadMemo.size < MAX_MEMO_ENTRIES) deadMemo.add(memoKey);
        return false;
      }
      if (chosen === null || list.length < chosenMelds.length) {
        chosen = id;
        chosenMelds = list;
      }
    }
    if (chosen === null) return false;
    const ordered = [...chosenMelds].sort(
      (a, b) =>
        b.tiles.filter((id) => optional.has(id)).length -
          a.tiles.filter((id) => optional.has(id)).length || b.score - a.score,
    );
    let anyCompletion = false;
    for (const meld of ordered) {
      select(meld);
      if (cover()) anyCompletion = true;
      unselect(meld);
      if (budget.exhausted) return anyCompletion;
    }
    if (!anyCompletion && deadMemo.size < MAX_MEMO_ENTRIES) deadMemo.add(memoKey);
    return anyCompletion;
  };

  cover();
  const completed = !budget.exhausted;
  return {
    status: best ? 'FOUND' : completed ? 'PROVEN_NONE' : 'UNKNOWN',
    best,
    completed,
    nodes: budget.nodes,
  };
}
