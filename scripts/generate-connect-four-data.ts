/**
 * One-time generator for the frozen Connect Four certification data
 * (Astra ruling §5A/§5B). Run with:
 *   node --import tsx scripts/generate-connect-four-data.ts
 * Outputs:
 *   tests/fixtures/connect-four-corpus.json   (120 solved positions)
 *   tests/fixtures/connect-four-fixtures.json (64 tactical fixtures)
 * Everything is verified by the independent solver at generation time and
 * frozen; the test suite only reads the JSON.
 */
import { writeFileSync } from 'node:fs';
import { opponent } from '../packages/core/src/game.ts';
import { allLinesThrough, applyConnectFour } from '../packages/games/connect-four/rules.ts';
import {
  immediateThreatColumns,
  buildConnectFourFromHistory,
} from '../packages/games/connect-four/review.ts';
import { ConnectFourSolver, type SolvedPosition } from '../packages/games/connect-four/solver.ts';
import {
  createConnectFour,
  type ConnectFourState,
} from '../packages/games/connect-four/state.ts';
import { chooseConnectFourExpertMove } from '../packages/games/connect-four/expert.ts';

let seed = 20270102;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];

const solver = new ConnectFourSolver();
const GLOBAL_DEADLINE = Date.now() + 25 * 60_000;

function legalColumns(state: ConnectFourState): number[] {
  return [0, 1, 2, 3, 4, 5, 6].filter((c) => state.board[c] === null);
}

/** Random playout; `quiet` avoids taking immediate wins, `blunderAt` forces a
 *  random non-blocking move at one ply to create forced outcomes. */
function playout(plies: number, quiet = false, blunderAt = -1): number[] | null {
  let state = createConnectFour();
  const history: number[] = [];
  for (let i = 0; i < plies; i++) {
    const legal = legalColumns(state);
    let pool = legal;
    if (quiet) {
      const wins = new Set(immediateThreatColumns(state, state.turn));
      pool = legal.filter((c) => !wins.has(c));
      const threats = immediateThreatColumns(state, opponent(state.turn));
      if (threats.length === 1 && i !== blunderAt) pool = pool.filter((c) => c === threats[0]);
      if (!pool.length) return null;
    }
    const column = pick(pool);
    history.push(column);
    state = applyConnectFour(state, { column });
    if (state.winner !== null) return null;
  }
  return history;
}

function trySolve(state: ConnectFourState, capMs: number): SolvedPosition | null {
  try {
    return solver.solve(state, capMs);
  } catch {
    return null;
  }
}

const allMovesEqual = (solved: SolvedPosition) =>
  new Set(Object.values(solved.moves).map((m) => m.outcome)).size === 1;

interface CorpusEntry {
  history: number[];
  phase: 'opening' | 'middlegame' | 'endgame';
  empties: number;
  outcome: string;
  moves: Record<number, string>;
  optimal: number[];
  legacyHard: number | null;
}
const corpus: CorpusEntry[] = [];
const seenPositions = new Set<string>();
const positionKey = (state: ConnectFourState) =>
  state.board.map((c) => (c === null ? '.' : c)).join('');

function considerCorpus(
  history: number[],
  phase: CorpusEntry['phase'],
  capMs: number,
): CorpusEntry | null {
  const state = buildConnectFourFromHistory(history);
  if (state.winner !== null || state.drawReason) return null;
  const key = positionKey(state);
  if (seenPositions.has(key)) return null;
  const solved = trySolve(state, capMs);
  if (!solved || allMovesEqual(solved)) return null;
  seenPositions.add(key);
  const legacy = chooseConnectFourExpertMove(state, 'hard', { budgetMs: 1350 });
  const entry: CorpusEntry = {
    history,
    phase,
    empties: 42 - state.ply,
    outcome: solved.outcome,
    moves: Object.fromEntries(Object.entries(solved.moves).map(([c, m]) => [c, m.outcome])),
    optimal: solved.optimalColumns,
    legacyHard: legacy?.column ?? null,
  };
  corpus.push(entry);
  return entry;
}

