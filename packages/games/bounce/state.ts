/**
 * خط وكرة flow engine — Claude's usage-flow layer over Astra's sim.
 *
 * The engine owns: run states (waiting/running/paused/countdown/
 * inactiveWindow), the first-run coach, the status-line controller,
 * session + lifetime stats, the earnings-rate window, milestone and
 * best-ball tracking, save scheduling, and the GameEvent / FlowState /
 * RenderFrame contract toward the UI. The canvas reads RenderFrame every
 * frame outside React state; React reads FlowState on events (≤ 4/s).
 * All flow timers run on simulation ticks or scaled wall time, never on
 * raw setTimeout, so pause and game speed behave everywhere.
 */
import {
  COUNTDOWN_MS,
  LINE_LIFETIME_TICKS,
  RELEASE_DELAY_TICKS,
  REST_DASH_TICKS,
  SAVE_CHECKPOINT_TICKS,
  SAVE_RETRY_TICKS,
  STATUS_REFUSAL_THROTTLE_TICKS,
  TICKS_PER_SECOND,
} from './config.ts';
import { commitLine, normalizeStroke, validateStroke, type LineResult, type Stroke } from './drawing.ts';
import {
  buyUpgrade,
  maxLinesCapacity,
  nextMilestone,
  previousMilestone,
  upgradeCost,
  upgradeValue,
  type BuyResult,
  type UpgradeId,
} from './economy.ts';
import {
  createSimulation,
  drainEvents,
  stepSimulation,
  type SimEvent,
  type SimState,
} from './simulation.ts';

export type RunState = 'waiting' | 'running' | 'paused' | 'countdown' | 'inactiveWindow';
export type GameSpeed = 1 | 0.75 | 0.5;

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
type GameEventBody = DistributiveOmit<GameEvent, 'id' | 'simTime'>;

export interface BounceStats {
  earned: number;
  paidBounces: number;
  balls: number;
  bestBall: number;
  activeTicks: number;
}

export function emptyStats(): BounceStats {
  return { earned: 0, paidBounces: 0, balls: 0, bestBall: 0, activeTicks: 0 };
}

export interface BounceProgress {
  ballsReleased: number;
  tutorialDone: boolean;
  upgradesRevealed: boolean;
  sawAffordable: boolean;
  purchases: number;
}

export function defaultProgress(): BounceProgress {
  return { ballsReleased: 0, tutorialDone: false, upgradesRevealed: false, sawAffordable: false, purchases: 0 };
}

export interface BounceSettings {
  speed: GameSpeed;
  offsetLine: boolean;
  twoTap: boolean;
}

export type GameEvent = { id: number; simTime: number } & (
  | { type: 'LINE_ADDED'; lineId: number; replacedLineId: number | null }
  | { type: 'LINE_EXPIRING'; lineId: number }
  | {
      type: 'LINE_REMOVED';
      lineId: number;
      reason: 'EXPIRED' | 'REPLACED' | 'BALL_AT_REST' | 'FIVE_IMPACTS' | 'WEAK_IMPACT' | 'EMERGENCY';
    }
  | {
      type: 'CONTACT';
      surface: 'line' | 'wall';
      lineId: number | null;
      at: { x: number; y: number };
      strength: 'soft' | 'medium' | 'hard';
      paid: boolean;
      amount: number;
      unpaidReason: 'WALL' | null;
      firstAfterUpgrade: UpgradeId | null;
    }
  | { type: 'BALL_WAITING'; ballId: number }
  | { type: 'BALL_RELEASED'; ballId: number }
  | { type: 'BALL_EXITED'; ballId: number; reason: 'FELL' | 'STUCK'; paidBounces: number; earned: number }
  | { type: 'UPGRADE_BOUGHT'; upgrade: UpgradeId; level: number; from: number; to: number; cost: number }
  | { type: 'UPGRADE_AFFORDABLE'; upgrade: UpgradeId }
  | { type: 'MILESTONE'; threshold: number }
  | { type: 'BEST_BALL'; paidBounces: number; previous: number }
  | { type: 'RUN_STATE'; to: RunState; cause: string }
  | { type: 'SAVE'; ok: boolean }
);

export interface UpgradeFlow {
  level: number;
  current: number;
  next: number | null;
  price: number | null;
  affordable: boolean;
  maxed: boolean;
}

