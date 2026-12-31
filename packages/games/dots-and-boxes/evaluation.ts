import { isGameOver, opponent, type Player } from '../../core/src/game.ts';
import type { DotsAndBoxesState } from './state.ts';
import { analyzeBoard, type BoardAnalysis, type Component } from './chains.ts';
import { edgeBoxes, sideCounts, undrawnEdgeIds } from './geometry.ts';
import { solveComponents } from './endgame.ts';

/**
 * Positional evaluation (Astra design): an estimate of the FUTURE box
 * differential for a given player, in units of 100 per box. Banked scores
 * are excluded — the search recurrence accumulates claims itself.
 *
 * When the exact component solver applies, its value is returned with no
 * positional bonuses. Otherwise the Astra feature weights apply, phased by
 * the number of safe edges left: opening > 20, middlegame 6-20, late 0-5.
 */

export type DotsPhase = 'opening' | 'middlegame' | 'late' | 'exact';

interface Weights {
  threeSided: number;
  control: number;
  parity: number;
  potential: number;
  openChain: number;
  openLoop: number;
  concession: number;
}

const WEIGHTS: Record<Exclude<DotsPhase, 'exact'>, Weights> = {
  opening: { threeSided: 60, control: 15, parity: 8, potential: 3, openChain: 20, openLoop: 15, concession: 35 },
  middlegame: { threeSided: 80, control: 45, parity: 25, potential: 8, openChain: 65, openLoop: 45, concession: 65 },
  late: { threeSided: 95, control: 80, parity: 40, potential: 15, openChain: 100, openLoop: 75, concession: 90 },
};

export function dotsPhase(state: DotsAndBoxesState, analysis?: BoardAnalysis): DotsPhase {
  if (solveComponents(state)) return 'exact';
  const safe = (analysis ?? analyzeBoard(state)).safeEdges.length;
  return safe > 20 ? 'opening' : safe >= 6 ? 'middlegame' : 'late';
}

const longComponents = (analysis: BoardAnalysis): Component[] =>
  analysis.components.filter((c) => c.kind === 'chain' || c.kind === 'loop');

/**
 * Predict who controls the endgame (the player who will NOT be forced to
 * open the first long component). Two deterministic safe-edge continuations
 * are simulated — one always taking the lowest safe edge id, one the
 * highest; whoever runs out of safe moves must open, so the other player
 * controls. Returns the controller and whether both simulations agree.
 */
export function predictedController(
  state: DotsAndBoxesState,
): { controller: Player; confident: boolean } | null {
  if (!longComponents(analyzeBoard(state)).length) return null;
  const simulate = (pick: 'low' | 'high'): Player => {
    const side = sideCounts(state);
    const total = state.horizontalEdges.length + state.verticalEdges.length;
    const isDrawn = new Uint8Array(total);
    for (let id = 0; id < total; id++) {
      const move =
        id < state.horizontalEdges.length
          ? state.horizontalEdges[id]
          : state.verticalEdges[id - state.horizontalEdges.length];
      isDrawn[id] = move !== null ? 1 : 0;
    }
    let turn = state.turn;
    for (let guard = 0; guard < 200; guard++) {
      const safe: number[] = [];
      for (const id of undrawnEdgeIds(state)) {
        if (isDrawn[id]) continue;
        if (edgeBoxes(state, id).every((b) => side[b] <= 1)) safe.push(id);
      }
      if (!safe.length) return opponent(turn);
      const id = pick === 'low' ? safe[0] : safe[safe.length - 1];
      isDrawn[id] = 1;
      for (const b of edgeBoxes(state, id)) side[b]++;
      turn = opponent(turn);
    }
    return opponent(turn);
  };
  const low = simulate('low');
  const high = simulate('high');
  return { controller: low, confident: low === high };
}

/** Future box differential estimate (x100) for `player`. */
export function evaluateDots(state: DotsAndBoxesState, player: Player): number {
  if (isGameOver(state)) return 0;
  const solved = solveComponents(state);
  if (solved) return (state.turn === player ? solved.valueBoxes : -solved.valueBoxes) * 100;

  const analysis = analyzeBoard(state);
  const phase = dotsPhase(state, analysis);
  const w = WEIGHTS[phase === 'exact' ? 'late' : phase];
  const turn = state.turn;
  // Everything below is scored for the player to move, then signed.
  let value = 0;

  value += analysis.threeSided.length * w.threeSided;

  const longs = longComponents(analysis);
  if (longs.length) {
    const prediction = predictedController(state);
    if (prediction) {
      const controlSign = prediction.controller === turn ? 1 : -1;
      const scale = prediction.confident ? 1 : 0.5;
      value += controlSign * w.control * scale;
      const potentialBoxes = longs.reduce((sum, c) => sum + c.boxes.length, 0);
      value += controlSign * potentialBoxes * w.potential * scale;
    }
    // Long-chain parity: player 0 prefers an even count, player 1 odd.
    // Scored for the player to move: positive when the parity favours them.
    const chains = longs.filter((c) => c.kind === 'chain').length;
    if (chains > 0) {
      const favoursTurn = turn === 0 ? chains % 2 === 0 : chains % 2 === 1;
      value += favoursTurn ? w.parity : -w.parity;
    }
  }

  // Forced opening: no safe edge and nothing to claim — the player to move
  // must open a component and concedes the least-bad one. (A single-box
  // component opened this way is the isolated concession; a component is
  // never charged twice.)
  if (!analysis.safeEdges.length && analysis.sweepAvailable === 0 && analysis.components.length) {
    let penalty = Infinity;
    for (const component of analysis.components) {
      const cost =
        component.kind === 'chain'
          ? w.openChain
          : component.kind === 'loop'
            ? w.openLoop
            : w.concession;
      if (cost < penalty) penalty = cost;
    }
    if (penalty !== Infinity) value -= penalty;
  }

  return turn === player ? value : -value;
}