function fillBand(
  phase: CorpusEntry['phase'],
  target: number,
  minPlies: number,
  maxPlies: number,
  capMs: number,
) {
  let attempts = 0;
  const have = () => corpus.filter((e) => e.phase === phase).length;
  while (have() < target && Date.now() < GLOBAL_DEADLINE && attempts < target * 60) {
    attempts++;
    const plies = minPlies + Math.floor(rnd() * (maxPlies - minPlies + 1));
    const history =
      playout(plies, rnd() < 0.5, rnd() < 0.4 ? Math.floor(rnd() * plies) : -1) ??
      playout(plies, false);
    if (!history) continue;
    const before = have();
    considerCorpus(history, phase, capMs);
    if (have() > before && have() % 6 === 0)
      console.log(`[corpus] ${phase} ${have()}/${target} attempts=${attempts}`);
  }
  console.log(`[corpus] ${phase} done: ${have()}/${target} after ${attempts} attempts`);
}

// ---------------------------------------------------------------- fixtures
interface Fixture {
  id: string;
  category: string;
  history: number[];
  accepted: number[];
}
const fixtures: Fixture[] = [];
const fixtureKeys = new Set<string>();
function addFixture(category: string, history: number[], accepted: number[]): boolean {
  const state = buildConnectFourFromHistory(history);
  const key = `${category}:${positionKey(state)}`;
  if (fixtureKeys.has(key)) return false;
  fixtureKeys.add(key);
  fixtures.push({
    id: `${category}-${fixtures.filter((f) => f.category === category).length + 1}`,
    category,
    history,
    accepted,
  });
  return true;
}
const countCategory = (category: string) => fixtures.filter((f) => f.category === category).length;

function supportDistance(state: ConnectFourState, cell: number): number {
  const column = cell % 7;
  let emptyBelow = 0;
  for (let r = Math.floor(cell / 7) + 1; r < 6; r++)
    if (state.board[r * 7 + column] === null) emptyBelow++;
  return emptyBelow;
}

/** Does the position hold a 3-disc window whose completing cell floats? */
function hasFloatingThreat(state: ConnectFourState, player: 0 | 1): boolean {
  const dirs = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ] as const;
  for (let r = 0; r < 6; r++)
    for (let c = 0; c < 7; c++)
      for (const [dr, dc] of dirs) {
        const er = r + dr * 3,
          ec = c + dc * 3;
        if (er < 0 || er >= 6 || ec < 0 || ec >= 7) continue;
        let own = 0,
          other = 0,
          empty = -1;
        for (let k = 0; k < 4; k++) {
          const cell = (r + dr * k) * 7 + (c + dc * k);
          if (state.board[cell] === player) own++;
          else if (state.board[cell] !== null) other++;
          else empty = cell;
        }
        if (own === 3 && other === 0 && empty >= 0 && supportDistance(state, empty) >= 1)
          return true;
      }
  return false;
}

/** Columns after which `player` has >=2 distinct playable winning cells. */
function forkColumns(state: ConnectFourState, player: 0 | 1): number[] {
  const result: number[] = [];
  for (const column of legalColumns(state)) {
    const next = applyConnectFour({ ...state, turn: player }, { column });
    if (next.winner === player) continue;
    if (immediateThreatColumns(next, player).length >= 2) result.push(column);
  }
  return result;
}