export interface FlowState {
  runState: RunState;
  cash: number;
  earningsPerMin: number | null;
  lines: { active: number; max: number; nextToReplace: number | null };
  ball: { id: number; paidBounces: number; earned: number };
  upgrades: Record<UpgradeId, UpgradeFlow>;
  milestone: { previous: number; next: number; progress: number };
  session: BounceStats;
  lifetime: BounceStats;
  status: { key: string; params: Record<string, string> } | null;
  coach: { waiting: boolean; ghost: boolean; upgradesRevealed: boolean; pulseUpgrade: UpgradeId | null };
  settings: BounceSettings;
  countdownMsLeft: number;
  milestoneBanner: number | null;
}

export interface RenderLine {
  id: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  lifeLeft01: number;
  state: 'solid' | 'expiring' | 'marked' | 'resting';
}

export interface RenderFrame {
  ball: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
    visible: boolean;
    waiting: boolean;
    lastContact: { tick: number; nx: number; ny: number } | null;
  };
  lines: RenderLine[];
  preview: { ax: number; ay: number; bx: number; by: number; valid: boolean; tooLong: boolean } | null;
  pendingGhost: Stroke | null;
  tapAnchor: { x: number; y: number } | null;
  coachGhost: boolean;
  edgeGlowTick: number;
  nowTick: number;
}

/** Render-side effects drained once per animation frame by the UI. */
export type FxEvent =
  | { type: 'contact'; x: number; y: number; nx: number; ny: number; paid: boolean; amount: number; strength: 'soft' | 'medium' | 'hard' }
  | { type: 'ball-exited'; x: number; earned: number }
  | { type: 'edge-glow' };

interface StatusNote {
  key: string;
  params: Record<string, string>;
  priority: number;
  expiresAtTick: number;
}

const UPGRADE_IDS: readonly UpgradeId[] = ['bounceValue', 'maxLines', 'bounciness'];

function strengthOf(incomingNormalSpeed: number): 'soft' | 'medium' | 'hard' {
  return incomingNormalSpeed < 200 ? 'soft' : incomingNormalSpeed < 500 ? 'medium' : 'hard';
}

export class BounceEngine {
  readonly sim: SimState;
  runState: RunState = 'running';
  session: BounceStats = emptyStats();
  lifetime: BounceStats = emptyStats();
  progress: BounceProgress = defaultProgress();
  settings: BounceSettings = { speed: 1, offsetLine: false, twoTap: false };
  /** Set by the engine when a save should be persisted; the UI performs
   *  the async write and answers with noteSaveResult(). */
  saveDue = false;

  private events: GameEvent[] = [];
  private fx: FxEvent[] = [];
  private eventSeq = 0;
  private accTicks = 0;
  private stateBeforePause: RunState = 'running';
  private countdownLeftMs = 0;
  private releaseInMs: number | null = null;
  private drag: { pointerId: number; ax: number; ay: number; bx: number; by: number } | null = null;
  private tapAnchor: { x: number; y: number } | null = null;
  private pendingGhost: { stroke: Stroke; expiresAtMs: number } | null = null;
  private markedLineId: number | null = null;
  private note: StatusNote | null = null;
  private lastRefusalAt = new Map<string, number>();
  private wasAffordable: Record<UpgradeId, boolean> = {
    bounceValue: false,
    maxLines: false,
    bounciness: false,
  };
  private pulseUpgrade: UpgradeId | null = null;
  private firstAfterUpgrade: UpgradeId | null = null;
  private earnLog: { tick: number; amount: number }[] = [];
  private activeTickLog: number[] = [];
  private dirty = false;
  private ticksSinceCheckpoint = 0;
  private saveRetryAtTick = 0;
  private saveFailed = false;
  private linesDrawnThisBall = 0;
  private noDrawStreak = 0;
  private idleWaitArmed = false;
  private previousBallEarned = 0;
  private sawFirstExpiry = false;
  private temporaryRepeatAtTick = 0;
  private temporaryRepeatsLeft = 0;
  private rateCompare: { atActiveTicks: number; from: number } | null = null;
  private milestoneBannerUntilMs = 0;
  private milestoneBannerValue: number | null = null;
  private lastContact: { tick: number; nx: number; ny: number } | null = null;
  private edgeGlowTick = -1;
  private awayWelcomePending = false;
  private expiringNotified = new Set<number>();

  constructor() {
    this.sim = createSimulation();
  }

  // ---------------------------------------------------------- lifecycle

