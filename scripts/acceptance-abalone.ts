/**
 * Abalone expert — Astra's FULL 400-game acceptance run (the frozen gate).
 *
 * Usage: node --import tsx scripts/acceptance-abalone.ts
 * Detached production invocation:
 *   nohup node --import tsx scripts/acceptance-abalone.ts \
 *     > acceptance-abalone.log 2>&1 &
 * On completion the harness writes acceptance-abalone-summary.json and
 * then acceptance-abalone.DONE (whose first line is the summary path).
 * Absence of the .DONE file means the run has not finished.
 *
 * Gate definition (Astra, unchanged — see ABALONE-ADVISORS-ar.md and
 * .advisor-raw/abalone-astra-ext.md):
 *   - 400 games = 200 paired openings x 2 colours. Openings are
 *     generated from the single seeded RNG stream 17012027 (the same
 *     mulberry32 generator as the other Abalone harnesses), split
 *     50 openings each at 4 / 7 / 10 / 13 random plies from the
 *     standard start, bands generated in that order. Astra's tactics
 *     JSON defines fixtures and test policy only — it does not define
 *     acceptance openings — so generation follows the spec above.
 *   - Expert: the real chooseAbaloneExpertMove(state, 'hard') with NO
 *     budget override (production phase budgets 550/700/750ms).
 *   - Generic: abaloneAI(state, 'hard', { budgetMs: 1400 }).
 *   - NAQLA-3-160-V1 (threefold repetition + 160-ply no-ejection cap)
 *     is enforced by applyAbalone for both engines. Games are also
 *     hard-capped at 400 plies (the other harnesses' convention);
 *     unfinished games count as draws.
 *   - Every move returned by either engine is checked against
 *     abaloneLegalMoves; an illegal or null move is counted and ends
 *     the game as a loss for the offending side.
 *
 * Gate thresholds (ALL must hold):
 *   raw expert wins >= 240/400; per colour >= 110/200 each;
 *   score (win = 1, draw = 0.5) >= 260/400;
 *   bootstrap 95% CI lower bound on the raw win rate > 0.55
 *     (10,000 resamples, paired by opening — both colour games of an
 *     opening are resampled together — stratified by the 4 ply-bands);
 *   illegal moves = 0.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAbalone,
  hexKey,
  type AbaloneMove,
  type AbaloneState,
} from '../packages/games/abalone/state.ts';
import { abaloneLegalMoves, applyAbalone } from '../packages/games/abalone/rules.ts';
import { abaloneAI, chooseAbaloneExpertMove } from '../packages/games/abalone/ai.ts';
import type { Player } from '../packages/core/src/game.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SUMMARY_PATH = join(ROOT, 'acceptance-abalone-summary.json');
const DONE_PATH = join(ROOT, 'acceptance-abalone.DONE');

const GATE_SEED = 17012027;
const BANDS = [4, 7, 10, 13] as const;
const OPENINGS_PER_BAND = 50;
const OPENINGS = BANDS.length * OPENINGS_PER_BAND; // 200
const GAMES = OPENINGS * 2; // 400
const MAX_PLIES = 400;
const BOOTSTRAP_RESAMPLES = 10000;
const BOOTSTRAP_SEED = 987654321;

/** The mulberry32-style generator used by all Abalone harnesses. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const moveKey = (m: AbaloneMove): string =>
  `${m.marbles.map(hexKey).join('|')}#${m.direction}`;

interface Opening {
  index: number; // 0..199
  band: number; // plies of random play
  state: AbaloneState;
}

/** Generate the 200 acceptance openings from the single seeded stream. */
function generateOpenings(): Opening[] {
  const rand = rng(GATE_SEED);
  const openings: Opening[] = [];
  for (const band of BANDS) {
    for (let k = 0; k < OPENINGS_PER_BAND; k++) {
      // Retry (consuming the stream) if random play somehow ends the
      // game before the target ply count — not expected at <=13 plies.
      for (;;) {
        let s = createAbalone();
        let ok = true;
        for (let p = 0; p < band; p++) {
          const moves = abaloneLegalMoves(s);
          if (!moves.length || s.winner !== null || s.drawReason) {
            ok = false;
            break;
          }
          s = applyAbalone(s, moves[Math.floor(rand() * moves.length)]);
        }
        if (ok && s.winner === null && !s.drawReason) {
          openings.push({ index: openings.length, band, state: s });
          break;
        }
      }
    }
  }
  return openings;
}