function classifyAndCollect(history: number[], solved: SolvedPosition) {
  const state = buildConnectFourFromHistory(history);
  const me = state.turn;
  const opp = opponent(me);
  const myWins = immediateThreatColumns(state, me);
  const oppThreats = immediateThreatColumns(state, opp);
  const optimal = solved.optimalColumns;
  // Immediate wins, split by axis of the first winning line
  if (myWins.length && countCategory('win') < 8) {
    const next = applyConnectFour(state, { column: myWins[0] });
    const axis = (next.winningLines[0] ?? []).length
      ? axisOf(next.winningLines[0])
      : 'h';
    if (fixtures.filter((f) => f.category === 'win' && f.id.includes(axis)).length < 2)
      addFixture(`win`, history, myWins);
  }
  if (!myWins.length && oppThreats.length === 1 && countCategory('block') < 8)
    addFixture('block', history, optimal);
  if (myWins.length && oppThreats.length && countCategory('win-over-block') < 4)
    addFixture('win-over-block', history, myWins);
  if (!myWins.length && forkColumns(state, me).length && countCategory('fork-create') < 8)
    addFixture('fork-create', history, optimal);
  if (!myWins.length && forkColumns(state, opp).length && countCategory('fork-prevent') < 8)
    addFixture('fork-prevent', history, optimal);
  if (hasFloatingThreat(state, me) || hasFloatingThreat(state, opp))
    if (countCategory('floating-threat') < 8) addFixture('floating-threat', history, optimal);
  // Activation blunder: some legal move supports the opponent's floating
  // threat and is strictly worse than optimal.
  if (countCategory('activation') < 6) {
    const blunder = legalColumns(state).some((column) => {
      if (optimal.includes(column)) return false;
      const next = applyConnectFour(state, { column });
      return (
        solved.moves[column] &&
        solved.moves[column].outcome !== solved.outcome &&
        immediateThreatColumns(next, opp).length > oppThreats.length
      );
    });
    if (blunder) addFixture('activation', history, optimal);
  }
  if (42 - state.ply <= 10 && countCategory('exact-endgame') < 8)
    addFixture('exact-endgame', history, optimal);
  // Multi-line completion or final-cell outcome
  if (countCategory('multi-line') < 6) {
    for (const column of legalColumns(state)) {
      const next = applyConnectFour(state, { column });
      if (next.winningLines.length >= 2) {
        addFixture('multi-line', history, [column]);
        break;
      }
      if (state.ply === 41 && next.winner !== null) {
        addFixture('multi-line', history, [column]);
        break;
      }
    }
  }
}
function axisOf(line: number[]): string {
  const [a, b] = line;
  const dr = Math.floor(b / 7) - Math.floor(a / 7),
    dc = (b % 7) - (a % 7);
  return dr === 0 ? 'h' : dc === 0 ? 'v' : dr * dc > 0 ? 'd1' : 'd2';
}

function fillFixtures() {
  const targets: Record<string, number> = {
    win: 8,
    block: 8,
    'win-over-block': 4,
    'fork-create': 8,
    'fork-prevent': 8,
    'floating-threat': 8,
    activation: 6,
    'exact-endgame': 8,
    'multi-line': 6,
  };
  let attempts = 0;
  const done = () => Object.entries(targets).every(([c, n]) => countCategory(c) >= n);
  while (!done() && Date.now() < GLOBAL_DEADLINE && attempts < 30000) {
    attempts++;
    const plies = 6 + Math.floor(rnd() * 34);
    const history = playout(plies, rnd() < 0.6, rnd() < 0.3 ? Math.floor(rnd() * plies) : -1);
    if (!history) continue;
    const state = buildConnectFourFromHistory(history);
    const solved = trySolve(state, state.ply >= 30 ? 5_000 : 15_000);
    if (!solved) continue;
    classifyAndCollect(history, solved);
    if (attempts % 500 === 0)
      console.log(
        `[fixtures] attempts=${attempts} counts=${Object.entries(targets)
          .map(([c, n]) => `${c}:${countCategory(c)}/${n}`)
          .join(' ')}`,
      );
  }
  console.log(`[fixtures] done after ${attempts} attempts: total=${fixtures.length}`);
}

fillBand('endgame', 48, 32, 40, 5_000);
fillBand('middlegame', 48, 14, 31, 20_000);
fillBand('opening', 24, 6, 13, 45_000);
fillFixtures();

writeFileSync(
  new URL('../tests/fixtures/connect-four-corpus.json', import.meta.url),
  JSON.stringify(corpus, null, 1),
);
writeFileSync(
  new URL('../tests/fixtures/connect-four-fixtures.json', import.meta.url),
  JSON.stringify(fixtures, null, 1),
);
console.log(`WROTE corpus=${corpus.length} fixtures=${fixtures.length}`);
const dist = (list: { outcome?: string }[]) =>
  list.reduce<Record<string, number>>((acc, e) => {
    const k = e.outcome ?? '?';
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
console.log('corpus outcomes:', JSON.stringify(dist(corpus)));
console.log(
  'corpus by phase:',
  ['opening', 'middlegame', 'endgame']
    .map((p) => `${p}=${corpus.filter((e) => e.phase === p).length}`)
    .join(' '),
);
