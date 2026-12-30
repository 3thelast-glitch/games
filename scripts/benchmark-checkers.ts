/**
 * Checkers expert strength + latency benchmark.
 *
 * Usage: node --import tsx scripts/benchmark-checkers.ts [games] [budgetMs]
 * Default: 40 games, 250ms per move for BOTH engines (the generic AI accepts
 * a budget override through AIOptions). Astra's acceptance gate calls for
 * 432 games (216 seeded openings, colors reversed) at production budgets —
 * this is the same harness; raise the arguments for the full run.
 *
 * Openings are seeded: the first two plies are sampled from the legal moves
 * with a deterministic RNG, then replayed with colors reversed, so neither
 * engine benefits from color or opening luck. A game is played through the
 * step protocol: after a capture the same side moves again (forcedFrom).
 */
import { createCheckers, type CheckersState } from '../packages/games/checkers/state.ts';
import { applyCheckers, checkersLegalMoves } from '../packages/games/checkers/rules.ts';
import { checkersAI, chooseCheckersExpertMove } from '../packages/games/checkers/ai.ts';
import type { Player } from '../packages/core/src/game.ts';

const gamesWanted = Number(process.argv[2] ?? 40);
const budgetMs = Number(process.argv[3] ?? 250);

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
  let s: CheckersState = createCheckers();
  const rand = rng(openingSeed);
  let plies = 0;
  // Two seeded opening plies (respecting chains: a ply here is one full turn).
  for (let k = 0; k < 2; k++) {
    const moves = checkersLegalMoves(s);
    if (!moves.length) break;
    s = applyCheckers(s, moves[Math.floor(rand() * moves.length)]);
    plies++;
    while (s.forcedFrom !== null && s.winner === null) {
      const chain = checkersLegalMoves(s);
      if (!chain.length) break;
      s = applyCheckers(s, chain[Math.floor(rand() * chain.length)]);
      plies++;
    }
  }
  while (s.winner === null && !s.drawReason && plies < 400) {
    const move =
      s.turn === expertPlays
        ? chooseCheckersExpertMove(s, 'hard', { budgetMs })
        : checkersAI(s, 'hard', { budgetMs });
    if (!move) break;
    s = applyCheckers(s, move);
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
