/**
 * Abalone expert PRODUCTION-budget strength sample.
 *
 * Usage: node --import tsx scripts/benchmark-abalone-prod.ts [games]
 * Default: 8 games = 4 seeded openings (seeds 17012027..17012030, the
 * Astra gate seed family) replayed with colours reversed.
 *
 * Unlike benchmark-abalone.ts (equal budgets for both engines), here the
 * expert plays at its real production settings: chooseAbaloneExpertMove
 * is invoked with NO budget override, so its internal phase budgets
 * apply (opening 550ms / midgame 700ms / endgame 750ms — verified in
 * packages/games/abalone/ai.ts). The generic Hard AI gets the gate's
 * 1400ms budget: abaloneAI(state, 'hard', { budgetMs: 1400 }).
 *
 * Depth instrumentation: chooseAbaloneExpertMove does not return the
 * completed search depth, so this script replays its exact decision
 * procedure using the same exported primitives (moveInfos,
 * newSearchContext, searchRoot — same shortcuts, same phase-budget
 * formula, same maxDepth 12) purely so the completed depth per expert
 * move can be recorded. If ai.ts changes its procedure, update
 * expertMove() here to match. Shortcut moves (single legal move, or an
 * immediate sixth ejection taken without searching) are counted
 * separately and excluded from the depth averages.
 *
 * Openings: twelve plies sampled uniformly from the legal moves with a
 * deterministic RNG; each opening is replayed with the engines' colours
 * reversed. Games are capped at 400 plies; unfinished games and
 * NAQLA-3-160-V1 draws both count as draws.
 *
 * This is a small sample (default 8 games), NOT Astra's 400-game gate.
 */
import { createAbalone, type AbaloneMove, type AbaloneState } from '../packages/games/abalone/state.ts';
import { applyAbalone, abaloneLegalMoves } from '../packages/games/abalone/rules.ts';
import { abaloneAI } from '../packages/games/abalone/ai.ts';
import { moveInfos } from '../packages/games/abalone/tactics.ts';
import { newSearchContext, searchRoot } from '../packages/games/abalone/search.ts';
import { isGameOver, type Player } from '../packages/core/src/game.ts';

const gamesWanted = Number(process.argv[2] ?? 8);
const MAX_PLIES = 400;
const GATE_SEED = 17012027;

type Phase = 'opening' | 'midgame' | 'endgame';

function phaseOf(state: AbaloneState): Phase {
  if (state.captured[0] >= 4 || state.captured[1] >= 4) return 'endgame';
  if (state.ply < 12 && state.captured[0] + state.captured[1] === 0) return 'opening';
  return 'midgame';
}

/**
 * Mirror of chooseAbaloneExpertMove(state, 'hard') with no options —
 * identical shortcuts and phase budgets — that also reports the
 * completed search depth (null for shortcut moves).
 */
function expertMove(state: AbaloneState): { move: AbaloneMove | null; depth: number | null; phase: Phase } {
  const phase = phaseOf(state);
  if (isGameOver(state)) return { move: null, depth: null, phase };
  const infos = moveInfos(state);
  if (!infos.length) return { move: null, depth: null, phase };
  if (infos.length === 1) return { move: infos[0].move, depth: null, phase };
  const win = infos.find((i) => i.next.winner === state.turn);
  if (win) return { move: win.move, depth: null, phase };
  const budgetMs = phase === 'endgame' ? 750 : phase === 'opening' ? 550 : 700;
  const ctx = newSearchContext(budgetMs, Date.now);
  const result = searchRoot(ctx, state, 12);
  return { move: result?.move ?? infos[0].move, depth: result?.depth ?? null, phase };
}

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

const depthStats: Record<Phase, { moves: number; depthSum: number }> = {
  opening: { moves: 0, depthSum: 0 },
  midgame: { moves: 0, depthSum: 0 },
  endgame: { moves: 0, depthSum: 0 },
};
let shortcutMoves = 0;

function playGame(
  expertPlays: Player,
  openingSeed: number,
  gameIndex: number,
): { winner: Player | null; plies: number } {
  let s = seededOpening(openingSeed);
  let plies = 0;
  while (s.winner === null && !s.drawReason && plies < MAX_PLIES) {
    if (s.turn === expertPlays) {
      const { move, depth, phase } = expertMove(s);
      if (!move) break;
      if (depth === null) shortcutMoves++;
      else {
        depthStats[phase].moves++;
        depthStats[phase].depthSum += depth;
      }
      s = applyAbalone(s, move);
    } else {
      const move = abaloneAI(s, 'hard', { budgetMs: 1400 });
      if (!move) break;
      s = applyAbalone(s, move);
    }
    plies++;
    if (plies % 50 === 0)
      console.error(`[game ${gameIndex + 1}/${gamesWanted}] ${plies} plies, ${Math.round((Date.now() - started) / 1000)}s elapsed`);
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
  const { winner, plies } = playGame(expertPlays, GATE_SEED + Math.floor(g / 2), g);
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
  console.error(
    `[game ${g + 1}/${gamesWanted}] done: winner=${winner === null ? 'draw' : winner === expertPlays ? 'expert' : 'generic'} plies=${plies} total=${Math.round((Date.now() - started) / 1000)}s`,
  );
}
const score = (expertWins + draws * 0.5) / gamesWanted;
const avgDepth = (p: Phase) =>
  depthStats[p].moves ? Math.round((depthStats[p].depthSum / depthStats[p].moves) * 100) / 100 : null;
console.log(
  JSON.stringify(
    {
      games: gamesWanted,
      budgets: 'expert production phases 550/700/750ms (no override) vs generic hard 1400ms',
      expertWins,
      genericWins,
      draws,
      expertScorePct: Math.round(score * 1000) / 10,
      asFirst,
      asSecond,
      avgPlies: Math.round((totalPlies / gamesWanted) * 10) / 10,
      elapsedSec: Math.round((Date.now() - started) / 100) / 10,
      expertDepth: {
        opening: { searchedMoves: depthStats.opening.moves, avgCompletedDepth: avgDepth('opening') },
        midgame: { searchedMoves: depthStats.midgame.moves, avgCompletedDepth: avgDepth('midgame') },
        endgame: { searchedMoves: depthStats.endgame.moves, avgCompletedDepth: avgDepth('endgame') },
        shortcutMoves,
      },
    },
    null,
    2,
  ),
);
