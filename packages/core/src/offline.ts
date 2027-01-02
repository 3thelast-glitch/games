import {
  RuleError,
  seats,
  type BaseState,
  type GamePlugin,
  type PlayerCount,
  type Seat,
} from './game.ts';
import type { MatchResult } from './protocol.ts';
import {
  bankTimeControl,
  beginTurn,
  chargeClock,
  classicDigitalTurnTimeControl,
  createClocks,
  timeoutAt,
  type TimeControl,
} from './timing.ts';
export interface OfflineSnapshot {
  state: BaseState;
  clocks: number[];
  timeControl?: TimeControl;
  turnStartedAt: number;
  createdAt: number;
  endedAt: number | null;
  result: MatchResult | null;
}
export class OfflineMatch {
  current: OfflineSnapshot;
  history: OfflineSnapshot[] = [];
  readonly timeControl: TimeControl;
  constructor(
    readonly game: GamePlugin,
    readonly mode: 'local' | 'ai',
    readonly now: () => number = Date.now,
    readonly playerCount: PlayerCount = 2,
    requestedTimeControl: TimeControl = bankTimeControl(600000),
  ) {
    this.timeControl = game.id === 'digitalGame' ? classicDigitalTurnTimeControl() : requestedTimeControl;
    const nowValue = now();
    this.current = {
      state: game.create(playerCount),
      clocks: createClocks(this.timeControl, playerCount),
      timeControl: this.timeControl,
      turnStartedAt: nowValue,
      createdAt: nowValue,
      endedAt: null,
      result: null,
    };
  }
  private control(): TimeControl {
    return this.current.timeControl ?? this.timeControl;
  }
  private charge(at = this.now()) {
    const c = this.current;
    c.clocks = chargeClock(this.control(), c.clocks, c.state.turn, c.turnStartedAt, at);
    c.turnStartedAt = at;
  }
  private bestRemaining(loser: Seat): Seat {
    const candidates = seats(this.current.clocks.length).filter((seat) => seat !== loser);
    return candidates.sort(
      (a, b) => this.game.evaluate(this.current.state, b) - this.game.evaluate(this.current.state, a),
    )[0];
  }
  move(input: unknown) {
    this.tick();
    if (this.current.result) throw new RuleError('game-over');
    const previousState = this.current.state,
      previousTurn = previousState.turn,
      metadata = this.game.isTurnMetadataMove?.(input) ?? false,
      next = this.game.apply(previousState, input);
    if (metadata) {
      if (next.turn !== previousTurn || next.ply !== previousState.ply)
        throw new RuleError('invalid-turn-metadata');
      this.current = { ...this.current, state: next };
      return this.current;
    }
    this.history.push(structuredClone(this.current));
    this.charge();
    this.current = { ...this.current, state: next };
    if (next.winner !== null) this.finish(next.winner, next.resultReason ?? this.game.winReason);
    else if (next.drawReason) this.finish(null, next.drawReason);
    else this.current.clocks = beginTurn(this.control(), this.current.clocks, previousTurn, next.turn);
    return this.current;
  }
  private applyTimeoutMove(at: number): boolean {
    const automatic = this.game.timeoutMove;
    if (automatic === undefined) return false;
    const previousTurn = this.current.state.turn;
    this.history.push(structuredClone(this.current));
    this.charge(at);
    const next = this.game.apply(this.current.state, automatic);
    this.current = { ...this.current, state: next };
    if (next.winner !== null) this.finish(next.winner, next.resultReason ?? this.game.winReason, at);
    else if (next.drawReason) this.finish(null, next.drawReason, at);
    else this.current.clocks = beginTurn(this.control(), this.current.clocks, previousTurn, next.turn);
    return true;
  }
  tick() {
    const now = this.now();
    for (let safety = 0; safety < 256 && !this.current.result; safety++) {
      const c = this.current,
        deadline = timeoutAt(this.control(), c.clocks, c.state.turn, c.turnStartedAt);
      if (deadline > now) break;
      if (this.applyTimeoutMove(deadline)) continue;
      this.finish(this.bestRemaining(c.state.turn), 'timeout', deadline);
      break;
    }
    return this.current;
  }
  finish(winner: Seat | null, reason: MatchResult['reason'], at = this.now()) {
    if (this.current.result) return;
    this.charge(at);
    this.current = {
      ...this.current,
      endedAt: at,
      result: { winner, reason, ratingDelta: this.current.clocks.map(() => 0) },
    };
  }
  undo() {
    if (this.mode !== 'local') throw new RuleError('undo-local-only');
    const previous = this.history.pop();
    if (previous) this.current = { ...previous, turnStartedAt: this.now() };
    return this.current;
  }
  /**
   * Take back the human's last move together with the AI's reply (AI mode
   * only, for games that declare `aiTakebacks`). The human is seat 0 and the
   * AI seat 1. Never removes the AI's opening move when the AI started the
   * game, and never available after the game has ended. Returns false when
   * there is nothing legal to take back.
   */
  takeback(): boolean {
    if (this.mode !== 'ai') throw new RuleError('undo-local-only');
    if (this.current.result) throw new RuleError('game-over');
    if (this.current.state.turn !== 0) throw new RuleError('not-your-turn');
    const target = this.current.state.ply - 2;
    if (target < 0 || this.history.length < 2) return false;
    // history[0] is the snapshot before the first move; its turn is the starter.
    const starter = this.history[0].state.turn;
    if (starter === 1 && target < 1) return false; // would erase the AI's opening move
    let snapshot: OfflineSnapshot | undefined;
    for (let i = 0; i < 2; i++) snapshot = this.history.pop();
    if (!snapshot) return false;
    this.current = { ...snapshot, turnStartedAt: this.now() };
    return true;
  }
  /**
   * Take back the human's last move while the AI's reply is still pending
   * (AI mode only): pops exactly one ply — the human's move — and restores
   * the full snapshot from before it. Used by games whose AI thinks
   * asynchronously (the reply can be cancelled instead of waited for).
   * Never removes the AI's opening move when the AI started the game, and
   * never available after the game has ended.
   */
  takebackPendingReply(): boolean {
    if (this.mode !== 'ai') throw new RuleError('undo-local-only');
    if (this.current.result) throw new RuleError('game-over');
    if (this.current.state.turn === 0) throw new RuleError('not-your-turn');
    const target = this.current.state.ply - 1;
    if (target < 0 || this.history.length < 1) return false;
    const starter = this.history[0].state.turn;
    if (starter === 1 && target < 1) return false; // would erase the AI's opening move
    const snapshot = this.history.pop();
    if (!snapshot) return false;
    this.current = { ...snapshot, turnStartedAt: this.now() };
    return true;
  }
}
