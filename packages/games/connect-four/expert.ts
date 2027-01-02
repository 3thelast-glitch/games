import type { AIOptions } from '../../core/src/ai.ts';
import type { Difficulty, Player } from '../../core/src/game.ts';
import { opponent } from '../../core/src/game.ts';
import { applyConnectFour, connectFourEngine } from './rules.ts';
import type { ConnectFourMove, ConnectFourState } from './state.ts';

const WIN_SCORE = 1_000_000;
const WINDOW_WEIGHTS = [0, 1, 10, 100, WIN_SCORE] as const;
const DIRECTIONS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
] as const;

/** Legacy heuristic: center control and all unblocked four-cell windows. */
function scorePosition(state: ConnectFourState, player: Player): number {
  const other = opponent(player);
  let score = 0;
  for (let row = 0; row < 6; row++)
    if (state.board[row * 7 + 3] === player) score += 5;
    else if (state.board[row * 7 + 3] === other) score -= 5;

  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 7; col++) {
      for (const [dr, dc] of DIRECTIONS) {
        const endRow = row + dr * 3;
        const endCol = col + dc * 3;
        if (endRow < 0 || endRow >= 6 || endCol < 0 || endCol >= 7) continue;
        let own = 0;
        let enemy = 0;
        for (let distance = 0; distance < 4; distance++) {
          const cell = state.board[(row + dr * distance) * 7 + col + dc * distance];
          if (cell === player) own++;
          else if (cell === other) enemy++;
        }
        if (own === 0) score -= WINDOW_WEIGHTS[enemy] * (enemy === 3 ? 2 : 1);
        else if (enemy === 0) score += WINDOW_WEIGHTS[own];
      }
    }
  }
  return score;
}

function immediateWin(state: ConnectFourState, player: Player): ConnectFourMove | null {
  // Re-evaluating a hypothetical next turn is safe: Connect Four has no hidden state.
  const position = state.turn === player ? state : { ...state, turn: player };
  for (const move of connectFourEngine.legalMoves(position))
    if (applyConnectFour(position, move).winner === player) return move;
  return null;
}

/**
 * Legacy engine, preserved verbatim for Easy and Medium, whose behaviour the
 * advisor round ruled must not change. Hard uses the rebuilt engine below.
 */
function chooseLegacyMove(
  state: ConnectFourState,
  difficulty: Difficulty,
  options: AIOptions = {},
): ConnectFourMove | null {
  if (state.winner !== null || state.drawReason) return null;
  const available = connectFourEngine.legalMoves(state);
  if (!available.length) return null;
  if (difficulty === 'easy') {
    const rand = options.random ?? Math.random;
    const sample = Math.max(0, Math.min(0.999999, rand()));
    return available[Math.floor(sample * available.length)];
  }

  // Both Medium and Hard recognize wins and single-move losses.
  const win = immediateWin(state, state.turn);
  if (win) return win;
  const threat = immediateWin(state, opponent(state.turn));
  if (threat && available.some((move) => move.column === threat.column))
    return { column: threat.column };

  const root = state.turn;
  const maxDepth = difficulty === 'hard' ? 6 : 3;
  const now = options.now ?? Date.now;
  const deadline = now() + (options.budgetMs ?? (difficulty === 'hard' ? 1350 : 320));
  let nodes = 0;
  const TIMEOUT = Symbol('ai-timeout');
  const evaluate = (position: ConnectFourState): number => {
    if (position.winner !== null)
      return position.winner === root ? WIN_SCORE - position.ply : -WIN_SCORE + position.ply;
    if (position.drawReason) return 0;
    return scorePosition(position, root);
  };

  function search(position: ConnectFourState, depth: number, alpha: number, beta: number): number {
    if ((++nodes & 63) === 0 && now() >= deadline) throw TIMEOUT;
    if (depth === 0 || position.winner !== null || position.drawReason) return evaluate(position);
    const maximize = position.turn === root;
    let best = maximize ? -Infinity : Infinity;
    const moves = connectFourEngine.legalMoves(position);
    if (!moves.length) return evaluate(position);
    for (const move of moves) {
      const next = applyConnectFour(position, move);
      const value = search(next, depth - 1, alpha, beta);
      best = maximize ? Math.max(best, value) : Math.min(best, value);
      if (maximize) alpha = Math.max(alpha, best);
      else beta = Math.min(beta, best);
      if (alpha >= beta) break;
    }
    return best;
  }

  // Center-first legal move order is deliberately stable, even when the time budget is tight.
  let bestMove = available[0];
  let bestFallback = -Infinity;
  for (const move of available) {
    const value = evaluate(applyConnectFour(state, move));
    if (value > bestFallback) {
      bestMove = move;
      bestFallback = value;
    }
  }

  // Only commit a completed iterative-deepening pass; a timeout keeps a valid move.
  for (let depth = 2; depth <= maxDepth; depth++) {
    if (now() >= deadline) break;
    let iterationBest = bestMove;
    let iterationScore = -Infinity;
    try {
      for (const move of available) {
        if (now() >= deadline) throw TIMEOUT;
        const value = search(applyConnectFour(state, move), depth - 1, iterationScore, Infinity);
        if (value > iterationScore) {
          iterationBest = move;
          iterationScore = value;
        }
      }
      bestMove = iterationBest;
    } catch (error) {
      if (error !== TIMEOUT) throw error;
      break;
    }
  }
  return bestMove;
}