  /** Load persisted progress into the engine (called once by the UI). */
  hydrate(data: {
    cash: number;
    levels: { bounceValue: number; maxLines: number; bounciness: number };
    lifetime: BounceStats;
    progress: BounceProgress;
    settings: BounceSettings;
    awayMs: number;
  }): void {
    this.sim.cash = data.cash;
    this.sim.levels = { ...data.levels };
    this.lifetime = { ...data.lifetime };
    this.progress = { ...data.progress };
    this.settings = { ...data.settings };
    for (const id of UPGRADE_IDS) this.wasAffordable[id] = this.isAffordable(id);
    if (data.awayMs >= 8 * 3600 * 1000) this.awayWelcomePending = true;
    if (!this.progress.tutorialDone) {
      this.runState = 'waiting';
      this.emit({ type: 'BALL_WAITING', ballId: this.sim.ballId });
    }
  }

  snapshotForSave(sound: boolean): {
    cash: string;
    levels: { bounceValue: number; maxLines: number; bounciness: number };
    lifetime: BounceStats;
    progress: BounceProgress;
    settings: BounceSettings & { sound: boolean };
  } {
    return {
      cash: String(this.sim.cash),
      levels: { ...this.sim.levels },
      lifetime: { ...this.lifetime },
      progress: { ...this.progress },
      settings: { ...this.settings, sound },
    };
  }

  noteSaveResult(ok: boolean): void {
    this.emit({ type: 'SAVE', ok });
    if (ok) {
      this.dirty = false;
      this.saveDue = false;
      this.saveFailed = false;
      this.ticksSinceCheckpoint = 0;
    } else {
      this.saveFailed = true;
      this.saveDue = false;
      this.saveRetryAtTick = this.sim.tick + SAVE_RETRY_TICKS;
      this.showNote('bounceSaveFailed', {}, 5, SAVE_RETRY_TICKS);
    }
  }

  /** Another window took over: this one pauses with the second-window line. */
  takeover(): void {
    if (this.runState === 'inactiveWindow') return;
    this.runState = 'inactiveWindow';
    this.drag = null;
    // Final save, exactly like pause(): without it every paid bounce
    // since the last 1 s checkpoint died with the session.
    this.saveDue = true;
    this.emit({ type: 'RUN_STATE', to: 'inactiveWindow', cause: 'second-window' });
  }

  // ---------------------------------------------------------- run control

  pause(cause: string): void {
    if (this.runState === 'paused' || this.runState === 'inactiveWindow') return;
    this.stateBeforePause = this.runState;
    this.runState = 'paused';
    this.drag = null; // an unfinished line is discarded (Claude)
    this.markedLineId = null;
    this.saveDue = true;
    this.emit({ type: 'RUN_STATE', to: 'paused', cause });
  }

  resume(): void {
    if (this.runState !== 'paused') return;
    this.runState = 'countdown';
    this.countdownLeftMs = COUNTDOWN_MS;
    this.emit({ type: 'RUN_STATE', to: 'countdown', cause: 'resume' });
    this.showNote('bounceResumeCountdown', {}, 5, 200);
  }

  noteDrawingWhilePaused(): void {
    this.showNote('bounceDrawingPaused', {}, 5, 240);
  }

  setSpeed(speed: GameSpeed): void {
    this.settings.speed = speed;
    this.dirty = true;
    this.saveDue = true;
  }

  setOffsetLine(on: boolean): void {
    this.settings.offsetLine = on;
    this.dirty = true;
    this.saveDue = true;
  }

  setTwoTap(on: boolean): void {
    this.settings.twoTap = on;
    this.tapAnchor = null;
    this.dirty = true;
    this.saveDue = true;
  }

  // ---------------------------------------------------------- main loop

  advance(elapsedMs: number): void {
    if (this.runState === 'paused' || this.runState === 'inactiveWindow') return;
    const scaled = elapsedMs * this.settings.speed;

    if (this.runState === 'countdown') {
      this.countdownLeftMs -= scaled;
      this.processGhost();
      if (this.countdownLeftMs <= 0) {
        this.runState = this.stateBeforePause === 'waiting' ? 'waiting' : 'running';
        this.emit({ type: 'RUN_STATE', to: this.runState, cause: 'countdown-done' });
      }
      return;
    }

    if (this.runState === 'waiting') {
      this.processGhost();
      if (this.releaseInMs !== null) {
        this.releaseInMs -= scaled;
        if (this.releaseInMs <= 0) {
          this.releaseInMs = null;
          this.runState = 'running';
          this.progress.ballsReleased += 1;
          if (this.progress.ballsReleased >= 3) this.progress.tutorialDone = true;
          this.dirty = true;
          this.emit({ type: 'BALL_RELEASED', ballId: this.sim.ballId });
          this.emit({ type: 'RUN_STATE', to: 'running', cause: 'first-line' });
        }
      }
      return;
    }

    // running
    this.processGhost();
    this.accTicks += (scaled * TICKS_PER_SECOND) / 1000;
    let steps = Math.floor(this.accTicks + 1e-9);
    this.accTicks -= steps;
    if (steps > 8) {
      // Astra's per-frame cap: drop the excess instead of spiralling.
      steps = 8;
      this.accTicks = 0;
    }
    for (let i = 0; i < steps; i++) {
      stepSimulation(this.sim);
      this.afterTick();
      if (this.runState !== 'running') {
        this.accTicks = 0;
        break;
      }
    }
    if (this.milestoneBannerValue !== null && performance.now() > this.milestoneBannerUntilMs)
      this.milestoneBannerValue = null;
  }

