import type { BaseState, PlayerCount, Seat } from '../../core/src/game.ts';

export type DigitalColor = 'red' | 'blue' | 'orange' | 'black';
export type MeldType = 'group' | 'run';

export interface DigitalTile {
  id: string;
  value: number | null;
  color: DigitalColor | null;
  copyIndex: 0 | 1 | null;
  isJoker: boolean;
}

export interface DigitalMeld {
  id: string;
  tiles: string[];
  type: MeldType;
}

export interface DigitalGameState extends BaseState {
  gameId: 'digitalGame';
  playerCount: PlayerCount;
  /** Complete catalog on authoritative/local states; projected online states only include visible tiles. */
  tiles: Record<string, DigitalTile>;
  /** One rack per seat. Online projections replace non-viewer IDs with opaque placeholders. */
  racks: string[][];
  rackCounts: number[];
  /** Authoritative/local draw order. Online projections contain count-only placeholders. */
  drawPool: string[];
  table: DigitalMeld[];
  hasCompletedInitialMeld: boolean[];
  scores: number[];
  /** Authoritative shuffle seed. Online projections deliberately replace it with 0. */
  seed: number;
  /** Seat selected by the Classic pre-deal highest-tile draw. */
  startingSeat: Seat;
  /** Present only in a projected online state so the UI knows which private rack is visible. */
  viewerSeat?: Seat;
  /** `timeout` means the 60-second Classic turn expired and any uncommitted UI manipulation was rolled back. */
  lastAction: 'commit' | 'draw' | 'pass' | 'timeout' | null;
  /**
   * True while the active player's transactional UI draft is known to differ from
   * the last authoritative table. Optional so persisted pre-migration snapshots
   * safely behave as clean turns.
   */
  manipulationInProgress?: boolean;
  /** Transitional empty-pool pass counter; blocked adjudication still requires the Classic solver. */
  emptyPoolPasses: number;
  /**
   * Classic move history, appended by the Classic engine inside the same
   * apply that changes the state. Optional: rounds started before this
   * field shipped (and states built by the legacy engine) carry no history
   * and have no review.
   */
  history?: DigitalHistoryEntry[];
}

export interface CommitMeldIntent {
  id?: string;
  tiles: string[];
}

/**
 * One entry of the Classic move history (Claude flow spec §3). The history
 * is the penalty audit trail as well: a timeout draw entry records who was
 * penalised, when (its position), why, and the actual tile count.
 * `play.sets` holds only new or changed melds (tile ids, in table order);
 * replay drops every old meld sharing a tile with a new one, then adds the
 * new ones — lossless because table tiles never leave the table and every
 * tile id is unique.
 */
export type DigitalHistoryEntry =
  | { t: 'deal'; racks: string[][]; startingSeat: Seat }
  | { t: 'play'; seat: Seat; sets: string[][]; openingPoints?: number }
  | {
      t: 'draw';
      seat: Seat;
      why: 'chosen' | 'timeout' | 'timeout_draft';
      count: number;
      /** The drawn tile ids; present only for the seat they belong to. */
      tiles?: string[];
    }
  | { t: 'pass'; seat: Seat };

/** Legacy engine move shape. The Classic adapter adds an explicit `pass` command. */
export type DigitalGameMove =
  | { type: 'draw' }
  | {
      type: 'commit';
      table: CommitMeldIntent[];
    };

export const DIGITAL_COLORS: readonly DigitalColor[] = ['red', 'blue', 'orange', 'black'];
export const INITIAL_MELD_POINTS = 30;
export const JOKER_PENALTY = 30;
export const TILES_PER_PLAYER = 14;
export const TOTAL_TILES = 106;

function randomSeed(): number {
  const bytes = new Uint32Array(1);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return bytes[0] || 1;
  }
  return (Date.now() ^ 0x9e3779b9) >>> 0 || 1;
}

export function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createTileSet(): DigitalTile[] {
  const tiles: DigitalTile[] = [];
  let serial = 0;
  for (const color of DIGITAL_COLORS)
    for (let value = 1; value <= 13; value++)
      for (const copyIndex of [0, 1] as const)
        tiles.push({
          id: `t${String(serial++).padStart(3, '0')}`,
          value,
          color,
          copyIndex,
          isJoker: false,
        });
  tiles.push({ id: `t${String(serial++).padStart(3, '0')}`, value: null, color: null, copyIndex: null, isJoker: true });
  tiles.push({ id: `t${String(serial++).padStart(3, '0')}`, value: null, color: null, copyIndex: null, isJoker: true });
  return tiles;
}

export function shuffleTileIds(ids: string[], seed: number): string[] {
  const out = [...ids];
  const random = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Classic setup: every seat draws a temporary numbered tile and the highest value starts.
 * Jokers are redrawn. If the highest value ties, only tied seats redraw until one remains.
 * Temporary setup tiles are not consumed from the actual deal; the complete set is shuffled again.
 */
export function chooseClassicStartingSeat(
  list: DigitalTile[],
  playerCount: PlayerCount,
  seed: number,
): Seat {
  const byId = new Map(list.map((tile) => [tile.id, tile]));
  const setupSeed = ((seed ^ 0x9e3779b9) >>> 0) || 1;
  const setupPool = shuffleTileIds(list.map((tile) => tile.id), setupSeed);
  let cursor = 0;
  let contenders = Array.from({ length: playerCount }, (_, index) => index as Seat);

  const drawNumber = (): number | null => {
    while (cursor < setupPool.length) {
      const tile = byId.get(setupPool[cursor++]);
      if (tile && !tile.isJoker && tile.value !== null) return tile.value;
    }
    return null;
  };

  while (contenders.length > 1) {
    const draws: { seat: Seat; value: number }[] = [];
    for (const seat of contenders) {
      const value = drawNumber();
      if (value === null) return contenders[0];
      draws.push({ seat, value });
    }
    const highest = Math.max(...draws.map((draw) => draw.value));
    contenders = draws.filter((draw) => draw.value === highest).map((draw) => draw.seat);
  }
  return contenders[0] ?? 0;
}

export function createDigitalGame(seed = randomSeed(), playerCount: PlayerCount = 2): DigitalGameState {
  const list = createTileSet();
  const tiles = Object.fromEntries(list.map((tile) => [tile.id, tile]));
  const startingSeat = chooseClassicStartingSeat(list, playerCount, seed);
  // The setup draw is returned before the real deal, so all 106 tiles are shuffled again here.
  const pool = shuffleTileIds(list.map((tile) => tile.id), seed);
  const racks = Array.from({ length: playerCount }, () => pool.splice(0, TILES_PER_PLAYER));
  return {
    gameId: 'digitalGame',
    playerCount,
    tiles,
    racks,
    rackCounts: racks.map((rack) => rack.length),
    drawPool: pool,
    table: [],
    hasCompletedInitialMeld: Array.from({ length: playerCount }, () => false),
    scores: Array.from({ length: playerCount }, () => 0),
    seed,
    startingSeat,
    lastAction: null,
    manipulationInProgress: false,
    emptyPoolPasses: 0,
    turn: startingSeat,
    ply: 0,
    winner: null,
    drawReason: null,
  };
}

export function createDigitalGameForPlayers(playerCount: PlayerCount = 2): DigitalGameState {
  return createDigitalGame(randomSeed(), playerCount);
}

export const nextPlayer = (player: Seat, playerCount: number = 2): Seat =>
  (((player + 1) % playerCount) as Seat);