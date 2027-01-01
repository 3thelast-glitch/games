/**
 * Abalone expert strength + latency benchmark.
 *
 * Usage: node --import tsx scripts/benchmark-abalone.ts [games] [budgetMs]
 * Default: 20 games, 150ms per move for BOTH engines (the generic AI
 * accepts a budget override through AIOptions). Astra's acceptance gate
 * calls for 400 games (200 seeded openings, roles reversed) at
 * production budgets (expert ≤750ms vs generic 1400ms, seed 17012027) —
 * this is the same harness; raise the arguments for the full run.
 *
 * Openings are seeded: twelve plies are sampled uniformly from the legal
 * moves with a deterministic RNG, then each opening is replayed with the
 * engines' colors reversed, so neither engine benefits from color or
 * opening luck. Games are capped at 400 plies; unfinished games and
 * NAQLA-3-160-V1 draws both count as draws.
 */
import { createAbalone, type AbaloneState } from '../packages/games/abalone/state.ts';
import { applyAbalone, abaloneLegalMoves } from '../packages/games/abalone/rules.ts';
import { abaloneAI, chooseAbaloneExpertMove } from '../packages/games/abalone/ai.ts';
import type { Player } from '../packages/core/src/game.ts';

const gamesWanted = Number(process.argv[2] ?? 20);
const budgetMs = Number(process.argv[3] ?? 150);
const MAX_PLIES = 400;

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

function seededOpening(seed: number): AbaloneState {
  let s = createAbalone();
  const rand = rng(seed);
  for (let k = 0; k < 12; k++) {
    const moves = abaloneLegalMoves(s);
    if (!moves.length || s.winner !== null || s.drawReason) break;
    s = applyAbalone(s, moves[Math.floor(rand() * moves.length)]);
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
        ? chooseAbaloneExpertMove(s, 'hard', { budgetMs })
        : abaloneAI(s, 'hard', { budgetMs });
    if (!move) break;
    s = applyAbalone(s, move);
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
  const { winner, plies } = playGame(expertPlays, 17012027 + Math.floor(g / 2));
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