  private afterTick(): void {
    const tick = this.sim.tick;
    this.session.activeTicks += 1;
    this.lifetime.activeTicks += 1;
    this.activeTickLog.push(tick);
    if (this.activeTickLog.length > TICKS_PER_SECOND * 30) this.activeTickLog.shift();

    for (const ev of drainEvents(this.sim)) this.translateEvent(ev);

    // Lines entering their final second announce LINE_EXPIRING once.
    for (const line of this.sim.lines) {
      if (
        tick - line.bornTick >= LINE_LIFETIME_TICKS - TICKS_PER_SECOND &&
        !this.expiringNotified.has(line.id)
      ) {
        this.expiringNotified.add(line.id);
        this.emit({ type: 'LINE_EXPIRING', lineId: line.id });
      }
    }

    // Save scheduling: 1 s dirty checkpoints + failed-save retries.
    if (this.dirty) {
      this.ticksSinceCheckpoint += 1;
      if (this.ticksSinceCheckpoint >= SAVE_CHECKPOINT_TICKS) this.saveDue = true;
    }
    if (this.saveFailed && tick >= this.saveRetryAtTick) {
      this.saveFailed = false;
      this.saveDue = true;
    }

    // "Lines are temporary" coach repeats once when nothing follows.
    if (this.temporaryRepeatAtTick && tick >= this.temporaryRepeatAtTick) {
      this.temporaryRepeatAtTick = 0;
      if (this.temporaryRepeatsLeft > 0) {
        this.temporaryRepeatsLeft -= 1;
        this.showNote('bounceLinesTemporary', {}, 2, 300);
      }
    }

    // Post-purchase earnings comparison (Claude: show old → new at +45 s).
    if (this.rateCompare && this.lifetime.activeTicks >= this.rateCompare.atActiveTicks) {
      const now = this.earningsPerMin();
      if (now !== null) {
        this.showNote(
          'bounceRateCompare',
          { from: String(Math.round(this.rateCompare.from)), to: String(Math.round(now)) },
          3,
          480,
        );
      }
      this.rateCompare = null;
    }
  }

