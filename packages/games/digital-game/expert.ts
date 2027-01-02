import { chooseMove, type AIOptions } from '../../core/src/ai.ts';
import { asPlugin, type Difficulty, type Seat } from '../../core/src/game.ts';
import {
  classicDigitalGameEngine,
  classicDigitalLegalMoves,
  validateClassicDigital,
  type ClassicDigitalGameMove,
} from './classic-engine.ts';
import { applyDigital } from './rules.ts';
import { evaluateExpertTransition } from './expertEvaluation.ts';
import {
  createSearchBudget,
  searchCover,
  type CoverSolution,
  type SearchBudget,
} from './tableSearch.ts';
import { catalogRackMelds } from './meldCatalog.ts';
import type { CommitMeldIntent, DigitalGameState } from './state.ts';

/**
 * Dedicated Hard expert for the Digital Game (Rummikub Classic).
 *
 * A bounded combinatorial meld solver, not a deeper alpha-beta: candidate
 * generation is tiered (rack-only -> single-meld release -> two-meld
 * release -> bounded global reconstruction), every candidate is validated
 * through the authoritative Classic commit path (including joker-intent
 * rules) before it can be returned, and the search result is three-valued —
 * a timeout is UNKNOWN, never a claim that no move exists.
 *
 * The expert decides exclusively from an information-safe input (own rack,
 * public table, public counts). Hidden opponent tiles and the draw order
 * never reach the search.
 */
export interface DigitalExpertOptions extends AIOptions {
  maxNodes?: number;
  /** Target working time; later tiers start only inside it. Default 600ms. */
  targetMs?: number;
  /** Cooperative cutoff for the whole decision. Default 1000ms. */
  cutoffMs?: number;
  /** Host watchdog (the worker ladder enforces it). Default 1400ms. */
  watchdogMs?: number;
}

export type DigitalExpertTier = 'A' | 'B' | 'C' | 'D' | 'E' | 'fallback' | 'draw';

export interface DigitalExpertResult {
  move: ClassicDigitalGameMove;
  status: 'FOUND' | 'PROVEN_NONE' | 'UNKNOWN';
  tier: DigitalExpertTier;
  nodes: number;
  elapsedMs: number;
  /** True when the returned draw/pass follows an incomplete search. */
  searchIncomplete: boolean;
  tilesShed: number;
}

export interface DigitalExpertInput {
  /** Sanitised state: only the player's rack and the public table carry tiles. */
  state: DigitalGameState;
  player: Seat;
  opponentCounts: number[];
}

/** Build the information-safe expert input from an authoritative state. */
export function buildDigitalExpertInput(state: DigitalGameState): DigitalExpertInput {
  const player = state.turn;
  const rack = [...(state.racks[player] ?? [])];
  const visible = new Set<string>([...rack, ...state.table.flatMap((meld) => meld.tiles)]);
  const tiles = Object.fromEntries(
    Object.entries(state.tiles).filter(([id]) => visible.has(id)),
  );
  const sanitized: DigitalGameState = {
    ...state,
    tiles,
    racks: state.racks.map((items, index) => (index === player ? rack : [])),
    rackCounts: state.racks.map((items) => items.length),
    drawPool: state.drawPool.map((_, index) => `pool-${index}`),
    table: state.table.map((meld) => ({ ...meld, tiles: [...meld.tiles] })),
    seed: 0,
  };
  return {
    state: sanitized,
    player,
    opponentCounts: state.rackCounts.filter((_, index) => index !== player),
  };
}

interface Candidate {
  move: Extract<ClassicDigitalGameMove, { type: 'commit' }>;
  score: number;
  tilesShed: number;
  jokersPlayed: number;
  tier: DigitalExpertTier;
}

const meldSignature = (tiles: string[]) => [...tiles].sort().join('|');

export class DigitalExpert {
  private readonly budget: SearchBudget;
  private readonly startedAt: number;
  private readonly targetDeadline: number;
  private best: Candidate | null = null;

  /** Fresh read of the incumbent (defeats control-flow narrowing in decide()). */
  private readBest(): Candidate | null {
    return this.best;
  }
  private anyCompletedSearch = false;
  private anyInfeasibleProof = false;

  constructor(
    private readonly real: DigitalGameState,
    private readonly input: DigitalExpertInput,
    options: DigitalExpertOptions = {},
  ) {
    const now = options.now ?? Date.now;
    this.startedAt = now();
    const targetMs = options.targetMs ?? 600;
    const cutoffMs = options.cutoffMs ?? 1000;
    this.targetDeadline = this.startedAt + targetMs;
    this.budget = createSearchBudget({
      maxNodes: options.maxNodes ?? 40_000,
      budgetMs: options.budgetMs ?? cutoffMs,
      now,
    });
  }

