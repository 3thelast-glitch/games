/**
 * Gomoku expert strength + latency benchmark.
 *
 * Usage: node --import tsx scripts/benchmark-gomoku.ts [games] [budgetMs]
 * Default: 40 games, 250ms per move for BOTH engines (the generic AI accepts a
 * budget override through AIOptions). The design gate (Astra) calls for 200
 * games at production budgets on target hardware; this script is the same
 * harness — raise the arguments for the full run.
 *
 * Openings are seeded: a fixed set of first moves, each replayed with colors
 * reversed, so neither engine benefits from color or opening luck.
 */
import { createGomoku, type GomokuState } from '../packages/games/gomoku/state.ts';
import { applyGomoku } from '../packages/games/gomoku/rules.ts';
import { chooseGomokuExpertMove, gomokuAI } from '../packages/games/gomoku/ai.ts';
import type { Player } from '../packages/core/src/game.ts';

const gamesWanted = Number(process.argv[2] ?? 40);
const budgetMs = Number(process.argv[3] ?? 250);

// Deterministic RNG (mulberry32) so runs are reproducible.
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

const OPENINGS: [number, number][][] = [
  [[7, 7]],
  [[7, 7], [8, 8]],
  [[7, 7], [7, 8]],
  [[7, 7], [8, 7]],
  [[7, 7], [6, 8]],
  [[7, 7], [9, 9]],
  [[7, 7], [8, 6]],
  [[6, 6], [8, 8]],
  [[7, 7], [10, 10]],
  [[5, 5], [9, 9]],
];

function playGame(
  opening: [number, number][],
  expertSide: Player,
  seed: number,
): { winner: Player | null; plies: number; expertMs: number[] } {
  const rand = rng(seed);
  let s: GomokuState = createGomoku();
  for (const [row, col] of opening) s = applyGomoku(s, { row, col });
  const expertMs: number[] = [];
  while (s.winner === null && !s.drawReason && s.ply < 225) {
    const isExpert = s.turn === expertSide;
    const started = performance.now();
    const move = isExpert
      ? chooseGomokuExpertMove(s, 'hard', { budgetMs, random: rand })
      : gomokuAI(s, 'hard', { budgetMs, random: rand });
    if (isExpert) expertMs.push(performance.now() - started);
    if (!move) break;
    s = applyGomoku(s, move);
  }
  return { winner: s.winner, plies: s.ply, expertMs };
}

let expertPoints = 0;
let expertAsBlack = { pts: 0, games: 0 };
let expertAsWhite = { pts: 0, games: 0 };
const allExpertMs: number[] = [];
let played = 0;
for (let g = 0; g < gamesWanted; g++) {
  const opening = OPENINGS[g % OPENINGS.length];
  const expertSide = (g % 2 === 0 ? 0 : 1) as Player;
  const { winner, expertMs } = playGame(opening, expertSide, 10_000 + g);
  played++;
  allExpertMs.push(...expertMs);
  const pts = winner === null ? 0.5 : winner === expertSide ? 1 : 0;
  expertPoints += pts;
  const bucket = expertSide === 0 ? expertAsBlack : expertAsWhite;
  bucket.pts += pts;
  bucket.games++;
}
allExpertMs.sort((a, b) => a - b);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const p95 = allExpertMs[Math.floor(allExpertMs.length * 0.95)] ?? 0;
const max = allExpertMs[allExpertMs.length - 1] ?? 0;
console.log(
  JSON.stringify(
    {
      games: played,
      budgetMsPerMove: budgetMs,
      expertScorePct: pct(expertPoints / played),
      expertAsBlack: `${expertAsBlack.pts}/${expertAsBlack.games}`,
      expertAsWhite: `${expertAsWhite.pts}/${expertAsWhite.games}`,
      expertLatencyMs: { p95: Math.round(p95), max: Math.round(max), samples: allExpertMs.length },
      gate65: expertPoints / played >= 0.65 ? 'PASS' : 'FAIL',
    },
    null,
    2,
  ),
);
