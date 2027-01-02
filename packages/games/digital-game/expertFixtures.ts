import { validateMeld } from './rules.ts';
import {
  createDigitalGame,
  DIGITAL_COLORS,
  type DigitalColor,
  type DigitalGameState,
} from './state.ts';

/**
 * Frozen certification positions for the Digital expert (Astra spec §9).
 *
 * Every positive fixture carries an independently stated objective (tiles
 * that must be shed, rack-out) rather than one true move: any legal commit
 * meeting or beating the objective passes. Negative fixtures require that
 * no commit is returned at all.
 */
export type FixtureTile = readonly [DigitalColor, number] | 'joker';
const R = (value: number): FixtureTile => ['red', value];
const B = (value: number): FixtureTile => ['blue', value];
const O = (value: number): FixtureTile => ['orange', value];
const K = (value: number): FixtureTile => ['black', value];
const J: FixtureTile = 'joker';
const run = (make: (value: number) => FixtureTile, from: number, to: number): FixtureTile[] =>
  Array.from({ length: to - from + 1 }, (_, index) => make(from + index));

export type DigitalFixtureFamily =
  | 'opening'
  | 'extension'
  | 'manipulation'
  | 'joker'
  | 'rackout'
  | 'blocked'
  | 'draw-policy';

export interface DigitalFixture {
  id: string;
  family: DigitalFixtureFamily;
  table: FixtureTile[][];
  rack: FixtureTile[];
  opponentRack: FixtureTile[];
  opened: boolean;
  poolCount: number;
  expect:
    | { kind: 'play'; minTilesShed: number; emptyRack?: boolean }
    | { kind: 'none' };
}

const play = (minTilesShed: number, emptyRack = false) =>
  ({ kind: 'play', minTilesShed, emptyRack }) as const;
const none = { kind: 'none' } as const;
const FILLER: FixtureTile[] = [R(2), B(4)];

