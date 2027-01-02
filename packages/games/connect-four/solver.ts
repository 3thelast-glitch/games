/**
 * Independent perfect-play solver for Connect Four — OFFLINE CERTIFICATION
 * ONLY. This module is a development/test harness (Astra ruling §1): it is
 * never imported by the worker, the UI, or any shipped game code, and must
 * never be used to choose moves in production.
 *
 * Independence from the production Hard engine is by construction: this
 * solver was written separately, uses a negamax formulation with exact
 * game-theoretic scores (the production engine is a root-perspective
 * minimax with heuristic leaves), a hash-indexed typed-array table with
 * packed keys, and null-window iterative deepening. The two implementations
 * share no search code; they cross-validate each other on the frozen corpus.
 *
 * Bitboard layout (classic): bit `column * 7 + height` with height 0 at the
 * bottom and a sentinel bit at height 6 of every column.
 */
import { applyConnectFour } from './rules.ts';
import { createConnectFour, type ConnectFourState } from './state.ts';

export type SolvedOutcome = 'win' | 'draw' | 'loss';
export interface SolvedPosition {
  /** Exact game-theoretic outcome for the side to move. */
  outcome: SolvedOutcome;
  /** Exact outcome of every legal move, keyed by column. */
  moves: Record<number, { outcome: SolvedOutcome }>;
  /** Columns that preserve the best achievable outcome. */
  optimalColumns: number[];
  nodes: number;
}

const CENTER_OUT = [3, 2, 4, 1, 5, 0, 6];
const BOTTOM = CENTER_OUT.reduce((acc, c) => acc | (1n << BigInt(c * 7)), 0n);
const BOARD_MASK = (() => {
  let mask = 0n;
  for (let c = 0; c < 7; c++) mask |= 0x3fn << BigInt(c * 7);
  return mask;
})();

function hasWon(board: bigint): boolean {
  for (const shift of [1n, 7n, 6n, 8n]) {
    const m = board & (board >> shift);
    if (m & (m >> (2n * shift))) return true;
  }
  return false;
}

const TT_SIZE = 1 << 21;
const ttKeyLow = new Uint32Array(TT_SIZE);
const ttKeyHigh = new Uint32Array(TT_SIZE);
const ttData = new Int32Array(TT_SIZE); // packed: score+64 | flag<<8 | depth<<16 ... see pack()
const FLAG_EXACT = 0,
  FLAG_LOWER = 1,
  FLAG_UPPER = 2;
const pack = (score: number, flag: number, depth: number) =>
  (score + 64) | (flag << 8) | (depth << 16) | 0x40000000;
const unpackScore = (v: number) => (v & 0xff) - 64;
const unpackFlag = (v: number) => (v >> 8) & 0x3;
const unpackDepth = (v: number) => (v >> 16) & 0x3f;

export class ConnectFourSolver {
  private pos = 0n; // discs of the player to move
  private mask = 0n; // all discs
  private heights = new Int8Array(7);
  private movesPlayed = 0;
  nodes = 0;
  private deadline = Infinity;
  aborted = false;

  constructor(private maxNodes = 400_000_000) {}

  private load(state: ConnectFourState) {
    this.pos = 0n;
    this.mask = 0n;
    this.heights = new Int8Array(7);
    this.movesPlayed = state.ply;
    for (let cell = 0; cell < 42; cell++) {
      const owner = state.board[cell];
      if (owner === null) continue;
      const column = cell % 7,
        height = 5 - Math.floor(cell / 7);
      const bit = 1n << BigInt(column * 7 + height);
      this.mask |= bit;
      if (owner === state.turn) this.pos |= bit;
      this.heights[column]++;
    }
  }

  private canPlay(column: number): boolean {
    return this.heights[column] < 6;
  }