interface GameRecord {
  game: number; // 1..400
  opening: number; // 0..199
  band: number;
  expertPlays: Player;
  result: 'W' | 'L' | 'D'; // from the expert's perspective
  plies: number;
  illegalBy: 'expert' | 'generic' | null;
}

let illegalMoves = 0;

function playGame(opening: Opening, expertPlays: Player, gameNo: number): GameRecord {
  let s = opening.state;
  let plies = 0;
  let illegalBy: GameRecord['illegalBy'] = null;
  while (s.winner === null && !s.drawReason && plies < MAX_PLIES) {
    const legal = abaloneLegalMoves(s);
    if (!legal.length) break;
    const legalKeys = new Set(legal.map(moveKey));
    const expertTurn = s.turn === expertPlays;
    const move = expertTurn
      ? chooseAbaloneExpertMove(s, 'hard')
      : abaloneAI(s, 'hard', { budgetMs: 1400 });
    if (!move || !legalKeys.has(moveKey(move))) {
      illegalMoves++;
      illegalBy = expertTurn ? 'expert' : 'generic';
      break;
    }
    s = applyAbalone(s, move);
    plies++;
  }
  let result: GameRecord['result'];
  if (illegalBy === 'expert') result = 'L';
  else if (illegalBy === 'generic') result = 'W';
  else if (s.winner === null) result = 'D';
  else result = s.winner === expertPlays ? 'W' : 'L';
  return { game: gameNo, opening: opening.index, band: opening.band, expertPlays, result, plies, illegalBy };
}

/** Paired-by-opening, band-stratified bootstrap of the raw win rate. */
function bootstrapLowerBound(records: GameRecord[]): number {
  const byBand = new Map<number, GameRecord[][]>();
  for (const band of BANDS) byBand.set(band, []);
  for (const o of Array.from({ length: OPENINGS }, (_, i) => i)) {
    const pair = records.filter((r) => r.opening === o);
    if (pair.length) byBand.get(pair[0].band)!.push(pair);
  }
  const rand = rng(BOOTSTRAP_SEED);
  const rates: number[] = [];
  for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) {
    let wins = 0;
    let games = 0;
    for (const band of BANDS) {
      const pairs = byBand.get(band)!;
      for (let k = 0; k < pairs.length; k++) {
        const pair = pairs[Math.floor(rand() * pairs.length)];
        for (const r of pair) {
          games++;
          if (r.result === 'W') wins++;
        }
      }
    }
    rates.push(wins / games);
  }
  rates.sort((x, y) => x - y);
  return rates[Math.floor(0.025 * rates.length)];
}

const started = Date.now();
console.log(
  `[acceptance] start ${new Date(started).toISOString()} seed=${GATE_SEED} openings=${OPENINGS} games=${GAMES} ` +
    `bands=${BANDS.join('/')}x${OPENINGS_PER_BAND} expert=production(550/700/750) generic=1400ms`,
);
const openings = generateOpenings();
console.log(`[acceptance] openings generated: ${openings.length}`);

const records: GameRecord[] = [];
let tallyW = 0,
  tallyL = 0,
  tallyD = 0,
  totalPlies = 0;