  private get state(): DigitalGameState {
    return this.input.state;
  }

  private get player(): Seat {
    return this.input.player;
  }

  private get rack(): string[] {
    return this.state.racks[this.player] ?? [];
  }

  private withinTarget(): boolean {
    return this.budget.now() < this.targetDeadline && !this.budget.exhausted;
  }

  /**
   * Validate a proposed full table through the authoritative Classic path
   * and, when legal, score the transition. Returns null for illegal tables.
   */
  private consider(fullTable: CommitMeldIntent[], tier: DigitalExpertTier): Candidate | null {
    const move: Candidate['move'] = { type: 'commit', table: fullTable };
    if (!validateClassicDigital(this.real, move).ok) return null;
    let score: number;
    let tilesShed: number;
    let jokersPlayed: number;
    try {
      const nextSafe = applyDigital(this.state, move);
      score = evaluateExpertTransition(this.state, nextSafe, this.player, this.input.opponentCounts);
      const rackSet = new Set(this.rack);
      const played = fullTable
        .flatMap((meld) => meld.tiles)
        .filter((id) => rackSet.has(id) && !this.state.table.some((meld) => meld.tiles.includes(id)));
      tilesShed = played.length;
      jokersPlayed = played.filter((id) => this.state.tiles[id]?.isJoker).length;
    } catch {
      return null;
    }
    const candidate: Candidate = { move, score, tilesShed, jokersPlayed, tier };
    if (
      !this.best ||
      candidate.score > this.best.score + 1 ||
      (Math.abs(candidate.score - this.best.score) <= 1 &&
        candidate.jokersPlayed < this.best.jokersPlayed)
    ) {
      this.best = candidate;
    }
    return candidate;
  }

  /** Turn a cover solution over released melds into a full-table candidate. */
  private considerCover(
    solution: CoverSolution,
    lockedMelds: { id: string; tiles: string[] }[],
    tier: DigitalExpertTier,
  ): void {
    if (solution.optionalUsed < 1) return;
    let counter = 0;
    const fullTable: CommitMeldIntent[] = [
      ...lockedMelds.map((meld) => ({ id: meld.id, tiles: [...meld.tiles] })),
      ...solution.melds.map((tiles) => ({
        id: `expert-${this.state.ply}-${counter++}`,
        tiles: [...tiles],
      })),
    ];
    this.consider(fullTable, tier);
  }

  private runCover(
    mandatoryIds: string[],
    optionalIds: string[],
    requireAllOptional = false,
  ): ReturnType<typeof searchCover> {
    const outcome = searchCover({
      state: this.state,
      mandatoryIds,
      optionalIds,
      requireAllOptional,
      budget: this.budget,
    });
    if (outcome.completed) {
      this.anyCompletedSearch = true;
      if (!outcome.best) this.anyInfeasibleProof = true;
    }
    return outcome;
  }

  /** Tier A: rack-only melds for an already-opened player. */
  private tierRackOnly(): void {
    // Tier A runs under a 40% node sub-cap: measured on mid-size tables, an
    // unbounded rack-only cover can consume the whole 40k budget proving
    // optimality, starving the manipulation tiers that follow it.
    const fullCap = this.budget.maxNodes;
    this.budget.maxNodes = Math.min(
      fullCap,
      this.budget.nodes + Math.floor(fullCap * 0.4),
    );
    const outcome = this.runCover([], this.rack);
    this.budget.maxNodes = fullCap;
    if (this.budget.exhausted && this.budget.nodes < fullCap && this.budget.now() <= this.budget.deadline)
      this.budget.exhausted = false;
    if (outcome.best) this.considerCover(outcome.best, this.state.table, 'A');
  }