  /** Exact negamax with alpha-beta; score in [-21..21]-style Pons units:
   *  >0 side to move wins, magnitude shrinks with distance to the win. */
  private negamax(alpha: number, beta: number): number {
    if (++this.nodes > this.maxNodes || ((this.nodes & 0x3fff) === 0 && Date.now() > this.deadline))
      throw ABORT;
    const empties = 42 - this.movesPlayed;
    if (empties === 0) return 0;
    // Upper bound: cannot win before the next move.
    const maxPossible = (empties + 1) >> 1;
    if (beta > maxPossible) {
      beta = maxPossible;
      if (alpha >= beta) return beta;
    }
    const minPossible = -(empties >> 1);
    if (alpha < minPossible) {
      alpha = minPossible;
      if (alpha >= beta) return alpha;
    }
    const key = this.pos + this.mask + BOTTOM;
    const index = Number((key * 0x9e3779b97f4a7c15n) >> 43n) & (TT_SIZE - 1);
    const low = Number(key & 0xffffffffn),
      high = Number(key >> 32n);
    const stored = ttData[index];
    if (stored !== 0 && ttKeyLow[index] === low && ttKeyHigh[index] === high) {
      const depth = unpackDepth(stored);
      if (depth >= empties) {
        const score = unpackScore(stored),
          flag = unpackFlag(stored);
        if (flag === FLAG_EXACT) return score;
        if (flag === FLAG_LOWER) alpha = Math.max(alpha, score);
        else beta = Math.min(beta, score);
        if (alpha >= beta) return score;
      }
    }
    const alphaStart = alpha;
    // Immediate winning move?
    for (const column of CENTER_OUT) {
      if (!this.canPlay(column)) continue;
      const bit = 1n << BigInt(column * 7 + this.heights[column]);
      if (hasWon(this.pos | bit)) {
        const score = (empties + 1) >> 1; // win on this move: best possible
        this.store(index, low, high, score, FLAG_EXACT, empties);
        return score;
      }
    }
    // Opponent's immediate winning columns: with two or more, every reply
    // loses on the next ply; with exactly one, only the block can do better.
    const opponent = this.mask ^ this.pos;
    let blockColumn = -1,
      threats = 0;
    for (const column of CENTER_OUT) {
      if (!this.canPlay(column)) continue;
      const bit = 1n << BigInt(column * 7 + this.heights[column]);
      if (hasWon(opponent | bit)) {
        threats++;
        blockColumn = column;
      }
    }
    if (threats >= 2) {
      const score = -(empties >> 1);
      this.store(index, low, high, score, FLAG_EXACT, empties);
      return score;
    }
    let best = -Infinity;
    for (const column of CENTER_OUT) {
      if (threats === 1 && column !== blockColumn) continue;
      if (!this.canPlay(column)) continue;
      const savedPos = this.pos,
        savedMask = this.mask;
      const bit = 1n << BigInt(column * 7 + this.heights[column]);
      this.mask |= bit;
      this.pos = savedMask ^ savedPos; // opponent's discs become side-to-move discs... see note
      // Correct perspective switch: new side-to-move discs = old mask ^ old pos
      // (the discs that were NOT the mover's), which is exactly savedMask^savedPos.
      this.heights[column]++;
      this.movesPlayed++;
      const value = -this.negamax(-beta, -alpha);
      this.pos = savedPos;
      this.mask = savedMask;
      this.heights[column]--;
      this.movesPlayed--;
      if (value > best) best = value;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    this.store(
      index,
      low,
      high,
      best,
      best <= alphaStart ? FLAG_UPPER : best >= beta ? FLAG_LOWER : FLAG_EXACT,
      empties,
    );
    return best;
  }

  private store(index: number, low: number, high: number, score: number, flag: number, depth: number) {
    ttKeyLow[index] = low;
    ttKeyHigh[index] = high;
    ttData[index] = pack(score, flag, depth);
  }

  /**
   * Solve a non-terminal position exactly via null-window iterative
   * deepening on the game-theoretic score. Throws on timeout/node cap;
   * partial results are never returned as proofs.
   */
  solve(state: ConnectFourState, timeMs = 60_000): SolvedPosition {
    if (state.winner !== null || state.drawReason) throw new Error('solver: terminal position');
    this.load(state);
    this.nodes = 0;
    this.aborted = false;
    this.deadline = Date.now() + timeMs;
    try {
      const moves: SolvedPosition['moves'] = {};
      let best: SolvedOutcome = 'loss';
      for (const column of CENTER_OUT) {
        if (!this.canPlay(column)) continue;
        const child = applyConnectFour(state, { column });
        let outcome: SolvedOutcome;
        if (child.winner === state.turn) outcome = 'win';
        else if (child.drawReason) outcome = 'draw';
        else {
          const saved = this.savePosition();
          this.applyBitMove(column);
          const score = this.solveScore();
          this.restorePosition(saved);
          outcome = score < 0 ? 'win' : score > 0 ? 'loss' : 'draw';
        }
        moves[column] = { outcome };
        if (outcome === 'win') best = 'win';
        else if (outcome === 'draw' && best === 'loss') best = 'draw';
      }
      const optimalColumns = Object.keys(moves)
        .map(Number)
        .filter((column) => moves[column].outcome === best)
        .sort((a, b) => CENTER_OUT.indexOf(a) - CENTER_OUT.indexOf(b));
      return { outcome: best, moves, optimalColumns, nodes: this.nodes };
    } catch (error) {
      if (error === ABORT) this.aborted = true;
      throw error;
    }
  }

  private savePosition() {
    return { pos: this.pos, mask: this.mask, heights: Int8Array.from(this.heights), movesPlayed: this.movesPlayed };
  }
  private restorePosition(saved: ReturnType<ConnectFourSolver['savePosition']>) {
    this.pos = saved.pos;
    this.mask = saved.mask;
    this.heights = saved.heights;
    this.movesPlayed = saved.movesPlayed;
  }
  private applyBitMove(column: number) {
    const bit = 1n << BigInt(column * 7 + this.heights[column]);
    const opponentDiscs = this.mask ^ this.pos;
    this.mask |= bit;
    this.pos = opponentDiscs;
    this.heights[column]++;
    this.movesPlayed++;
  }

  /** Exact score for the side to move in the currently loaded position. */
  private solveScore(): number {
    const empties = 42 - this.movesPlayed;
    let min = -(empties >> 1),
      max = (empties + 1) >> 1;
    // Null-window iterative deepening (Pons): narrow the [min, max] window
    // with median probes until it collapses onto the exact score.
    while (min < max) {
      const median = min + ((max - min) >> 1);
      const value = this.negamax(median, median + 1);
      if (value <= median) max = value;
      else min = value;
    }
    return min;
  }
}

const ABORT = Symbol('solver-abort');

export function solveConnectFour(state: ConnectFourState, timeMs = 60_000): SolvedPosition {
  return new ConnectFourSolver().solve(state, timeMs);
}

export { createConnectFour };
