/**
 * Abalone expert DEVELOPMENTAL 40-game strength test (Astra's
 * recommended intermediate test, 2027-01-01) — NOT the acceptance gate.
 *
 * Usage: node --import tsx scripts/benchmark-abalone-dev40.ts
 *
 * 20 paired openings, each played with colours reversed = 40 games.
 * The openings are DEVELOPMENTAL: seed base 777001 (openings use seeds
 * 777001..777020), deliberately distinct from the production sample's
 * seeds (17012027..17012030) and from the frozen acceptance set's
 * seed family (17012027). Openings are 12 uniformly random plies, the
 * same construction as the other Abalone harnesses.
 *
 * The expert plays at its real production phase budgets (550/700/750ms,
 * no override, via the mirror of chooseAbaloneExpertMove from
 * benchmark-abalone-prod.ts); the generic Hard AI gets 1400ms. Games
 * are capped at 400 plies; unfinished games and NAQLA-3-160-V1 draws
 * count as draws.
 *
 * Astra's bands on the expert's RAW WIN count: >= 22 wins → proceed
 * to the full 400-game acceptance run; 17–21 wins → investigate depth
 * and losing positions; <= 16 wins → stop escalation and diagnose
 * strength.
 */
import { createAbalone, type AbaloneMove, type AbaloneState } from '../packages/games/abalone/state.ts';
import { applyAbalone, abaloneLegalMoves } from '../packages/games/abalone/rules.ts';
import { abaloneAI } from '../packages/games/abalone/ai.ts';
import { moveInfos } from '../packages/games/abalone/tactics.ts';
import { newSearchContext, searchRoot } from '../packages/games/abalone/search.ts';
import { isGameOver, type Player } from '../packages/core/src/game.ts';

const OPENINGS = 20;
const GAMES = OPENINGS * 2;
const MAX_PLIES = 400;
const DEV_SEED_BASE = 777001;

type Phase = 'opening' | 'midgame' | 'endgame';

function phaseOf(state: AbaloneState): Phase {
  if (state.captured[0] >= 4 || state.captured[1] >= 4) return 'endgame';
  if (state.ply < 12 && state.captured[0] + state.captured[1] === 0) return 'opening';
  return 'midgame';
}

/** Mirror of chooseAbaloneExpertMove(state, 'hard') with no options — see benchmark-abalone-prod.ts. */
function expertMove(state: AbaloneState): AbaloneMove | null {
  if (isGameOver(state)) return null;
  const infos = moveInfos(state);
  if (!infos.length) return null;
  if (infos.length === 1) return infos[0].move;
  const win = infos.find((i) => i.next.winner === state.turn);
  if (win) return win.move;
  const phase = phaseOf(state);
  const budgetMs = phase === 'endgame' ? 750 : phase === 'opening' ? 550 : 700;
  const ctx = newSearchContext(budgetMs, Date.now);
  const result = searchRoot(ctx, state, 12);
  return result?.move ?? infos[0].move;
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

function playGame(
  expertPlays: Player,
  openingSeed: number,
  gameIndex: number,
): { winner: Player | null; plies: number } {
  let s = seededOpening(openingSeed);
  let plies = 0;
  while (s.winner === null && !s.drawReason && plies < MAX_PLIES) {
    const move =
      s.turn === expertPlays ? expertMove(s) : abaloneAI(s, 'hard', { budgetMs: 1400 });
    if (!move) break;
    s = applyAbalone(s, move);
    plies++;
    if (plies % 50 === 0)
      console.error(`[game ${gameIndex + 1}/${GAMES}] ${plies} plies, ${Math.round((Date.now() - started) / 1000)}s elapsed`);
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
for (let g = 0; g < GAMES; g++) {
  const expertPlays = (g % 2 === 0 ? 0 : 1) as Player;
  const { winner, plies } = playGame(expertPlays, DEV_SEED_BASE + Math.floor(g / 2), g);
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
    `[game ${g + 1}/${GAMES}] done: winner=${winner === null ? 'draw' : winner === expertPlays ? 'expert' : 'generic'} plies=${plies} total=${Math.round((Date.now() - started) / 1000)}s`,
  );
}
const score = (expertWins + draws * 0.5) / GAMES;
console.log(
  JSON.stringify(
    {
      test: 'Astra developmental 40-game strength test (not the acceptance gate)',
      games: GAMES,
      openings: OPENINGS,
      seedBase: DEV_SEED_BASE,
      budgets: 'expert production phases 550/700/750ms (no override) vs generic hard 1400ms',
      expertWins,
      genericWins,
      draws,
      expertScorePct: Math.round(score * 1000) / 10,
      asFirst,
      asSecond,
      avgPlies: Math.round((totalPlies / GAMES) * 10) / 10,
      elapsedSec: Math.round((Date.now() - started) / 100) / 10,
      astraBand:
        expertWins >= 22
          ? '>=22 wins: proceed to full acceptance run'
          : expertWins >= 17
            ? '17-21 wins: investigate depth and losing positions'
            : '<=16 wins: stop escalation and diagnose strength',
    },
    null,
    2,
  ),
);