  private translateEvent(ev: SimEvent): void {
    const simTime = ev.tick / TICKS_PER_SECOND;
    switch (ev.type) {
      case 'line-added':
        this.emit({ type: 'LINE_ADDED', lineId: ev.lineId, replacedLineId: ev.replacedLineId }, simTime);
        break;
      case 'line-retired':
        this.expiringNotified.delete(ev.lineId);
        this.emit({ type: 'LINE_REMOVED', lineId: ev.lineId, reason: ev.reason }, simTime);
        if (ev.reason === 'EXPIRED' && !this.sawFirstExpiry) {
          // First expiry teaches "lines are temporary"; the note repeats
          // once after 4 s if the player still draws nothing (Claude).
          this.sawFirstExpiry = true;
          this.temporaryRepeatsLeft = 1;
          this.temporaryRepeatAtTick = ev.tick + 480;
          this.showNote('bounceLinesTemporary', {}, 2, 300);
        }
        if (ev.reason === 'BALL_AT_REST')
          this.refuse('ball-at-rest', 'bounceBallAtRest', {}, 180);
        break;
      case 'contact': {
        const strength = strengthOf(ev.incomingNormalSpeed);
        if (ev.surface === 'line' && ev.paid) {
          this.lastContact = { tick: ev.tick, nx: ev.nx, ny: ev.ny };
          this.session.earned += ev.amount;
          this.session.paidBounces += 1;
          this.lifetime.earned += ev.amount;
          this.lifetime.paidBounces += 1;
          this.earnLog.push({ tick: ev.tick, amount: ev.amount });
          this.dirty = true;
          const firstAfter = this.firstAfterUpgrade;
          this.firstAfterUpgrade = null;
          this.emit(
            {
              type: 'CONTACT',
              surface: 'line',
              lineId: ev.lineId,
              at: { x: ev.x, y: ev.y },
              strength,
              paid: true,
              amount: ev.amount,
              unpaidReason: null,
              firstAfterUpgrade: firstAfter,
            },
            simTime,
          );
          this.fx.push({ type: 'contact', x: ev.x, y: ev.y, nx: ev.nx, ny: ev.ny, paid: true, amount: ev.amount, strength });
          if (this.lifetime.paidBounces === 1)
            this.showNote('bounceFirstBounce', {}, 2, 300);
          if (this.lifetime.paidBounces >= 3 && !this.progress.upgradesRevealed) {
            this.progress.upgradesRevealed = true;
            this.dirty = true;
          }
          this.checkMilestone();
          this.refreshAffordability();
        } else {
          this.emit(
            {
              type: 'CONTACT',
              surface: ev.surface,
              lineId: ev.lineId,
              at: { x: ev.x, y: ev.y },
              strength,
              paid: false,
              amount: 0,
              unpaidReason: ev.surface === 'wall' ? 'WALL' : null,
              firstAfterUpgrade: null,
            },
            simTime,
          );
          this.fx.push({ type: 'contact', x: ev.x, y: ev.y, nx: ev.nx, ny: ev.ny, paid: false, amount: 0, strength });
        }
        break;
      }
      case 'ball-exited': {
        this.session.balls += 1;
        this.lifetime.balls += 1;
        this.session.bestBall = Math.max(this.session.bestBall, ev.paidBounces);
        const previousBest = this.lifetime.bestBall;
        if (ev.paidBounces > previousBest) {
          this.lifetime.bestBall = ev.paidBounces;
          this.dirty = true;
          if (ev.paidBounces >= 10) {
            this.emit({ type: 'BEST_BALL', paidBounces: ev.paidBounces, previous: previousBest }, simTime);
            this.showNote('bounceBestBall', { n: String(ev.paidBounces) }, 1.5, 240);
          }
        }
        this.emit(
          { type: 'BALL_EXITED', ballId: ev.ballId, reason: ev.reason, paidBounces: ev.paidBounces, earned: ev.earned },
          simTime,
        );
        this.fx.push({ type: 'ball-exited', x: this.sim.ball.x, earned: ev.earned });
        if (!this.note || this.note.priority <= 1) {
          if (ev.earned > 0)
            this.showNote('bounceBallEarned', { n: String(ev.earned) }, 1, 180);
          else this.showNote('bounceNewBall', {}, 1, 120);
        }
        this.previousBallEarned = ev.earned;
        if (this.linesDrawnThisBall === 0) this.noDrawStreak += 1;
        else this.noDrawStreak = 0;
        this.idleWaitArmed = this.noDrawStreak >= 2;
        break;
      }
      case 'ball-spawned': {
        this.linesDrawnThisBall = 0;
        const mustWait =
          (!this.progress.tutorialDone && this.progress.ballsReleased < 3) || this.idleWaitArmed;
        this.idleWaitArmed = false;
        if (mustWait) {
          this.runState = 'waiting';
          this.releaseInMs = null;
          this.emit({ type: 'BALL_WAITING', ballId: ev.ballId }, simTime);
          this.emit({ type: 'RUN_STATE', to: 'waiting', cause: 'ball-spawned' }, simTime);
        }
        break;
      }
    }
  }

  private checkMilestone(): void {
    const before = this.lifetime.earned - (this.earnLog.at(-1)?.amount ?? 0);
    const threshold = nextMilestone(before);
    if (this.lifetime.earned >= threshold && before < threshold) {
      this.emit({ type: 'MILESTONE', threshold });
      this.milestoneBannerValue = threshold;
      this.milestoneBannerUntilMs = performance.now() + 1820;
      this.showNote('bounceMilestone', { n: String(threshold) }, 1.5, 240);
    }
  }

  private isAffordable(id: UpgradeId): boolean {
    const price = upgradeCost(id, this.sim.levels[id]);
    return price !== null && this.sim.cash >= price;
  }

  private refreshAffordability(): void {
    for (const id of UPGRADE_IDS) {
      const now = this.isAffordable(id);
      if (now && !this.wasAffordable[id]) {
        this.emit({ type: 'UPGRADE_AFFORDABLE', upgrade: id });
        if (!this.progress.sawAffordable) {
          this.progress.sawAffordable = true;
          this.dirty = true;
          this.showNote('bounceFirstAffordable', {}, 2, 300);
        }
        const cheapest = UPGRADE_IDS.filter((u) => this.isAffordable(u)).sort(
          (a, b) => (upgradeCost(a, this.sim.levels[a]) ?? 0) - (upgradeCost(b, this.sim.levels[b]) ?? 0),
        )[0];
        this.pulseUpgrade = cheapest ?? id;
      }
      this.wasAffordable[id] = now;
    }
  }

