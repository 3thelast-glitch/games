import { opponent, type Player } from '../../core/src/game.ts';
import { morrisCount } from './rules.ts';
import type { MorrisState } from './state.ts';
import {
  MIDDLE_MIDPOINTS,
  OTHER_MIDPOINTS,
  actionCount,
  blockedMillCount,
  executableMillTargets,
  hasDoubleThreat,
  hasShuttle,
  immobilizedCount,
  millsIn,
  morrisPhase,
  movementDestinations,
  openMillLines,
  boardMask,
  type MorrisPhase,
} from './tactics.ts';
import { completeTurns } from './turns.ts';

/**
 * Phase-aware static evaluation for the Morris expert (Astra design,
 * 2026-12-31). Three profiles — placement, ordinary movement, and any
 * position involving flying — because the same feature is worth very
 * different amounts in each phase (an executable mill is +22 while placing
 * but +65 once flying starts). Scores are from `player`'s perspective.
 *
 * Capture-pending states are NEVER evaluated statically (Astra: the old
 * engine's ±100 pending bonus double-counts): the capture is completed
 * first and the resulting position is what gets scored.
 */
export const WIN_SCORE = 1_000_000;

interface Weights {
  material: number;
  mill: number;
  open: number;
  exec: number;
  blocked: number;
  double: number;
  shuttle: number;
  midMiddle: number;
  midOther: number;
  mobility: number;
  immobile: number;
  oneAction: number;
}

const WEIGHTS: Record<MorrisPhase, Weights> = {
  placement: {
    material: 100, mill: 14, open: 12, exec: 22, blocked: 8, double: 55,
    shuttle: 0, midMiddle: 7, midOther: 4, mobility: 0, immobile: 0, oneAction: 0,
  },
  movement: {
    material: 125, mill: 20, open: 8, exec: 32, blocked: 12, double: 85,
    shuttle: 130, midMiddle: 5, midOther: 3, mobility: 4, immobile: 14, oneAction: 45,
  },
  flying: {
    material: 160, mill: 8, open: 15, exec: 65, blocked: 18, double: 110,
    shuttle: 75, midMiddle: 1, midOther: 1, mobility: 4, immobile: 14, oneAction: 30,
  },
};

export function evaluateMorris(state: MorrisState, player: Player): number {
  if (state.winner !== null) return state.winner === player ? WIN_SCORE : -WIN_SCORE;
  if (state.drawReason) return 0;
  if (state.capturing) {
    // Complete the capture first, then evaluate the real position. The value
    // is the mover's best completion, mirrored for the other perspective.
    const turns = completeTurns(state);
    if (!turns.length) return 0;
    let best = -Infinity;
    for (const t of turns) best = Math.max(best, evaluateMorris(t.end, state.turn));
    return player === state.turn ? best : -best;
  }
  const phase = morrisPhase(state);
  const w = WEIGHTS[phase];
  const foe = opponent(player);
  const side = (p: Player) => {
    const mask = boardMask(state, p);
    return {
      material: morrisCount(state, p) + state.remaining[p],
      mills: millsIn(mask),
      open: openMillLines(state, p).length,
      exec: executableMillTargets(state, p).size,
      blocked: blockedMillCount(state, p),
      double: hasDoubleThreat(state, p) ? 1 : 0,
      shuttle: hasShuttle(state, p) ? 1 : 0,
      midMiddle: MIDDLE_MIDPOINTS.filter((i) => state.board[i] === p).length,
      midOther: OTHER_MIDPOINTS.filter((i) => state.board[i] === p).length,
      mobility: Math.min(movementDestinations(state, p).size * w.mobility, 12),
      immobile: immobilizedCount(state, p),
      foeOneAction: actionCount(state, opponent(p)) === 1 ? 1 : 0,
    };
  };
  const a = side(player),
    b = side(foe);
  let score =
    w.material * (a.material - b.material) +
    w.mill * (a.mills - b.mills) +
    w.open * (a.open - b.open) +
    w.exec * (a.exec - b.exec) +
    w.blocked * (a.blocked - b.blocked) +
    w.double * (a.double - b.double) +
    w.shuttle * (a.shuttle - b.shuttle) +
    w.midMiddle * (a.midMiddle - b.midMiddle) +
    w.midOther * (a.midOther - b.midOther) +
    (a.mobility - b.mobility) -
    w.immobile * (a.immobile - b.immobile) +
    w.oneAction * (a.foeOneAction - b.foeOneAction);
  // The only flying player gets a flexibility bonus; the immobilized-piece
  // penalty already spares the flying side (immobilizedCount returns 0).
  if (phase === 'flying') {
    const flyingA = morrisCount(state, player) === 3,
      flyingB = morrisCount(state, foe) === 3;
    if (flyingA !== flyingB) score += flyingA ? 20 : -20;
  }
  return score;
}
