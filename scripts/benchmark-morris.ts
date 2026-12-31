/**
 * Nine Men's Morris expert strength + latency benchmark.
 *
 * Usage: node --import tsx scripts/benchmark-morris.ts [games] [budgetMs]
 * Default: 40 games, 150ms per move for BOTH engines (the generic AI accepts
 * a budget override through AIOptions). Astra's acceptance gate calls for
 * 856 games (428 symmetry-distinct openings after three placements, colors
 * reversed) at production budgets — this is the same harness; raise the
 * arguments for the full run.
 *
 * Openings are seeded: the first six plies are sampled from the legal moves
 * with a deterministic RNG (capture steps follow their mill automatically),
 * then replayed with colors reversed, so neither engine benefits from color
 * or opening luck. A game is played through the step protocol: after a mill
 * the same side captures before the turn passes.
 */
import { createMorris, type MorrisState } from '../packages/games/nine-mens-morris/state.ts';
import { applyMorris, morrisLegalMoves } from '../packages/games/nine-mens-morris/rules.ts';
import { morrisAI, chooseMorrisExpertMove } from '../packages/games/nine-mens-morris/ai.ts';
import type { Player } from '../packages/core/src/game.ts';

const gamesWanted = Number(process.argv[2] ?? 40);
const budgetMs = Number(process.argv[3] ?? 150);
const MAX_PLIES = 300;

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

function playGame(expertPlays: Player, openingSeed: number): { winner: Player | null; plies: number } {
  let s: MorrisState = createMorris();
  const rand = rng(openingSeed);
  let plies = 0;
  // Six seeded opening plies (atomic steps; a mill's capture is sampled too).
  for (let k = 0; k < 6 && s.winner === null && !s.drawReason; k++) {
    const moves = morrisLegalMoves(s);
    if (!moves.length) break;
    s = applyMorris(s, moves[Math.floor(rand() * moves.length)]);
    plies++;
  }
  while (s.winner === null && !s.drawReason && plies < MAX_PLIES) {
    const move =
      s.turn === expertPlays
        ? chooseMorrisExpertMove(s, 'hard', { budgetMs })
        : morrisAI(s, 'hard', { budgetMs });
    if (!move) break;
    s = applyMorris(s, move);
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
  const { winner, plies } = playGame(expertPlays, 1000 + Math.floor(g / 2));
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
      asFirstPlayer: asFirst,
      asSecondPlayer: asSecond,
      avgPlies: Math.round(totalPlies / gamesWanted),
      wallSeconds: Math.round((Date.now() - started) / 1000),
    },
    null,
    2,
  ),
);