  // ---------------------------------------------------------- purchases

  buy(id: UpgradeId): BuyResult {
    const rateBefore = this.earningsPerMin();
    const from = upgradeValue(id, this.sim.levels[id]);
    const result = buyUpgrade(this.sim, id);
    if (result.ok) {
      this.progress.purchases += 1;
      if (id === 'bounceValue' || id === 'bounciness') this.firstAfterUpgrade = id;
      this.emit({
        type: 'UPGRADE_BOUGHT',
        upgrade: id,
        level: result.level,
        from,
        to: result.newValue,
        cost: result.cost,
      });
      this.pulseUpgrade = null;
      this.dirty = true;
      this.saveDue = true; // purchases save immediately (Astra)
      if (rateBefore !== null)
        this.rateCompare = { atActiveTicks: this.lifetime.activeTicks + 45 * TICKS_PER_SECOND, from: rateBefore };
      const key =
        id === 'bounceValue'
          ? 'bounceBoughtValue'
          : id === 'maxLines'
            ? 'bounceBoughtLines'
            : 'bounceBoughtBounce';
      const shown =
        id === 'bounciness' ? String(Math.round(result.newValue * 100)) : String(result.newValue);
      this.showNote(key, { n: shown }, 3, 240);
      this.refreshAffordability();
    } else if (result.reason === 'CANT_AFFORD') {
      const rate = this.earningsPerMin();
      const etaSec = rate !== null && rate > 0 ? Math.ceil((result.missing / rate) * 60) : null;
      result.etaSec = etaSec !== null && etaSec < 600 ? etaSec : null;
      if (result.etaSec !== null)
        this.showNote(
          'bounceCantAffordTime',
          { n: String(result.missing), s: String(result.etaSec) },
          4,
          240,
        );
      else this.showNote('bounceCantAfford', { n: String(result.missing) }, 4, 240);
    } else {
      const key =
        id === 'maxLines'
          ? 'bounceMaxedLines'
          : id === 'bounciness'
            ? 'bounceMaxedBounciness'
            : 'bounceMaxedValue';
      const shown = id === 'bounciness' ? String(Math.round(result.value * 100)) : String(result.value);
      this.showNote(key, { n: shown }, 4, 180);
    }
    return result;
  }

  /** Rolling 30 s window of active play → cash per minute (observed only). */
  earningsPerMin(): number | null {
    const nowTick = this.sim.tick;
    const windowStart = nowTick - TICKS_PER_SECOND * 30;
    while (this.earnLog.length && this.earnLog[0]!.tick <= windowStart) this.earnLog.shift();
    while (this.activeTickLog.length && this.activeTickLog[0]! <= windowStart) this.activeTickLog.shift();
    const activeTicks = this.activeTickLog.length;
    if (activeTicks < TICKS_PER_SECOND * 5) return null;
    const earned = this.earnLog.reduce((sum, e) => sum + e.amount, 0);
    return (earned / (activeTicks / TICKS_PER_SECOND)) * 60;
  }

  private earningsPerMinForDisplay(): number | null {
    if (this.progress.purchases === 0) return null;
    if (this.lifetime.activeTicks < 60 * TICKS_PER_SECOND) return null;
    return this.earningsPerMin();
  }

  // ---------------------------------------------------------- drawing input

  /** Pointer down in logical field coordinates. */
  pointerDown(x: number, y: number, pointerId: number): void {
    if (this.runState === 'paused') {
      this.noteDrawingWhilePaused();
      return;
    }
    if (this.runState === 'inactiveWindow') return;
    if (this.drag) {
      this.refuse('second-finger', 'bounceSecondFinger', {}, 180);
      this.fx.push({ type: 'edge-glow' });
      return;
    }
    if (x < 4 || x > 356 || y < 80 || y > 608) {
      this.refuse('outside-area', 'bounceOutsideArea', {}, 180);
      this.edgeGlowTick = this.sim.tick;
      this.fx.push({ type: 'edge-glow' });
      return;
    }
    this.drag = { pointerId, ax: x, ay: y, bx: x, by: y };
    if (this.sim.lines.length >= maxLinesCapacity(this.sim.levels.maxLines) && this.sim.lines.length)
      this.markedLineId = this.sim.lines[0]!.id;
  }