// ---------------------------------------------------------------------------
// Rebuilt Hard engine (Astra ruling): 49-bit sentinel bitboard, iterative
// deepening alpha-beta (root-perspective minimax), 262,144-entry typed-array
// transposition table with horizontal-symmetry keys and per-search
// generations, gravity-aware evaluation, and exact terminal solving when
// ten or fewer cells remain empty.
// ---------------------------------------------------------------------------

const CENTER_OUT = [3, 2, 4, 1, 5, 0, 6] as const;
const BOTTOM_BITS = CENTER_OUT.reduce((acc, c) => acc | (1n << BigInt(c * 7)), 0n);
/** Support-distance discount for three-disc windows (Astra ruling §3). */
const SUPPORT_DISCOUNT = [100, 25, 6, 2, 1, 1] as const;
const SMALL_WEIGHTS = [0, 1, 10] as const;
const HARD_INTERNAL_DEADLINE_MS = 1200;
const EXACT_EMPTY_LIMIT = 10;

const WINDOWS: number[][] = (() => {
  const windows: number[][] = [];
  for (let row = 0; row < 6; row++)
    for (let col = 0; col < 7; col++)
      for (const [dr, dc] of DIRECTIONS) {
        const endRow = row + dr * 3,
          endCol = col + dc * 3;
        if (endRow < 0 || endRow >= 6 || endCol < 0 || endCol >= 7) continue;
        windows.push(
          Array.from({ length: 4 }, (_, k) => (row + dr * k) * 7 + col + dc * k),
        );
      }
  return windows;
})();

function discsWon(discs: bigint): boolean {
  for (const shift of [1n, 7n, 6n, 8n]) {
    const m = discs & (discs >> shift);
    if (m & (m >> (2n * shift))) return true;
  }
  return false;
}

class SearchBoard {
  heights = new Int8Array(7);
  discs: [bigint, bigint] = [0n, 0n];
  cells = new Int8Array(42).fill(-1);
  ply = 0;
  turn: Player = 0;

  static from(state: ConnectFourState): SearchBoard {
    const board = new SearchBoard();
    board.ply = state.ply;
    board.turn = state.turn;
    for (let cell = 0; cell < 42; cell++) {
      const owner = state.board[cell];
      if (owner === null) continue;
      const column = cell % 7,
        height = 5 - Math.floor(cell / 7);
      board.discs[owner] |= 1n << BigInt(column * 7 + height);
      board.cells[cell] = owner;
      board.heights[column]++;
    }
    return board;
  }
  get mask(): bigint {
    return this.discs[0] | this.discs[1];
  }
  playable(column: number): boolean {
    return this.heights[column] < 6;
  }
  make(column: number) {
    const height = this.heights[column];
    this.discs[this.turn] |= 1n << BigInt(column * 7 + height);
    this.cells[(5 - height) * 7 + column] = this.turn;
    this.heights[column]++;
    this.ply++;
    this.turn = opponent(this.turn);
  }
  unmake(column: number) {
    this.turn = opponent(this.turn);
    this.ply--;
    const height = --this.heights[column];
    this.discs[this.turn] &= ~(1n << BigInt(column * 7 + height));
    this.cells[(5 - height) * 7 + column] = -1;
  }
  /** Columns where `player` completes four by dropping into the landing cell. */
  winningColumns(player: Player): number[] {
    const result: number[] = [];
    for (const column of CENTER_OUT) {
      if (!this.playable(column)) continue;
      const bit = 1n << BigInt(column * 7 + this.heights[column]);
      if (discsWon(this.discs[player] | bit)) result.push(column);
    }
    return result;
  }
  key(): bigint {
    return this.discs[this.turn] + this.mask + BOTTOM_BITS;
  }
  mirrorKey(): bigint {
    const mirror = (discs: bigint): bigint => {
      let out = 0n;
      for (let c = 0; c < 7; c++)
        out |= ((discs >> BigInt(c * 7)) & 0x7fn) << BigInt((6 - c) * 7);
      return out;
    };
    return mirror(this.discs[this.turn]) + mirror(this.mask) + BOTTOM_BITS;
  }
}

