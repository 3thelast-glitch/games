/**
 * خط وكرة deterministic physics simulation (Astra's reference design).
 *
 * Fixed 120 Hz timestep. Tick convention: stepSimulation increments the
 * tick counter FIRST, then runs the phases for that tick, so events are
 * stamped with the tick being processed (a segment created at setup with
 * bornTick 0 expires on tick 1200 — PHY-13).
 *
 * Phase order inside a tick (Astra):
 *   1 expire lines · 2 respawns · 3 queued inputs · 4 gravity · 5 clamp
 *   6 move + swept collisions (payments credit here) · 7 contact
 *   bookkeeping (re-arm, rest dissolve, stuck) · 8 bottom-exit check.
 *
 * Payment is FLAT (Aziz's ruling): every genuine distinct impact pays the
 * full current Bounce Value. A contact stays active until the ball
 * separates by REARM_DISTANCE; resting resolutions while a contact is
 * active create no event and no payment.
 */
import {
  BALL_RADIUS,
  DEFAULT_SEED,
  DT,
  EXIT_Y,
  GRAVITY,
  LINE_LIFETIME_TICKS,
  LINE_MAX_PAID_IMPACTS,
  MAX_RESPONSES_PER_TICK,
  MAX_SPEED,
  MAX_SUBSTEP_TRAVEL,
  PUSH_OUT,
  REARM_DISTANCE,
  RESPAWN_TICKS,
  REST_DISSOLVE_TICKS,
  SPAWN_VX,
  SPAWN_VY,
  SPAWN_X,
  SPAWN_Y,
  STUCK_TICKS,
  WALL_RESTITUTION,
  WEAK_IMPACT_NORMAL_SPEED,
} from './config.ts';
import { closestPointOnSegment, sweepSegment, sweepWalls, type SweepHit } from './collision.ts';
import {
  bounceValuePay,
  bouncinessRestitution,
  type UpgradeLevels,
} from './economy.ts';

export interface BallBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  active: boolean;
}

export interface LineBody {
  id: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  bornTick: number;
  paidImpacts: number;
  /** True while the ball is in contact and has not re-armed by separation. */
  contactActive: boolean;
  /** Consecutive ticks spent in active contact (rest detection). */
  restTicks: number;
}

export type LineRetireReason =
  | 'EXPIRED'
  | 'REPLACED'
  | 'FIVE_IMPACTS'
  | 'WEAK_IMPACT'
  | 'BALL_AT_REST'
  | 'EMERGENCY';

export type SimEvent =
  | { type: 'line-added'; tick: number; lineId: number; replacedLineId: number | null }
  | { type: 'line-retired'; tick: number; lineId: number; reason: LineRetireReason }
  | {
      type: 'contact';
      tick: number;
      surface: 'line' | 'wall';
      lineId: number | null;
      x: number;
      y: number;
      nx: number;
      ny: number;
      incomingNormalSpeed: number;
      outgoingNormalSpeed: number;
      paid: boolean;
      amount: number;
      genuine: boolean;
    }
  | {
      type: 'ball-exited';
      tick: number;
      ballId: number;
      reason: 'FELL' | 'STUCK';
      paidBounces: number;
      earned: number;
    }
  | { type: 'ball-spawned'; tick: number; ballId: number };

export interface SimState {
  tick: number;
  rng: number;
  ball: BallBody;
  ballId: number;
  /** Ticks left in the respawn countdown; only meaningful while inactive. */
  respawnIn: number;
  lines: LineBody[];
  nextLineId: number;
  levels: UpgradeLevels;
  cash: number;
  totalEarned: number;
  totalPaidImpacts: number;
  ballPaidBounces: number;
  ballEarned: number;
  ticksSincePaid: number;
  maxResponsesInAnyTick: number;
  events: SimEvent[];
}

export function createSimulation(seed: number = DEFAULT_SEED): SimState {
  return {
    tick: 0,
    rng: seed === 0 ? 1 : seed >>> 0,
    ball: { x: SPAWN_X, y: SPAWN_Y, vx: SPAWN_VX, vy: SPAWN_VY, active: true },
    ballId: 1,
    respawnIn: 0,
    lines: [],
    nextLineId: 1,
    levels: { bounceValue: 0, maxLines: 0, bounciness: 0 },
    cash: 0,
    totalEarned: 0,
    totalPaidImpacts: 0,
    ballPaidBounces: 0,
    ballEarned: 0,
    ticksSincePaid: 0,
    maxResponsesInAnyTick: 0,
    events: [],
  };
}

/** Xorshift32 (13, 17, 5). The physics core consumes no draws; the
 *  generator exists so replays carry an explicit, inspectable seed. */
export function nextRandom(sim: SimState): number {
  let x = sim.rng | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  sim.rng = x >>> 0;
  return sim.rng / 4294967296;
}

