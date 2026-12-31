/**
 * Dots and Boxes expert strength + latency benchmark.
 *
 * Usage: node --import tsx scripts/benchmark-dots.ts [games] [budgetMs]
 * Default: 20 games, 150ms per move for BOTH engines (the generic AI accepts
 * a budget override through AIOptions). Astra's acceptance gate calls for
 * 400 games (200 seeded openings, roles reversed) at production budgets
 * (expert 750ms vs generic 1400ms) — this is the same harness; raise the
 * arguments for the full run.
 *
 * Openings are seeded: ten plies are sampled from the SAFE edges with a
 * deterministic RNG (falling back to any non-claiming edge, then any legal
 * edge), then each opening is replayed with the engines' colors reversed,
 * so neither engine benefits from color or opening luck.
 */
import { createDotsAndBoxes, type DotsAndBoxesState } from '../packages/games/dots-and-boxes/state.ts';
import {
  applyDotsAndBoxes,
  legalDotsAndBoxesMoves,
} from '../packages/games/dots-and-boxes/rules.ts';
import { dotsAndBoxesAI, chooseDotsExpertMove } from '../packages/games/dots-and-boxes/ai.ts';
import { isSafeEdge } from '../packages/games/dots-and-boxes/chains.ts';
import { edgeId } from '../packages/games/dots-and-boxes/geometry.ts';
import type { Player } from '../packages/core/src/game.ts';

const gamesWanted = Number(process.argv[2] ?? 20);
const budgetMs = Number(process.argv[3] ?? 150);
const MAX_PLIES = 200;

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

function seededOpening(seed: number): DotsAndBoxesState {
  let s = createDotsAndBoxes();
  const rand = rng(seed);
  for (let k = 0; k < 10; k++) {
    const moves = legalDotsAndBoxesMoves(s);
    if (!moves.length) break;
    const safe = moves.filter((m) => isSafeEdge(s, edgeId(s, m)));
    const nonClaiming = moves.filter((m) => {
      const next = applyDotsAndBoxes(s, m);
      return next.scores[s.turn] === s.scores[s.turn];
    });
    const pool = safe.length ? safe : nonClaiming.length ? nonClaiming : moves;
    s = applyDotsAndBoxes(s, pool[Math.floor(rand() * pool.length)]);
  }
  return s;
}

function playGame(
  expertPlays: Player,
  openingSeed: number,
): { winner: Player | null; plies: number } {
  let s = seededOpening(openingSeed);
  let plies = 0;
  while (s.winner === null && !s.drawReason && plies < MAX_PLIES) {
    const move =
      s.turn === expertPlays
        ? chooseDotsExpertMove(s, 'hard', { budgetMs })
        : dotsAndBoxesAI(s, 'hard', { budgetMs });
    if (!move) break;
    s = applyDotsAndBoxes(s, move);
    plies++;
  }
  return { winner: s.winner, plies };
}

let expertWins = 0,
  genericWins = 0,
  draws = 0,
  asFirst = { w: 0, l: 0, d: 0 },
  asSecond = { w: 0, l: 0, d: 0 },
  totalPlies = 0;
const started = Date.now();
for (let g = 0; g < gamesWanted; g++) {
  const expertPlays = (g % 2 === 0 ? 0 : 1) as Player;
  const { winner, plies } = playGame(expertPlays, 4000 + Math.floor(g / 2));
  totalPlies += plies;
  const bucket = expertPlays === 0 ? asFirst : asSecond;
  if (winner === null) {
    draws++;
    bucket.d++;
  } else if (winner === expertPlays) {
    expertWins++;
    bucket.w++;
  } else {
    genericWins++;
    bucket.l++;
  }
}
const score = (expertWins + draws * 0.5) / gamesWanted;
console.log(
  JSON.stringify(
    {
      games: gamesWanted,
      budgetMs,
      expertWins,
      genericWins,
      draws,
      expertScorePct: Math.round(score * 1000) / 10,
      asFirst,
      asSecond,
      avgPlies: Math.round((totalPlies / gamesWanted) * 10) / 10,
      elapsedSec: Math.round((Date.now() - started) / 100) / 10,
    },
    null,
    2,
  ),
);