/** Gravity-aware evaluation from `root`'s perspective (Astra ruling §3). */
function evaluateBoard(board: SearchBoard, root: Player): number {
  const other = opponent(root);
  let score = 0;
  for (let row = 0; row < 6; row++) {
    const center = board.cells[row * 7 + 3];
    if (center === root) score += 5;
    else if (center === other) score -= 5;
  }
  for (const window of WINDOWS) {
    let own = 0,
      enemy = 0,
      empty = -1;
    for (const cell of window) {
      const value = board.cells[cell];
      if (value === root) own++;
      else if (value === other) enemy++;
      else empty = cell;
    }
    if (own !== 0 && enemy !== 0) continue;
    if (own === 3) {
      // Support distance: empty cells strictly below the completing cell.
      const column = empty % 7,
        row = Math.floor(empty / 7);
      let below = 0;
      for (let r = row + 1; r < 6; r++) if (board.cells[r * 7 + column] === -1) below++;
      score += SUPPORT_DISCOUNT[Math.min(below, 5)];
    } else if (enemy === 3) {
      const column = empty % 7,
        row = Math.floor(empty / 7);
      let below = 0;
      for (let r = row + 1; r < 6; r++) if (board.cells[r * 7 + column] === -1) below++;
      score -= 2 * SUPPORT_DISCOUNT[Math.min(below, 5)];
    } else if (own > 0) score += SMALL_WEIGHTS[own];
    else if (enemy > 0) score -= SMALL_WEIGHTS[enemy];
  }
  return score;
}

// Transposition table: 262,144 entries (Astra ruling §1). Scores are
// root-perspective, so entries carry a per-search generation stamp and are
// never reused across searches (a fresh worker serves each turn anyway).
const TT_SIZE = 262_144;
const ttKeyLow = new Uint32Array(TT_SIZE);
const ttKeyHigh = new Uint32Array(TT_SIZE);
const ttDepth = new Int16Array(TT_SIZE);
const ttFlag = new Uint8Array(TT_SIZE); // 0 exact, 1 lower, 2 upper
const ttScore = new Int32Array(TT_SIZE);
const ttMove = new Int8Array(TT_SIZE);
const ttGen = new Uint16Array(TT_SIZE);
let ttGeneration = 0;
const FLAG_EXACT = 0,
  FLAG_LOWER = 1,
  FLAG_UPPER = 2;

export interface HardMoveDetail {
  move: ConnectFourMove;
  /** True when the returned move comes from a completed exact solve. */
  solvedExact: boolean;
  /** Deepest fully completed iterative-deepening depth. */
  completedDepth: number;
  nodes: number;
}