for (const opening of openings) {
  for (const expertPlays of [0, 1] as Player[]) {
    const rec = playGame(opening, expertPlays, records.length + 1);
    records.push(rec);
    totalPlies += rec.plies;
    if (rec.result === 'W') tallyW++;
    else if (rec.result === 'L') tallyL++;
    else tallyD++;
    const elapsedSec = (Date.now() - started) / 1000;
    const rate = records.length / (elapsedSec / 3600);
    console.log(
      `[game ${rec.game}/${GAMES}] opening=${rec.opening + 1} band=${rec.band} expert=P${rec.expertPlays} ` +
        `result=${rec.result} plies=${rec.plies}${rec.illegalBy ? ` ILLEGAL-BY-${rec.illegalBy}` : ''} ` +
        `tally W=${tallyW} L=${tallyL} D=${tallyD} illegal=${illegalMoves} ` +
        `elapsed=${Math.round(elapsedSec)}s rate=${rate.toFixed(1)} games/h`,
    );
  }
}

const winsAs: Record<Player, { w: number; l: number; d: number }> = {
  0: { w: 0, l: 0, d: 0 },
  1: { w: 0, l: 0, d: 0 },
};
const perBand: Record<number, { w: number; l: number; d: number }> = {};
for (const band of BANDS) perBand[band] = { w: 0, l: 0, d: 0 };
for (const r of records) {
  const c = winsAs[r.expertPlays];
  const b = perBand[r.band];
  if (r.result === 'W') {
    c.w++;
    b.w++;
  } else if (r.result === 'L') {
    c.l++;
    b.l++;
  } else {
    c.d++;
    b.d++;
  }
}
const rawWins = tallyW;
const score = tallyW + tallyD * 0.5;
const ciLower = bootstrapLowerBound(records);
const gate = {
  rawWins: { value: rawWins, need: 240, pass: rawWins >= 240 },
  perColour: {
    player0: { value: winsAs[0].w, need: 110, pass: winsAs[0].w >= 110 },
    player1: { value: winsAs[1].w, need: 110, pass: winsAs[1].w >= 110 },
  },
  score: { value: score, need: 260, pass: score >= 260 },
  bootstrapCILowerBound: {
    value: Math.round(ciLower * 10000) / 10000,
    need: '>0.55',
    pass: ciLower > 0.55,
  },
  illegalMoves: { value: illegalMoves, need: 0, pass: illegalMoves === 0 },
};
const overallPass =
  gate.rawWins.pass &&
  gate.perColour.player0.pass &&
  gate.perColour.player1.pass &&
  gate.score.pass &&
  gate.bootstrapCILowerBound.pass &&
  gate.illegalMoves.pass;

const summary = {
  run: 'Astra full 400-game Abalone acceptance gate',
  seed: GATE_SEED,
  bootstrapSeed: BOOTSTRAP_SEED,
  bootstrapResamples: BOOTSTRAP_RESAMPLES,
  games: GAMES,
  openings: OPENINGS,
  bands: { plies: BANDS, openingsPerBand: OPENINGS_PER_BAND },
  budgets: 'expert production phases 550/700/750ms (no override) vs generic hard 1400ms',
  rules: 'NAQLA-3-160-V1 enforced by applyAbalone for both engines; 400-ply hard cap, unfinished = draw',
  expertWins: tallyW,
  genericWins: tallyL,
  draws: tallyD,
  expertScore: score,
  expertScorePct: Math.round((score / GAMES) * 1000) / 10,
  rawWinRate: Math.round((rawWins / GAMES) * 10000) / 10000,
  perColour: { player0: winsAs[0], player1: winsAs[1] },
  perBand,
  avgPlies: Math.round((totalPlies / GAMES) * 10) / 10,
  elapsedSec: Math.round((Date.now() - started) / 100) / 10,
  gate,
  overallPass,
  records,
};
writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2));
writeFileSync(DONE_PATH, `${SUMMARY_PATH}\n${JSON.stringify({ overallPass, gate })}\n`);
console.log(`[acceptance] DONE overallPass=${overallPass} summary=${SUMMARY_PATH}`);
console.log(JSON.stringify({ expertWins: tallyW, genericWins: tallyL, draws: tallyD, score, ciLower, illegalMoves, gate, overallPass }, null, 2));