export function retireLine(sim: SimState, line: LineBody, reason: LineRetireReason): void {
  const index = sim.lines.indexOf(line);
  if (index === -1) return;
  sim.lines.splice(index, 1);
  sim.events.push({ type: 'line-retired', tick: sim.tick, lineId: line.id, reason });
}

interface ResolvedHit extends SweepHit {
  line: LineBody | null;
}

/** Earliest approaching impact across walls and lines for one substep. */
function sweepAll(
  sim: SimState,
  px: number,
  py: number,
  dx: number,
  dy: number,
): ResolvedHit | null {
  const { vx, vy } = sim.ball;
  let best: ResolvedHit | null = null;
  const wall = sweepWalls(px, py, dx, dy, vx, vy);
  if (wall) best = { ...wall, line: null };
  for (const line of sim.lines) {
    const hit = sweepSegment(px, py, dx, dy, vx, vy, line.ax, line.ay, line.bx, line.by);
    if (!hit) continue;
    if (
      !best ||
      hit.t < best.t - 1e-9 ||
      (Math.abs(hit.t - best.t) <= 1e-9 && best.line !== null && line.id < best.line.id)
    ) {
      // Walls win ties outright (they are already in `best` with line null,
      // and a line only replaces a wall on a strictly smaller t above).
      best = { ...hit, line };
    }
  }
  return best;
}

/** Earliest impact along the whole tick displacement, subdivided so no
 *  substep travels further than MAX_SUBSTEP_TRAVEL units. */
function earliestHit(sim: SimState, dx: number, dy: number): ResolvedHit | null {
  const dist = Math.hypot(dx, dy);
  const subs = Math.max(1, Math.ceil(dist / MAX_SUBSTEP_TRAVEL));
  const sdx = dx / subs;
  const sdy = dy / subs;
  let cx = sim.ball.x;
  let cy = sim.ball.y;
  for (let s = 0; s < subs; s++) {
    const hit = sweepAll(sim, cx, cy, sdx, sdy);
    if (hit) return { ...hit, t: (s + hit.t) / subs };
    cx += sdx;
    cy += sdy;
  }
  return null;
}

function resolveHit(sim: SimState, hit: ResolvedHit): void {
  const ball = sim.ball;
  const vn = ball.vx * hit.nx + ball.vy * hit.ny;
  if (vn >= -1e-6) return; // separating/tangential: filtered earlier, safety net
  const e = hit.line ? bouncinessRestitution(sim.levels.bounciness) : WALL_RESTITUTION;
  ball.vx -= (1 + e) * vn * hit.nx;
  ball.vy -= (1 + e) * vn * hit.ny;
  const incoming = -vn;
  const outgoing = e * incoming;

  if (!hit.line) {
    sim.events.push({
      type: 'contact',
      tick: sim.tick,
      surface: 'wall',
      lineId: null,
      x: ball.x,
      y: ball.y,
      nx: hit.nx,
      ny: hit.ny,
      incomingNormalSpeed: incoming,
      outgoingNormalSpeed: outgoing,
      paid: false,
      amount: 0,
      genuine: true,
    });
    return;
  }

  const line = hit.line;
  if (line.contactActive) {
    // Resting resolution: Astra — no collision event, no payment.
    return;
  }
  // Genuine distinct impact: pay the FULL flat Bounce Value.
  line.contactActive = true;
  line.restTicks = 0;
  const amount = bounceValuePay(sim.levels.bounceValue);
  sim.cash += amount;
  sim.totalEarned += amount;
  sim.totalPaidImpacts += 1;
  sim.ballPaidBounces += 1;
  sim.ballEarned += amount;
  sim.ticksSincePaid = 0;
  line.paidImpacts += 1;
  sim.events.push({
    type: 'contact',
    tick: sim.tick,
    surface: 'line',
    lineId: line.id,
    x: ball.x,
    y: ball.y,
    nx: hit.nx,
    ny: hit.ny,
    incomingNormalSpeed: incoming,
    outgoingNormalSpeed: outgoing,
    paid: true,
    amount,
    genuine: true,
  });
  if (line.paidImpacts >= LINE_MAX_PAID_IMPACTS) retireLine(sim, line, 'FIVE_IMPACTS');
  else if (outgoing < WEAK_IMPACT_NORMAL_SPEED) retireLine(sim, line, 'WEAK_IMPACT');
}