export function chooseConnectFourHardMoveDetailed(
  state: ConnectFourState,
  options: AIOptions = {},
): HardMoveDetail | null {
  if (state.winner !== null || state.drawReason) return null;
  const available = connectFourEngine.legalMoves(state);
  if (!available.length) return null;

  // Tactical shortcuts first: they hold even under a near-zero budget.
  const win = immediateWin(state, state.turn);
  if (win) return { move: win, solvedExact: true, completedDepth: 1, nodes: 0 };
  const threat = immediateWin(state, opponent(state.turn));
  if (threat && available.some((move) => move.column === threat.column))
    return {
      move: { column: threat.column },
      solvedExact: false,
      completedDepth: 1,
      nodes: 0,
    };

  const root = state.turn;
  const now = options.now ?? Date.now;
  const budget = options.budgetMs ?? HARD_INTERNAL_DEADLINE_MS;
  const deadline = now() + budget;
  const TIMEOUT = Symbol('hard-timeout');
  const board = SearchBoard.from(state);
  const empties = 42 - board.ply;
  ttGeneration = (ttGeneration + 1) & 0xffff;
  if (ttGeneration === 0) ttGen.fill(0);
  const generation = ttGeneration;
  let nodes = 0;

  const terminalScore = (): number | null => {
    if (discsWon(board.discs[opponent(board.turn)]))
      return opponent(board.turn) === root ? WIN_SCORE - board.ply : -WIN_SCORE + board.ply;
    if (board.ply === 42) return 0;
    return null;
  };

  function orderColumns(ttBest: number): number[] {
    const me = board.turn,
      foe = opponent(me);
    const myWins = board.winningColumns(me);
    if (myWins.length) return [myWins[0]]; // an immediate win ends the game
    const foeWins = new Set(board.winningColumns(foe));
    const info = new Map<number, { safe: boolean; creates: boolean }>();
    let anySafe = false;
    for (const column of CENTER_OUT) {
      if (!board.playable(column)) continue;
      board.make(column);
      const safe = board.winningColumns(foe).length === 0;
      const creates = board.winningColumns(me).length > 0;
      board.unmake(column);
      info.set(column, { safe, creates });
      if (safe) anySafe = true;
    }
    const ordered: number[] = [];
    const push = (column: number) => {
      if (info.has(column) && !ordered.includes(column)) ordered.push(column);
    };
    for (const column of CENTER_OUT) if (foeWins.has(column)) push(column); // blocks
    if (ttBest >= 0) push(ttBest);
    for (const column of CENTER_OUT) if (info.get(column)?.creates) push(column); // threats
    for (const column of CENTER_OUT) push(column); // center-out remainder
    // Prune moves that concede an immediate opponent win when a safe
    // alternative exists (Astra ruling §1).
    return anySafe ? ordered.filter((column) => info.get(column)!.safe) : ordered;
  }

  function search(depth: number, alpha: number, beta: number): number {
    if ((++nodes & 1023) === 0 && now() >= deadline) throw TIMEOUT;
    const terminal = terminalScore();
    if (terminal !== null) return terminal;
    if (depth === 0) return evaluateBoard(board, root);
    const key = board.key(),
      mirror = board.mirrorKey(),
      canonical = key < mirror ? key : mirror;
    const index = Number((canonical * 0x9e3779b97f4a7c15n) >> 43n) & (TT_SIZE - 1);
    const low = Number(canonical & 0xffffffffn),
      high = Number(canonical >> 32n);
    let ttBest = -1;
    if (ttGen[index] === generation && ttKeyLow[index] === low && ttKeyHigh[index] === high) {
      ttBest = ttMove[index];
      if (ttDepth[index] >= depth) {
        const score = ttScore[index],
          flag = ttFlag[index];
        if (flag === FLAG_EXACT) return score;
        if (flag === FLAG_LOWER) alpha = Math.max(alpha, score);
        else beta = Math.min(beta, score);
        if (alpha >= beta) return score;
      }
    }
    const alphaStart = alpha,
      betaStart = beta;
    const maximize = board.turn === root;
    let best = maximize ? -Infinity : Infinity,
      bestColumn = -1;
    for (const column of orderColumns(ttBest)) {
      board.make(column);
      const value = search(depth - 1, alpha, beta);
      board.unmake(column);
      if (maximize ? value > best : value < best) {
        best = value;
        bestColumn = column;
      }
      if (maximize) alpha = Math.max(alpha, best);
      else beta = Math.min(beta, best);
      if (alpha >= beta) break;
    }
    ttGen[index] = generation;
    ttKeyLow[index] = low;
    ttKeyHigh[index] = high;
    ttDepth[index] = depth;
    ttFlag[index] =
      best <= alphaStart ? FLAG_UPPER : best >= betaStart ? FLAG_LOWER : FLAG_EXACT;
    ttScore[index] = best;
    ttMove[index] = bestColumn;
    return best;
  }

  // One-ply evaluation fallback: always available, even with no time left.
  let bestMove: ConnectFourMove = available[0];
  let bestFallback = -Infinity;
  for (const move of available) {
    const value = evaluateBoard(SearchBoard.from(applyConnectFour(state, move)), root);
    if (value > bestFallback) {
      bestMove = move;
      bestFallback = value;
    }
  }

  const exactMode = empties <= EXACT_EMPTY_LIMIT;
  const maxDepth = exactMode ? empties : 42 - board.ply;
  let completedDepth = 0,
    solvedExact = false;
  for (let depth = 2; depth <= maxDepth; depth++) {
    if (now() >= deadline) break;
    let iterationBest = bestMove,
      iterationScore = -Infinity;
    try {
      for (const move of available) {
        if (now() >= deadline) throw TIMEOUT;
        board.make(move.column);
        const value = search(depth - 1, iterationScore, Infinity);
        board.unmake(move.column);
        if (value > iterationScore) {
          iterationBest = move;
          iterationScore = value;
        }
      }
      bestMove = iterationBest;
      completedDepth = depth;
      if (exactMode && depth >= empties) solvedExact = true;
      // A proven forced win inside the searched depth needs no more time;
      // in exact mode that proof is itself an exact result.
      if (iterationScore >= WIN_SCORE - (board.ply + depth)) {
        if (exactMode) solvedExact = true;
        break;
      }
    } catch (error) {
      if (error !== TIMEOUT) throw error;
      break;
    }
  }
  return { move: bestMove, solvedExact, completedDepth, nodes };
}

export function chooseConnectFourExpertMove(
  state: ConnectFourState,
  difficulty: Difficulty,
  options: AIOptions = {},
): ConnectFourMove | null {
  if (difficulty === 'hard') {
    if (state.winner !== null || state.drawReason) return null;
    return chooseConnectFourHardMoveDetailed(state, options)?.move ?? null;
  }
  return chooseLegacyMove(state, difficulty, options);
}