  /**
   * Opening search for an unopened player: a complete subset search over
   * the rack's legal melds. The shipped Classic engine requires a SINGLE
   * new meld worth at least 30 (combined melds do not sum — see
   * `initialOpeningMeldScore` in rules.ts and the combinedThirtyThree
   * regression test); further melds in the same turn may be smaller and
   * ride along. The qualifying meld is placed first in the commit table,
   * which is the position the engine scores. Combinations are ranked by
   * the strategic evaluation, with joker conservation as the tie-break.
   */
  private searchOpening(): void {
    const melds = catalogRackMelds(this.state, this.rack);
    const rackIndex = new Map(this.rack.map((id, index) => [id, index]));
    const combos: { melds: { tiles: string[]; score: number }[]; score: number; tiles: number }[] = [];
    const chosen: { tiles: string[]; score: number }[] = [];
    let chosenScore = 0;
    let chosenQualifies = false;
    let completed = true;
    const dfs = (start: number, usedMask: number) => {
      if (this.budget.exhausted) {
        completed = false;
        return;
      }
      this.budget.nodes++;
      if (chosenQualifies) {
        combos.push({
          melds: chosen.map((meld) => ({ tiles: [...meld.tiles], score: meld.score })),
          score: chosenScore,
          tiles: chosen.reduce((sum, meld) => sum + meld.tiles.length, 0),
        });
      }
      for (let index = start; index < melds.length; index++) {
        const meld = melds[index];
        const mask = meld.tiles.reduce(
          (bits, id) => bits | (1 << (rackIndex.get(id) ?? 0)),
          0,
        );
        if (mask & usedMask) continue;
        const qualifies = meld.score >= 30;
        chosen.push(meld);
        chosenScore += meld.score;
        const wasQualifying = chosenQualifies;
        chosenQualifies = chosenQualifies || qualifies;
        dfs(index + 1, usedMask | mask);
        chosenQualifies = wasQualifying;
        chosenScore -= meld.score;
        chosen.pop();
        if (this.budget.exhausted) {
          completed = false;
          return;
        }
      }
    };
    dfs(0, 0);
    if (completed) {
      this.anyCompletedSearch = true;
      if (!combos.length) this.anyInfeasibleProof = true;
    }
    combos
      .sort((a, b) => b.tiles - a.tiles || b.score - a.score)
      .slice(0, 8)
      .forEach((combo) => {
        // The engine scores the FIRST new meld: put a qualifying meld first.
        const qualifyingIndex = combo.melds.findIndex((meld) => meld.score >= 30);
        const ordered =
          qualifyingIndex > 0
            ? [
                combo.melds[qualifyingIndex],
                ...combo.melds.filter((_, index) => index !== qualifyingIndex),
              ]
            : combo.melds;
        let counter = 0;
        this.consider(
          [
            ...this.state.table.map((meld) => ({ id: meld.id, tiles: [...meld.tiles] })),
            ...ordered.map((meld) => ({
              id: `expert-${this.state.ply}-${counter++}`,
              tiles: [...meld.tiles],
            })),
          ],
          'A',
        );
      });
  }

  /** Tiers B–D: release one meld, then pairs of relevant melds. */
  private tierLocalReleases(): void {
    const table = this.state.table;
    if (!table.length) return;
    const rackValues = new Set(
      this.rack.map((id) => this.state.tiles[id]).filter(Boolean).map((tile) => tile.value),
    );
    const rackColors = new Set(
      this.rack.map((id) => this.state.tiles[id]).filter(Boolean).map((tile) => tile.color),
    );
    const relevance = (meld: { tiles: string[] }): number =>
      meld.tiles.reduce((sum, id) => {
        const tile = this.state.tiles[id];
        if (!tile) return sum;
        if (tile.isJoker) return sum + 3;
        return sum + (rackValues.has(tile.value) ? 2 : 0) + (rackColors.has(tile.color) ? 1 : 0);
      }, 0);
    const ordered = [...table].sort((a, b) => relevance(b) - relevance(a));
    const singles = ordered.slice(0, 8);
    for (const meld of singles) {
      if (!this.withinTarget() && this.best) break;
      const locked = table.filter((item) => item.id !== meld.id);
      const outcome = this.runCover(meld.tiles, this.rack);
      if (outcome.best) this.considerCover(outcome.best, locked, 'B');
    }
    // Pairs: top relevant melds plus any meld holding a joker.
    const pairPool = [...new Set([...ordered.slice(0, 5), ...table.filter((meld) => meld.tiles.some((id) => this.state.tiles[id]?.isJoker))])];
    for (let i = 0; i < pairPool.length; i++) {
      for (let j = i + 1; j < pairPool.length; j++) {
        if (!this.withinTarget()) return;
        const released = [pairPool[i], pairPool[j]];
        const releasedIds = new Set(released.map((meld) => meld.id));
        const locked = table.filter((meld) => !releasedIds.has(meld.id));
        const outcome = this.runCover(released.flatMap((meld) => meld.tiles), this.rack);
        if (outcome.best) this.considerCover(outcome.best, locked, 'D');
      }
    }
  }