  pointerMove(x: number, y: number): void {
    if (!this.drag) return;
    this.drag.bx = x;
    this.drag.by = y;
  }

  /** Pointer up: commit the drag (or handle a two-tap point). */
  pointerUp(x: number, y: number): LineResult | null {
    if (!this.drag) return null;
    const drag = this.drag;
    this.drag = null;
    this.markedLineId = null;
    const raw: Stroke = { ax: drag.ax, ay: drag.ay, bx: x, by: y };
    const rawLength = Math.hypot(x - drag.ax, y - drag.ay);

    if (this.settings.twoTap && rawLength < 10) {
      // A tap in two-tap mode: first sets the anchor, second commits.
      if (!this.tapAnchor) {
        this.tapAnchor = { x: drag.ax, y: drag.ay };
        return null;
      }
      const anchored: Stroke = { ax: this.tapAnchor.x, ay: this.tapAnchor.y, bx: x, by: y };
      this.tapAnchor = null;
      return this.commitStroke(anchored);
    }
    if (rawLength < 10) {
      // A tap never draws (Claude) — answer with the drag prompt.
      this.refuse('tap-only', 'bounceTapOnly', {}, 180);
      return null;
    }
    return this.commitStroke(raw);
  }

  pointerCancel(): void {
    if (!this.drag) return;
    this.drag = null;
    this.markedLineId = null;
    this.refuse('cancelled', 'bounceLineCancelled', {}, 180);
  }

  private commitStroke(raw: Stroke): LineResult {
    const rawLength = Math.hypot(raw.bx - raw.ax, raw.by - raw.ay);
    const result = commitLine(this.sim, raw);
    if (result.ok) {
      this.linesDrawnThisBall += 1;
      this.temporaryRepeatAtTick = 0;
      if (result.clamped && rawLength > 240) this.refuse('longest', 'bounceLongestLine', {}, 180);
      if (this.runState === 'waiting' && this.releaseInMs === null)
        this.releaseInMs = (RELEASE_DELAY_TICKS / TICKS_PER_SECOND) * 1000;
      this.dirty = true;
      // LINE_ADDED is emitted by the sim event translation on the next
      // stepped tick; for waiting/countdown (frozen sim) emit it here.
      if (this.runState !== 'running')
        this.emit({ type: 'LINE_ADDED', lineId: result.lineId, replacedLineId: result.replacedLineId });
    } else if (result.reason === 'TOO_SHORT') {
      this.refuse('tap-only', 'bounceTapOnly', {}, 180);
    } else if (result.reason === 'TOO_CLOSE') {
      // The line stays a ghost until the ball clears it (Claude).
      const { stroke } = normalizeStroke(raw);
      this.pendingGhost = { stroke, expiresAtMs: performance.now() + 2000 };
      this.refuse('too-close', 'bounceLineBlocked', {}, 180);
    } else if (result.reason === 'DUPLICATE') {
      this.refuse('duplicate', 'bounceDuplicateLine', {}, 180);
    }
    return result;
  }

  private processGhost(): void {
    if (!this.pendingGhost) return;
    if (performance.now() > this.pendingGhost.expiresAtMs) {
      this.pendingGhost = null;
      return;
    }
    if (validateStroke(this.sim, this.pendingGhost.stroke) === null) {
      const stroke = this.pendingGhost.stroke;
      this.pendingGhost = null;
      this.commitStroke(stroke);
    }
  }

  // ---------------------------------------------------------- status notes

  private showNote(key: string, params: Record<string, string>, priority: number, ttlTicks: number): void {
    if (this.note && this.sim.tick < this.note.expiresAtTick && this.note.priority > priority) return;
    this.note = { key, params, priority, expiresAtTick: this.sim.tick + ttlTicks };
  }

  /** Refusals always answer visually; their TEXT repeats at most every 10 s per case. */
  private refuse(caseId: string, key: string, params: Record<string, string>, ttlTicks: number): void {
    const last = this.lastRefusalAt.get(caseId) ?? -Infinity;
    if (this.sim.tick - last < STATUS_REFUSAL_THROTTLE_TICKS) return;
    this.lastRefusalAt.set(caseId, this.sim.tick);
    this.showNote(key, params, 4, ttlTicks);
  }

