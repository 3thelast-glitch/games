/**
 * Abalone expert DEPTH CHECKPOINT (Astra's developmental checkpoint,
 * 2027-01-01) — NOT the acceptance gate.
 *
 * Usage: node --import tsx scripts/checkpoint-abalone-depth.ts [quotaPerCategory]
 * Default quota: 100 midgame + 100 endgame positions.
 *
 * Checkpoint lines (Astra): midgame median completed depth >= 3 AND
 * >= 70% of midgame positions complete depth 3; endgame median >= 4
 * AND >= 60% complete depth 4. The expert is measured at its real
 * production phase budgets (550/700/750ms, no override) via the same
 * mirror of chooseAbaloneExpertMove used by
 * scripts/benchmark-abalone-prod.ts, so the completed depth per
 * position is the depth the shipped code reaches.
 *
 * Position set: DEVELOPMENTAL ONLY. Games are generated from seed
 * base 20270101 (deliberately distinct from the Astra gate seed
 * family 17012027 and from the production sample's 17012027..17012030):
 * 12 uniformly random opening plies, then generic-vs-generic play
 * (Hard, 30ms/move generation budget, 15% random-move injection for
 * diversity). Positions are harvested every 4 plies from ply 12,
 * classified by the engine's own phase definition (ai.ts: endgame =
 * either side has ejected 4+; opening = ply < 12 with no ejections;
 * else midgame), and kept only when the expert would actually search
 * (game not over, more than one legal move, no immediate sixth-
 * ejection win on the table — the shortcut cases where completed
 * depth is undefined). Harvesting stops when both quotas are filled
 * or the playout cap is reached; the actual n is reported.
 */
import { createAbalone, type AbaloneMove, type AbaloneState } from '../packages/games/abalone/state.ts';
import { applyAbalone, abaloneLegalMoves } from '../packages/games/abalone/rules.ts';
import { abaloneAI } from '../packages/games/abalone/ai.ts';
import { moveInfos } from '../packages/games/abalone/tactics.ts';
import { newSearchContext, searchRoot } from '../packages/games/abalone/search.ts';
import { isGameOver } from '../packages/core/src/game.ts';

const QUOTA = Number(process.argv[2] ?? 100);
const MAX_PLAYOUTS = 60;
const DEV_SEED_BASE = 20270101;

type Phase = 'opening' | 'midgame' | 'endgame';

function phaseOf(state: AbaloneState): Phase {
  if (state.captured[0] >= 4 || state.captured[1] >= 4) return 'endgame';
  if (state.ply < 12 && state.captured[0] + state.captured[1] === 0) return 'opening';
  return 'midgame';
}

/** Mirror of chooseAbaloneExpertMove(state, 'hard') — see benchmark-abalone-prod.ts. */
function expertDepth(state: AbaloneState): number | null {
  if (isGameOver(state)) return null;
  const infos = moveInfos(state);
  if (infos.length <= 1) return null;
  if (infos.some((i) => i.next.winner === state.turn)) return null;
  const phase = phaseOf(state);
  const budgetMs = phase === 'endgame' ? 750 : phase === 'opening' ? 550 : 700;
  const ctx = newSearchContext(budgetMs, Date.now);
  const result = searchRoot(ctx, state, 12);
  return result?.depth ?? null;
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

function searchable(state: AbaloneState): boolean {
  if (isGameOver(state)) return false;
  const infos = moveInfos(state);
  return infos.length > 1 && !infos.some((i) => i.next.winner === state.turn);
}

const collected: Record<'midgame' | 'endgame', AbaloneState[]> = { midgame: [], endgame: [] };
const started = Date.now();
let playouts = 0;
while (
  (collected.midgame.length < QUOTA || collected.endgame.length < QUOTA) &&
  playouts < MAX_PLAYOUTS
) {
  const rand = rng(DEV_SEED_BASE + playouts);
  playouts++;
  let s = createAbalone();
  // 12 uniformly random opening plies.
  for (let k = 0; k < 12; k++) {
    const moves = abaloneLegalMoves(s);
    if (!moves.length || s.winner !== null || s.drawReason) break;
    s = applyAbalone(s, moves[Math.floor(rand() * moves.length)]);
  }
  // Generic-vs-generic continuation; harvest every 4 plies.
  for (let ply = 0; ply < 400 && s.winner === null && !s.drawReason; ply++) {
    if (ply % 4 === 0 && searchable(s)) {
      const phase = phaseOf(s);
      if (phase !== 'opening' && collected[phase].length < QUOTA) collected[phase].push(s);
      if (collected.midgame.length >= QUOTA && collected.endgame.length >= QUOTA) break;
    }
    const moves = abaloneLegalMoves(s);
    if (!moves.length) break;
    let move: AbaloneMove | null;
    if (rand() < 0.15) move = moves[Math.floor(rand() * moves.length)];
    else move = abaloneAI(s, 'hard', { budgetMs: 30, random: rand });
    if (!move) break;
    s = applyAbalone(s, move);
  }
  console.error(
    `[playout ${playouts}] midgame=${collected.midgame.length} endgame=${collected.endgame.length} ${Math.round((Date.now() - started) / 1000)}s`,
  );
}

function measure(positions: AbaloneState[], threshold: number) {
  const depths: number[] = [];
  for (const p of positions) {
    const d = expertDepth(p);
    if (d !== null) depths.push(d);
  }
  depths.sort((a, b) => a - b);
  const n = depths.length;
  const median = n === 0 ? null : n % 2 === 1 ? depths[(n - 1) / 2] : (depths[n / 2 - 1] + depths[n / 2]) / 2;
  const atOrAbove = depths.filter((d) => d >= threshold).length;
  return {
    positions: positions.length,
    measured: n,
    medianCompletedDepth: median,
    pctCompletingThreshold: n === 0 ? null : Math.round((atOrAbove / n) * 1000) / 10,
    threshold,
    meanCompletedDepth: n === 0 ? null : Math.round((depths.reduce((a, b) => a + b, 0) / n) * 100) / 100,
  };
}

const mid = measure(collected.midgame, 3);
const end = measure(collected.endgame, 4);
console.log(
  JSON.stringify(
    {
      checkpoint: 'Astra developmental depth checkpoint (not the acceptance gate)',
      seedBase: DEV_SEED_BASE,
      playouts,
      elapsedSec: Math.round((Date.now() - started) / 100) / 10,
      midgame: {
        ...mid,
        pass: mid.medianCompletedDepth !== null && mid.medianCompletedDepth >= 3 && (mid.pctCompletingThreshold ?? 0) >= 70,
        requirement: 'median >= 3 AND >= 70% complete depth 3',
      },
      endgame: {
        ...end,
        pass: end.medianCompletedDepth !== null && end.medianCompletedDepth >= 4 && (end.pctCompletingThreshold ?? 0) >= 60,
        requirement: 'median >= 4 AND >= 60% complete depth 4',
      },
    },
    null,
    2,
  ),
);