  /** Tier E: bounded global reconstruction — smaller tables only (owner ruling). */
  private tierGlobal(): void {
    const tableTiles = this.state.table.flatMap((meld) => meld.tiles);
    // Perplexity evidence cap: no published JS benchmark supports full-table
    // optimisation at large sizes; global reconstruction stays bounded.
    if (tableTiles.length + this.rack.length > 34) return;
    const outcome = this.runCover(tableTiles, this.rack);
    if (outcome.best) this.considerCover(outcome.best, [], 'E');
  }

  /** Final feasibility pass over the whole pool when no tier found a play. */
  private feasibility(): 'FOUND' | 'PROVEN_NONE' | 'UNKNOWN' {
    const tableTiles = this.state.table.flatMap((meld) => meld.tiles);
    const outcome = this.runCover(tableTiles, this.rack);
    if (outcome.best && outcome.best.optionalUsed >= 1) {
      this.considerCover(outcome.best, [], 'E');
      return 'FOUND';
    }
    if (outcome.completed) return 'PROVEN_NONE';
    if (this.anyInfeasibleProof && !this.best) return 'PROVEN_NONE';
    return 'UNKNOWN';
  }

  decide(): DigitalExpertResult {
    const opened = this.state.hasCompletedInitialMeld[this.player];
    if (!opened) {
      this.searchOpening();
    } else {
      this.tierRackOnly();
      if (this.withinTarget() || !this.best) this.tierLocalReleases();
      if (this.withinTarget()) this.tierGlobal();
    }
    const elapsedMs = this.budget.now() - this.startedAt;
    if (this.best) {
      return {
        move: this.best.move,
        status: 'FOUND',
        tier: this.best.tier,
        nodes: this.budget.nodes,
        elapsedMs,
        searchIncomplete: false,
        tilesShed: this.best.tilesShed,
      };
    }
    const status = opened ? this.feasibility() : this.anyInfeasibleProof || this.anyCompletedSearch ? 'PROVEN_NONE' : 'UNKNOWN';
    const feasibilityBest = this.readBest();
    if (feasibilityBest) {
      // The feasibility pass itself produced a candidate.
      return {
        move: feasibilityBest.move,
        status: 'FOUND',
        tier: feasibilityBest.tier,
        nodes: this.budget.nodes,
        elapsedMs: this.budget.now() - this.startedAt,
        searchIncomplete: false,
        tilesShed: feasibilityBest.tilesShed,
      };
    }
    const fallback = digitalFallbackMove(this.real);
    return {
      move: fallback ?? (this.real.drawPool.length ? { type: 'draw' } : { type: 'pass' }),
      status,
      tier: 'draw',
      nodes: this.budget.nodes,
      elapsedMs: this.budget.now() - this.startedAt,
      searchIncomplete: status === 'UNKNOWN',
      tilesShed: 0,
    };
  }
}

export function chooseDigitalExpertMoveDetailed(
  state: DigitalGameState,
  options: DigitalExpertOptions = {},
): DigitalExpertResult | null {
  if (state.winner !== null || state.drawReason) return null;
  const input = buildDigitalExpertInput(state);
  return new DigitalExpert(state, input, options).decide();
}

/**
 * Worker entry point, mirroring the Connect Four chooser shape: Hard runs
 * the dedicated expert; Easy/Medium keep the platform's generic search over
 * the Classic engine exactly as before.
 */
export function chooseDigitalExpertMove(
  state: DigitalGameState,
  difficulty: Difficulty,
  options: DigitalExpertOptions = {},
): ClassicDigitalGameMove | null {
  if (state.winner !== null || state.drawReason) return null;
  if (difficulty !== 'hard') {
    return chooseMove(asPlugin(classicDigitalGameEngine), state, difficulty, options) as
      | ClassicDigitalGameMove
      | null;
  }
  return chooseDigitalExpertMoveDetailed(state, options)?.move ?? null;
}

/**
 * Deterministic fast-path fallback (recovery-ladder last rung): the first
 * validated commit from the Classic legal-move list, else draw/pass.
 */
export function digitalFallbackMove(state: DigitalGameState): ClassicDigitalGameMove | null {
  if (state.winner !== null || state.drawReason) return null;
  const legal = classicDigitalLegalMoves(state);
  const commit = legal.find((move) => move.type === 'commit');
  if (commit && validateClassicDigital(state, commit).ok) return commit;
  const drawOrPass = legal.find((move) => move.type === 'draw' || move.type === 'pass');
  return drawOrPass ?? null;
}