  private currentStatus(): { key: string; params: Record<string, string> } | null {
    if (this.runState === 'inactiveWindow') return { key: 'bounceSecondWindow', params: {} };
    if (this.runState === 'paused') return { key: 'bouncePaused', params: {} };
    if (this.awayWelcomePending) {
      this.awayWelcomePending = false;
      // {n} is the raw cash; the UI formats it per language (formatCash).
      this.showNote('bounceWelcomeBack', { n: String(this.sim.cash) }, 5, 600);
    }
    if (this.note && this.sim.tick < this.note.expiresAtTick)
      return { key: this.note.key, params: this.note.params };
    if (this.runState === 'waiting')
      return {
        key: this.progress.tutorialDone ? 'bounceBallWaiting' : 'bounceDrawPrompt',
        params: {},
      };
    return null;
  }

  // ---------------------------------------------------------- UI contract

  private emit(body: GameEventBody, simTime?: number): void {
    const full = {
      ...body,
      id: ++this.eventSeq,
      simTime: simTime ?? this.sim.tick / TICKS_PER_SECOND,
    } as GameEvent;
    this.events.push(full);
  }

  drainEvents(): GameEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  drainFx(): FxEvent[] {
    const out = this.fx;
    this.fx = [];
    return out;
  }

  getFlowState(): FlowState {
    const sim = this.sim;
    const upgrades = {} as Record<UpgradeId, UpgradeFlow>;
    for (const id of UPGRADE_IDS) {
      const level = sim.levels[id];
      const price = upgradeCost(id, level);
      upgrades[id] = {
        level,
        current: upgradeValue(id, level),
        next: price === null ? null : upgradeValue(id, level + 1),
        price,
        affordable: price !== null && sim.cash >= price,
        maxed: price === null,
      };
    }
    const next = nextMilestone(this.lifetime.earned);
    const prev = previousMilestone(this.lifetime.earned);
    return {
      runState: this.runState,
      cash: sim.cash,
      earningsPerMin: this.earningsPerMinForDisplay(),
      lines: {
        active: sim.lines.length,
        max: maxLinesCapacity(sim.levels.maxLines),
        nextToReplace:
          sim.lines.length >= maxLinesCapacity(sim.levels.maxLines) && sim.lines.length
            ? sim.lines[0]!.id
            : null,
      },
      ball: { id: sim.ballId, paidBounces: sim.ballPaidBounces, earned: sim.ballEarned },
      upgrades,
      milestone: {
        previous: prev,
        next,
        progress: next > prev ? (this.lifetime.earned - prev) / (next - prev) : 0,
      },
      session: { ...this.session },
      lifetime: { ...this.lifetime },
      status: this.currentStatus(),
      coach: {
        waiting: this.runState === 'waiting',
        ghost:
          this.runState === 'waiting' &&
          !this.progress.tutorialDone &&
          (this.progress.ballsReleased === 0 || this.previousBallEarned === 0),
        upgradesRevealed: this.progress.upgradesRevealed,
        pulseUpgrade: this.pulseUpgrade,
      },
      settings: { ...this.settings },
      countdownMsLeft: Math.max(0, this.countdownLeftMs),
      milestoneBanner: this.milestoneBannerValue,
    };
  }

  getRenderFrame(): RenderFrame {
    const sim = this.sim;
    let preview: RenderFrame['preview'] = null;
    if (this.drag) {
      const { stroke } = normalizeStroke(this.drag);
      preview = {
        ...stroke,
        valid: validateStroke(sim, stroke) === null,
        tooLong: Math.hypot(this.drag.bx - this.drag.ax, this.drag.by - this.drag.ay) > 240,
      };
    }
    return {
      ball: {
        x: sim.ball.x,
        y: sim.ball.y,
        vx: sim.ball.vx,
        vy: sim.ball.vy,
        radius: 10,
        visible: sim.ball.active || this.runState === 'waiting',
        waiting: this.runState === 'waiting',
        lastContact: this.lastContact,
      },
      lines: sim.lines.map((line) => {
        const lifeLeft01 = Math.max(0, 1 - (sim.tick - line.bornTick) / LINE_LIFETIME_TICKS);
        return {
          id: line.id,
          ax: line.ax,
          ay: line.ay,
          bx: line.bx,
          by: line.by,
          lifeLeft01,
          state:
            this.markedLineId === line.id
              ? 'marked'
              : line.restTicks >= REST_DASH_TICKS
                ? 'resting'
                : lifeLeft01 <= 0.1
                  ? 'expiring'
                  : 'solid',
        };
      }),
      preview,
      pendingGhost: this.pendingGhost?.stroke ?? null,
      tapAnchor: this.tapAnchor,
      coachGhost:
        this.runState === 'waiting' &&
        !this.progress.tutorialDone &&
        (this.progress.ballsReleased === 0 || this.previousBallEarned === 0),
      edgeGlowTick: this.edgeGlowTick,
      nowTick: sim.tick,
    };
  }
}
