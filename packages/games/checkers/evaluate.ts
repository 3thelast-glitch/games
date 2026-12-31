import { isGameOver, opponent, type Player } from '../../core/src/game.ts';
import type { CheckersState } from './state.ts';
import { capturableSquares, stepDestinations } from './tactics.ts';

/**
 * Static evaluation for the checkers expert (Astra design, 2026-12-30).
 * Man = 100. Scores are from `player`'s perspective. Terminal results are
 * handled by the search, not here; the only score shaping applied is the
 * anti-shuffle dampening after 60 quiet plies when ahead, so the expert
 * prefers progress over drifting into NAQLA's 40-move draw counter.
 */
export const WIN_SCORE = 1_000_000;

function isEndgame(state: CheckersState): boolean {
  let material = 0;
  for (const p of state.board) if (p) material += p.king ? 1.75 : 1;
  return material <= 8;
}

export function evaluateCheckers(state: CheckersState, player: Player): number {
  if (state.winner !== null) return state.winner === player ? WIN_SCORE : -WIN_SCORE;
  if (state.drawReason) return 0;
  const endgame = isEndgame(state);
  const foe = opponent(player);
  const risk: Record<number, Set<number>> = {
    [player]: capturableSquares(state, player),
    [foe]: capturableSquares(state, foe),
  };
  const mobility: Record<number, number> = { 0: 0, 1: 0 };
  const kingCount: Record<number, number> = { 0: 0, 1: 0 };
  let kingsOnly = true;
  let score = 0;
  for (let i = 0; i < 64; i++) {
    const p = state.board[i];
    if (!p) continue;
    const row = Math.floor(i / 8),
      col = i % 8;
    const sign = p.owner === player ? 1 : -1;
    mobility[p.owner] += stepDestinations(state, i).length;
    let v: number;
    if (p.king) {
      kingCount[p.owner]++;
      v = endgame ? 205 : 175;
      if (!stepDestinations(state, i).length) v -= 20; // trapped king
    } else {
      kingsOnly = false;
      v = 100;
      const advanced = p.owner === 0 ? Math.max(0, 5 - row) : Math.max(0, row - 2);
      v += advanced * 3;
      if (!endgame && row === (p.owner === 0 ? 7 : 0)) v += 6; // back-rank guard
      if (row >= 2 && row <= 5 && col >= 2 && col <= 5) v += 6; // centre
      const promoRow = p.owner === 0 ? 1 : 6;
      if (row === promoRow) {
        const fwd = p.owner === 0 ? -1 : 1;
        const canPromote = [-1, 1].some((dc) => {
          const c = col + dc;
          return c >= 0 && c <= 7 && state.board[(row + fwd) * 8 + c] === null;
        });
        if (canPromote) v += endgame ? 30 : 20; // safe promotion available
      }
      const behind = p.owner === 0 ? row + 1 : row - 1;
      const supported =
        behind >= 0 &&
        behind <= 7 &&
        [-1, 1].some((dc) => {
          const c = col + dc;
          return c >= 0 && c <= 7 && state.board[behind * 8 + c]?.owner === p.owner;
        });
      const inEnemyHalf = p.owner === 0 ? row <= 3 : row >= 4;
      if (supported && inEnemyHalf) v += 8; // supported advanced outpost
      if (!supported && !inEnemyHalf) v -= 5; // isolated unsupported man
    }
    // En prise: this piece could be captured by the enemy right now. The same
    // term, read from the other side, is the attacker's bonus — one term, no
    // double counting.
    if (risk[p.owner].has(i)) v -= p.king ? 18 : 10;
    score += sign * v;
  }
  // Mobility per side: +3 per destination (+5 in the endgame), capped at 24.
  const rate = endgame ? 5 : 3;
  score += Math.min(mobility[player] * rate, 24) - Math.min(mobility[foe] * rate, 24);
  // Opposition in pure king endgames with equal kings: the side NOT to move
  // usually holds it.
  if (endgame && kingsOnly && kingCount[0] === kingCount[1] && kingCount[0] > 0) {
    score += state.turn === player ? -12 : 12;
  }
  // Anti-shuffle dampening when ahead late in the quiet counter.
  if (state.quietTurns >= 60 && !isGameOver(state)) {
    const factor = 1 - Math.min(0.5, (state.quietTurns - 60) / 40);
    score = Math.round(score * factor);
  }
  return score;
}