function moveBall(sim: SimState): void {
  const ball = sim.ball;
  let remaining = 1;
  let responses = 0;
  let lastLine: LineBody | null = null;
  while (remaining > 1e-9) {
    const dx = ball.vx * DT * remaining;
    const dy = ball.vy * DT * remaining;
    const hit = earliestHit(sim, dx, dy);
    if (!hit) {
      ball.x += dx;
      ball.y += dy;
      break;
    }
    ball.x += dx * hit.t + hit.nx * PUSH_OUT;
    ball.y += dy * hit.t + hit.ny * PUSH_OUT;
    resolveHit(sim, hit);
    if (hit.line) lastLine = hit.line;
    responses += 1;
    if (responses > sim.maxResponsesInAnyTick) sim.maxResponsesInAnyTick = responses;
    remaining *= 1 - hit.t;
    if (responses >= MAX_RESPONSES_PER_TICK) {
      // Emergency recovery (Astra): every valid impact reached has been
      // paid; retire the last drawn line involved and drop the rest of
      // this tick so a narrow trap can never loop forever.
      if (lastLine && sim.lines.includes(lastLine)) retireLine(sim, lastLine, 'EMERGENCY');
      break;
    }
  }
}

function spawnBall(sim: SimState): void {
  sim.ball.x = SPAWN_X;
  sim.ball.y = SPAWN_Y;
  sim.ball.vx = SPAWN_VX;
  sim.ball.vy = SPAWN_VY;
  sim.ball.active = true;
  sim.ballId += 1;
  sim.ballPaidBounces = 0;
  sim.ballEarned = 0;
  sim.ticksSincePaid = 0;
  sim.events.push({ type: 'ball-spawned', tick: sim.tick, ballId: sim.ballId });
}

function exitBall(sim: SimState, reason: 'FELL' | 'STUCK'): void {
  sim.events.push({
    type: 'ball-exited',
    tick: sim.tick,
    ballId: sim.ballId,
    reason,
    paidBounces: sim.ballPaidBounces,
    earned: sim.ballEarned,
  });
  sim.ball.active = false;
  sim.respawnIn = RESPAWN_TICKS;
}

/**
 * Advance the simulation by exactly one tick.
 * `applyInputs` runs at phase 3 (queued line commits / purchases effects
 * that must land inside the tick order); it is how the flow layer and the
 * tests feed tick-indexed inputs deterministically (PHY-15/16).
 */
export function stepSimulation(sim: SimState, applyInputs?: (sim: SimState) => void): void {
  sim.tick += 1;
  const ball = sim.ball;

  // 1 — expire lines.
  for (const line of [...sim.lines]) {
    if (sim.tick - line.bornTick >= LINE_LIFETIME_TICKS) retireLine(sim, line, 'EXPIRED');
  }

  // 2 — respawns: exactly RESPAWN_TICKS empty ticks between exit and spawn.
  if (!ball.active) {
    if (sim.respawnIn <= 0) spawnBall(sim);
    else sim.respawnIn -= 1;
  }

  // 3 — queued inputs.
  if (applyInputs) applyInputs(sim);

  if (ball.active) {
    // 4 — gravity (exactly +10 u/s of vy per tick).
    ball.vy += GRAVITY * DT;
    // 5 — clamp speed.
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > MAX_SPEED) {
      const f = MAX_SPEED / speed;
      ball.vx *= f;
      ball.vy *= f;
    }
    // 6 — move with swept collision detection.
    moveBall(sim);
  }

  // 7 — contact bookkeeping: re-arm by separation, rest dissolve, stuck.
  if (ball.active) {
    sim.ticksSincePaid += 1;
    const dissolving: LineBody[] = [];
    for (const line of sim.lines) {
      if (!line.contactActive) continue;
      const near = closestPointOnSegment(ball.x, ball.y, line.ax, line.ay, line.bx, line.by);
      if (near.dist >= REARM_DISTANCE) {
        line.contactActive = false;
        line.restTicks = 0;
      } else {
        line.restTicks += 1;
        if (line.restTicks >= REST_DISSOLVE_TICKS) dissolving.push(line);
      }
    }
    for (const line of dissolving) retireLine(sim, line, 'BALL_AT_REST');
    if (sim.ticksSincePaid >= STUCK_TICKS) exitBall(sim, 'STUCK');
  } else {
    for (const line of sim.lines) {
      line.contactActive = false;
      line.restTicks = 0;
    }
  }

  // 8 — bottom exit.
  if (ball.active && ball.y >= EXIT_Y) exitBall(sim, 'FELL');
}

/** Drain the events accumulated since the last call. */
export function drainEvents(sim: SimState): SimEvent[] {
  const out = sim.events;
  sim.events = [];
  return out;
}

/** Stable snapshot string for replay/determinism comparisons (PHY-15/16). */
export function simulationSnapshot(sim: SimState): string {
  return JSON.stringify({
    tick: sim.tick,
    rng: sim.rng,
    cash: sim.cash,
    levels: sim.levels,
    ball: sim.ball,
    ballId: sim.ballId,
    lines: sim.lines.map((l) => [l.id, l.ax, l.ay, l.bx, l.by, l.paidImpacts]),
    totalEarned: sim.totalEarned,
    totalPaidImpacts: sim.totalPaidImpacts,
  });
}

export { BALL_RADIUS };