export const DIGITAL_FIXTURES: DigitalFixture[] = [
  // ---- Opening and threshold (8) ----
  { id: 'OP-1', family: 'opening', table: [], rack: [R(10), B(10), K(10), R(2), B(5)], opponentRack: FILLER, opened: false, poolCount: 40, expect: play(3) },
  { id: 'OP-2', family: 'opening', table: [], rack: [R(9), B(9), K(9), R(1), B(2)], opponentRack: FILLER, opened: false, poolCount: 40, expect: none },
  // OP-3: the shipped engine requires ONE meld >= 30 (combined melds do not
  // sum); the 33-point run qualifies and the 15-point group rides along.
  { id: 'OP-3', family: 'opening', table: [], rack: [R(5), B(5), K(5), O(10), O(11), O(12), B(2)], opponentRack: FILLER, opened: false, poolCount: 40, expect: play(6) },
  { id: 'OP-4', family: 'opening', table: [], rack: [R(12), K(12), J, B(3), O(4)], opponentRack: FILLER, opened: false, poolCount: 40, expect: play(3) },
  { id: 'OP-5', family: 'opening', table: [], rack: [B(9), B(10), B(11), K(3), O(6)], opponentRack: FILLER, opened: false, poolCount: 40, expect: play(3) },
  { id: 'OP-6', family: 'opening', table: [], rack: [R(1), B(3), O(5), K(7), R(9), B(11), O(13), K(2)], opponentRack: FILLER, opened: false, poolCount: 40, expect: none },
  { id: 'OP-7', family: 'opening', table: [], rack: [R(10), B(10), K(10), R(4), R(5), R(6), B(4), B(5), B(6)], opponentRack: FILLER, opened: false, poolCount: 40, expect: play(9) },
  { id: 'OP-8', family: 'opening', table: [], rack: [R(7), R(7), B(7), K(7), O(10), O(11), O(12), R(1)], opponentRack: FILLER, opened: false, poolCount: 40, expect: play(6) },

  // ---- Direct extensions and simple plays (4) ----
  { id: 'EX-1', family: 'extension', table: [run(B, 3, 5)], rack: [B(6), R(13)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1) },
  { id: 'EX-2', family: 'extension', table: [[R(8), B(8), K(8)]], rack: [O(8), R(1)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1) },
  { id: 'EX-3', family: 'extension', table: [run(R, 3, 5)], rack: [B(9), O(9), K(9), R(7)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(3) },
  { id: 'EX-4', family: 'extension', table: [run(B, 5, 7)], rack: [J, B(2)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1) },

  // ---- Manipulation-required positions (12) ----
  { id: 'MA-1', family: 'manipulation', table: [run(B, 4, 10)], rack: [R(7), O(7)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-2', family: 'manipulation', table: [run(R, 3, 9)], rack: [B(6), K(6), O(6)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(3) },
  { id: 'MA-3', family: 'manipulation', table: [[R(9), B(9), O(9), K(9)]], rack: [K(7), K(8)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-4', family: 'manipulation', table: [run(R, 5, 8), run(B, 5, 8)], rack: [K(5), O(5)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-5', family: 'manipulation', table: [run(O, 3, 9)], rack: [R(6), K(6)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-6', family: 'manipulation', table: [[R(12), B(12), O(12), K(12)]], rack: [K(10), K(11)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-7', family: 'manipulation', table: [run(R, 7, 10), run(B, 7, 10)], rack: [K(7), O(7)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-8', family: 'manipulation', table: [run(B, 10, 13)], rack: [R(13), O(13)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-9', family: 'manipulation', table: [run(B, 2, 8)], rack: [R(5), O(5)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-10', family: 'manipulation', table: [run(R, 3, 9)], rack: [B(6), K(6), R(1), B(1), O(1)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(5) },
  { id: 'MA-11', family: 'manipulation', table: [run(R, 1, 7)], rack: [B(4), O(4)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'MA-12', family: 'manipulation', table: [run(R, 6, 9)], rack: [O(9), B(9)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },

  // ---- Joker retrieval and intent (8) ----
  { id: 'JK-1', family: 'joker', table: [[R(10), J, R(12)]], rack: [R(11), B(7), K(7)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(3) },
  { id: 'JK-2', family: 'joker', table: [[R(10), J, R(12)]], rack: [B(11), B(3)], opponentRack: FILLER, opened: true, poolCount: 40, expect: none },
  { id: 'JK-3', family: 'joker', table: [[R(10), J, R(12)], [B(5), O(5), K(5)]], rack: [R(11), R(5)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2) },
  { id: 'JK-4', family: 'joker', table: [[B(9), J, O(9)]], rack: [K(9), B(12), O(12)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(3) },
  { id: 'JK-5', family: 'joker', table: [[R(10), J, R(12)]], rack: [R(11), B(7), K(7), O(7)], opponentRack: FILLER, opened: false, poolCount: 40, expect: none },
  { id: 'JK-6', family: 'joker', table: [[R(4), B(4), O(4)]], rack: [J, K(9)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1) },
  { id: 'JK-7', family: 'joker', table: [run(O, 2, 4)], rack: [J], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1) },
  { id: 'JK-8', family: 'joker', table: [[R(3), J, R(5)], [B(9), J, O(9)]], rack: [R(4), K(9), B(13), O(13)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(3) },

  // ---- Exact rack-out positions (6) ----
  { id: 'RO-1', family: 'rackout', table: [run(R, 3, 5)], rack: [B(7), B(8), B(9)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(3, true) },
  { id: 'RO-2', family: 'rackout', table: [run(K, 4, 10)], rack: [R(7), B(7)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(2, true) },
  { id: 'RO-3', family: 'rackout', table: [run(O, 11, 13)], rack: [O(10)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1, true) },
  { id: 'RO-4', family: 'rackout', table: [[R(6), B(6), O(6)]], rack: [J], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1, true) },
  { id: 'RO-5', family: 'rackout', table: [run(R, 2, 4)], rack: [B(5), B(6), B(7), K(9), O(9), R(9)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(6, true) },
  { id: 'RO-6', family: 'rackout', table: [], rack: [R(10), B(10), K(10)], opponentRack: FILLER, opened: false, poolCount: 40, expect: play(3, true) },

  // ---- Blocked positions (5) ----
  { id: 'BL-1', family: 'blocked', table: [run(B, 3, 5)], rack: [R(13), O(13), K(11), B(12), R(2)], opponentRack: FILLER, opened: true, poolCount: 40, expect: none },
  { id: 'BL-2', family: 'blocked', table: [run(R, 8, 10)], rack: [B(8), O(8)], opponentRack: FILLER, opened: true, poolCount: 40, expect: none },
  { id: 'BL-3', family: 'blocked', table: [run(R, 3, 5)], rack: [J, B(9), O(9)], opponentRack: FILLER, opened: false, poolCount: 40, expect: none },
  { id: 'BL-4', family: 'blocked', table: [run(B, 7, 9)], rack: [R(2)], opponentRack: FILLER, opened: true, poolCount: 0, expect: none },
  { id: 'BL-5', family: 'blocked', table: [run(R, 3, 8)], rack: [B(6)], opponentRack: FILLER, opened: true, poolCount: 40, expect: none },

  // ---- Draw-policy regressions (5) ----
  // DP-1 is Astra's mandatory proving fixture: the legacy rack-only
  // generator is structurally blind to the forced manipulation win.
  { id: 'DP-1', family: 'draw-policy', table: [run(R, 3, 9)], rack: [B(6), K(6)], opponentRack: [R(13), B(13)], opened: true, poolCount: 40, expect: play(2, true) },
  { id: 'DP-2', family: 'draw-policy', table: [run(K, 8, 10)], rack: [K(11), R(3)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1) },
  { id: 'DP-3', family: 'draw-policy', table: [run(B, 3, 9)], rack: [R(6), O(6), K(1), R(1), O(1)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(5) },
  { id: 'DP-4', family: 'draw-policy', table: [[O(10), J, O(12)]], rack: [O(11), R(7), B(7)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(3) },
  { id: 'DP-5', family: 'draw-policy', table: [run(R, 5, 8), run(B, 5, 8)], rack: [K(5)], opponentRack: FILLER, opened: true, poolCount: 40, expect: play(1) },
];

/** Build an authoritative state for a fixture (deterministic per seed). */
export function buildDigitalFixture(fixture: DigitalFixture, seed = 50_000): DigitalGameState {
  const state = createDigitalGame(seed + fixture.id.length * 131, 2);
  const used = new Set<string>();
  const resolve = (tile: FixtureTile): string => {
    const found = Object.values(state.tiles).find((item) => {
      if (used.has(item.id)) return false;
      if (tile === 'joker') return item.isJoker;
      return !item.isJoker && item.color === tile[0] && item.value === tile[1];
    });
    if (!found) throw new Error(`fixture ${fixture.id}: tile unavailable ${JSON.stringify(tile)}`);
    used.add(found.id);
    return found.id;
  };
  const table = fixture.table.map((meld, index) => {
    const tiles = meld.map(resolve);
    const validation = validateMeld(tiles.map((id) => state.tiles[id]));
    if (!validation.ok)
      throw new Error(`fixture ${fixture.id}: illegal table meld ${index} (${validation.code})`);
    return { id: `fx-${index}`, tiles, type: validation.type };
  });
  const rack = fixture.rack.map(resolve);
  const opponentRack = fixture.opponentRack.map(resolve);
  const remaining = Object.keys(state.tiles).filter((id) => !used.has(id));
  return {
    ...state,
    table,
    racks: [rack, opponentRack],
    rackCounts: [rack.length, opponentRack.length],
    drawPool: remaining.slice(0, fixture.poolCount),
    hasCompletedInitialMeld: [fixture.opened, true],
    turn: 0,
    ply: 12,
    winner: null,
    drawReason: null,
    lastAction: null,
    manipulationInProgress: false,
  };
}

// ---------------------------------------------------------------------------
// Paired decision benchmark (Astra spec §10.1): 40 further frozen positions.
// Manipulation positions pair a table-only witness with a rack-only decoy
// meld, so the legacy generator sheds a known amount and the expert must
// shed strictly more (it found the table play) for "discovery".
// ---------------------------------------------------------------------------
export interface BenchmarkFixture extends DigitalFixture {
  kind: 'manipulation' | 'extension' | 'rack-only' | 'blocked';
  witnessShed: number;
  decoyShed: number;
}

function benchmarkManipulation(index: number): BenchmarkFixture {
  const color = DIGITAL_COLORS[index % 4];
  const start = (Math.floor(index / 4) % 4) + 1;
  const center = start + 3;
  const others = DIGITAL_COLORS.filter((item) => item !== color);
  const make = (target: DigitalColor) =>
    target === 'red' ? R : target === 'blue' ? B : target === 'orange' ? O : K;
  const runTiles = run(make(color), start, start + 6);
  const fillerValue = center === 11 ? 12 : 11;
  return {
    id: `BM-M${index + 1}`,
    family: 'manipulation',
    kind: 'manipulation',
    table: [runTiles, [make(others[0])(fillerValue), make(others[1])(fillerValue), make(others[2])(fillerValue)]],
    rack: [
      make(others[0])(center),
      make(others[1])(center),
      make(others[0])(13),
      make(others[1])(13),
      make(others[2])(13),
    ],
    opponentRack: FILLER,
    opened: true,
    poolCount: 30,
    expect: play(5),
    witnessShed: 2,
    decoyShed: 3,
  };
}

function benchmarkExtension(index: number): BenchmarkFixture {
  const color = DIGITAL_COLORS[(index + 1) % 4];
  const start = [2, 4, 6, 8][index % 4];
  const make = (target: DigitalColor) =>
    target === 'red' ? R : target === 'blue' ? B : target === 'orange' ? O : K;
  return {
    id: `BM-E${index + 1}`,
    family: 'extension',
    kind: 'extension',
    table: [run(make(color), start, start + 2)],
    rack: [make(color)(start + 3), R(1), B(2)],
    opponentRack: FILLER,
    opened: true,
    poolCount: 30,
    expect: play(1),
    witnessShed: 1,
    decoyShed: 0,
  };
}

function benchmarkRackOnly(index: number): BenchmarkFixture {
  const value = [4, 6, 8, 10][index % 4];
  return {
    id: `BM-R${index + 1}`,
    family: 'extension',
    kind: 'rack-only',
    table: [run(K, 11, 13)],
    rack: [R(value), B(value), O(value), K(2)],
    opponentRack: FILLER,
    opened: true,
    poolCount: 30,
    expect: play(3),
    witnessShed: 3,
    decoyShed: 3,
  };
}

function benchmarkBlocked(index: number): BenchmarkFixture {
  const value = [12, 13, 11, 10][index % 4];
  return {
    id: `BM-B${index + 1}`,
    family: 'blocked',
    kind: 'blocked',
    table: [run(B, 3, 5)],
    rack: [R(value), O(value === 13 ? 12 : 13)],
    opponentRack: FILLER,
    opened: true,
    poolCount: 30,
    expect: none,
    witnessShed: 0,
    decoyShed: 0,
  };
}

export const DIGITAL_BENCHMARK: BenchmarkFixture[] = [
  ...Array.from({ length: 16 }, (_, index) => benchmarkManipulation(index)),
  ...Array.from({ length: 8 }, (_, index) => benchmarkExtension(index)),
  ...Array.from({ length: 8 }, (_, index) => benchmarkRackOnly(index)),
  ...Array.from({ length: 8 }, (_, index) => benchmarkBlocked(index)),
];
