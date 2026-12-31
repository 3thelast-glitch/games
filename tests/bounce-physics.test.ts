/**
 * خط وكرة physics gates — Astra's PHY-01..PHY-18 with his exact expected
 * values, plus the two-segment bounciness fixture. Every expected number
 * here comes from Astra's reference design (KHAT-ADVISORS-ar.md); the
 * scenarios are arranged so the asserted impact lands on a known tick
 * with a known velocity (gravity adds exactly +10 u/s per tick).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitLine } from '../packages/games/bounce/drawing.ts';
import {
  createSimulation,
  drainEvents,
  simulationSnapshot,
  stepSimulation,
  type SimEvent,
  type SimState,
} from '../packages/games/bounce/simulation.ts';
import { BounceEngine } from '../packages/games/bounce/state.ts';

const EPS = 1e-6;
function close(actual: number, expected: number, eps = EPS): boolean {
  return Math.abs(actual - expected) <= eps;
}
function contacts(events: SimEvent[]) {
  return events.filter((e) => e.type === 'contact');
}
function place(sim: SimState, x: number, y: number, vx: number, vy: number): void {
  Object.assign(sim.ball, { x, y, vx, vy, active: true });
}

test('PHY-01 free fall: after 60 ticks pos (210,184.5) vel (60,600)', () => {
  const sim = createSimulation();
  for (let i = 0; i < 60; i++) stepSimulation(sim);
  assert.ok(close(sim.ball.x, 210), `x=${sim.ball.x}`);
  assert.ok(close(sim.ball.y, 184.5), `y=${sim.ball.y}`);
  assert.ok(close(sim.ball.vx, 60) && close(sim.ball.vy, 600));
});

test('PHY-02 horizontal bounce at e=0.60: (120,360) -> (120,-216)', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 40, ay: 300, bx: 320, by: 300 });
  // vy=350 becomes exactly 360 after this tick's gravity; impact is 2 units away.
  place(sim, 150, 286, 120, 350);
  drainEvents(sim);
  stepSimulation(sim);
  assert.ok(close(sim.ball.vx, 120) && close(sim.ball.vy, -216), `v=(${sim.ball.vx},${sim.ball.vy})`);
});

test('PHY-03 underside bounce: (120,-360) -> (120,216)', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 40, ay: 300, bx: 320, by: 300 });
  place(sim, 150, 314, 120, -370); // -370 + gravity = -360 at impact
  drainEvents(sim);
  stepSimulation(sim);
  assert.ok(close(sim.ball.vx, 120) && close(sim.ball.vy, 216), `v=(${sim.ball.vx},${sim.ball.vy})`);
});

test('PHY-04 45-degree bounce: (0,400) -> (320,80)', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 100, ay: 200, bx: 300, by: 400 }); // down-right at 45°
  // Ball above the segment at perpendicular distance 14.14: impact lands
  // inside the first tick with incoming velocity exactly (0,400).
  place(sim, 200, 280, 0, 390);
  drainEvents(sim);
  stepSimulation(sim);
  assert.ok(close(sim.ball.vx, 320, 1e-4), `vx=${sim.ball.vx}`);
  assert.ok(close(sim.ball.vy, 80, 1e-4), `vy=${sim.ball.vy}`);
});

test('PHY-05 max speed: a 960 u/s ball cannot tunnel through a line', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 40, ay: 300, bx: 320, by: 300 });
  place(sim, 180, 250, 0, 5000); // clamped to 960 in phase 5
  drainEvents(sim);
  let paid = false;
  for (let i = 0; i < 12 && !paid; i++) {
    stepSimulation(sim);
    paid = contacts(drainEvents(sim)).some((c) => c.type === 'contact' && c.paid);
    assert.ok(sim.ball.y < 300, `ball tunneled to y=${sim.ball.y}`);
  }
  assert.ok(paid, 'expected a paid contact');
  assert.ok(sim.ball.vy < 0, 'ball bounced back up');
});

test('PHY-06 rounded endpoint: radial reflection off the cap', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 100, ay: 300, bx: 200, by: 300 });
  // Centre starts 12.5 from the endpoint (200,300), falling at 390 (+10 gravity).
  // Contact at centre (206,289.61): normal (0.5,-0.866), incoming normal speed 346.4.
  place(sim, 206, 289.03, 0, 390);
  drainEvents(sim);
  stepSimulation(sim);
  const evs = contacts(drainEvents(sim));
  assert.equal(evs.length, 1);
  assert.ok(close(sim.ball.vx, 277.1, 2), `vx=${sim.ball.vx}`);
  assert.ok(close(sim.ball.vy, -79.9, 2), `vy=${sim.ball.vy}`);
});

test('PHY-07 tangential/separating contact: no false payment', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 40, ay: 400, bx: 320, by: 400 });
  place(sim, 180, 388, 0, -300); // touching the line, moving straight away
  drainEvents(sim);
  for (let i = 0; i < 10; i++) stepSimulation(sim);
  assert.equal(contacts(drainEvents(sim)).length, 0);
  assert.equal(sim.cash, 0);
  // Sliding parallel while touching the left wall plane: no wall event either.
  const sim2 = createSimulation();
  place(sim2, 10, 300, 0, 300);
  drainEvents(sim2);
  stepSimulation(sim2);
  assert.equal(contacts(drainEvents(sim2)).length, 0);
});

test('PHY-08 continuous resting contact pays exactly once', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 60, ay: 400, bx: 300, by: 400 });
  place(sim, 180, 388, 0, 0); // already touching, zero velocity
  drainEvents(sim);
  for (let i = 0; i < 240; i++) stepSimulation(sim);
  // The settling touch pays once; no continuous-contact duplicates follow.
  assert.equal(sim.totalPaidImpacts, 1);
  assert.equal(sim.cash, 1);
});

test('PHY-09 weak rebound pays once and retires the line', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 60, ay: 400, bx: 300, by: 400 });
  place(sim, 180, 385.5, 0, 0); // 2.5 units above the contact plane
  drainEvents(sim);
  let contactTick = -1;
  let reason = '';
  for (let i = 0; i < 60; i++) {
    stepSimulation(sim);
    for (const ev of drainEvents(sim)) {
      if (ev.type === 'contact' && ev.paid) contactTick = ev.tick;
      if (ev.type === 'line-retired') reason = ev.reason;
    }
  }
  assert.equal(contactTick, 8); // incoming 80 -> outgoing 48 < 60
  assert.equal(reason, 'WEAK_IMPACT');
  assert.equal(sim.cash, 1);
  assert.equal(sim.lines.length, 0);
});

test('PHY-10 side wall reflects without cash', () => {
  const sim = createSimulation();
  place(sim, 30, 300, -300, 0);
  drainEvents(sim);
  let wallHit = false;
  for (let i = 0; i < 12 && !wallHit; i++) {
    stepSimulation(sim);
    wallHit = contacts(drainEvents(sim)).some(
      (c) => c.type === 'contact' && c.surface === 'wall' && !c.paid,
    );
  }
  assert.ok(wallHit);
  assert.ok(sim.ball.vx > 0, `vx=${sim.ball.vx}`);
  assert.equal(sim.cash, 0);
});

test('PHY-11 the fifth paid impact pays, then retires the line at once', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 60, ay: 500, bx: 300, by: 500 });
  place(sim, 180, 200, 0, 0);
  drainEvents(sim);
  let paid = 0;
  let reason = '';
  for (let i = 0; i < 1200 && !reason; i++) {
    stepSimulation(sim);
    for (const ev of drainEvents(sim)) {
      if (ev.type === 'contact' && ev.paid) paid += 1;
      if (ev.type === 'line-retired') reason = ev.reason;
    }
  }
  assert.equal(paid, 5);
  assert.equal(reason, 'FIVE_IMPACTS');
  assert.equal(sim.cash, 5);
  assert.equal(sim.lines.length, 0);
});

test('PHY-12 drawing past capacity replaces the OLDEST line', () => {
  const sim = createSimulation(); // capacity 2 at Max Lines level 0
  const a = commitLine(sim, { ax: 40, ay: 200, bx: 200, by: 200 });
  const b = commitLine(sim, { ax: 40, ay: 300, bx: 200, by: 300 });
  const c = commitLine(sim, { ax: 40, ay: 400, bx: 200, by: 400 });
  assert.ok(a.ok && b.ok && c.ok);
  if (a.ok && b.ok && c.ok) {
    assert.equal(c.replacedLineId, a.lineId);
    assert.deepEqual(
      sim.lines.map((l) => l.id),
      [b.lineId, c.lineId],
    );
  }
  const retired = drainEvents(sim).filter((e) => e.type === 'line-retired');
  assert.equal(retired.length, 1);
  assert.ok(retired[0]!.type === 'line-retired' && retired[0]!.reason === 'REPLACED');
});

test('PHY-13 a line expires exactly at tick 1200', () => {
  const sim = createSimulation();
  sim.ball.active = false;
  sim.respawnIn = 100000; // park the ball: only expiry may act
  commitLine(sim, { ax: 40, ay: 300, bx: 320, by: 300 });
  for (let i = 0; i < 1199; i++) stepSimulation(sim);
  assert.equal(sim.lines.length, 1);
  stepSimulation(sim);
  assert.equal(sim.lines.length, 0);
  const retired = drainEvents(sim).filter((e) => e.type === 'line-retired');
  assert.equal(retired.length, 1);
  assert.ok(
    retired[0]!.type === 'line-retired' && retired[0]!.reason === 'EXPIRED' && retired[0]!.tick === 1200,
  );
});

test('PHY-14 respawn after exactly 48 empty ticks', () => {
  const sim = createSimulation();
  place(sim, 180, 649, 0, 100);
  let guard = 0;
  while (sim.ball.active && guard++ < 20) stepSimulation(sim);
  assert.equal(sim.ball.active, false);
  let empty = 0;
  guard = 0;
  while (!sim.ball.active && guard++ < 200) {
    stepSimulation(sim);
    if (!sim.ball.active) empty += 1;
  }
  assert.equal(empty, 48);
  assert.equal(sim.ball.active, true);
});

test('PHY-15 seed replay: identical inputs produce identical events and state', () => {
  const run = (): { snapshot: string; events: string } => {
    const sim = createSimulation(20261231);
    const script = new Map<number, { ax: number; ay: number; bx: number; by: number }[]>([
      [30, [{ ax: 60, ay: 320, bx: 300, by: 340 }]],
      [90, [{ ax: 80, ay: 460, bx: 280, by: 430 }]],
      [200, [{ ax: 100, ay: 240, bx: 260, by: 260 }]],
    ]);
    const all: SimEvent[] = [];
    for (let i = 0; i < 1500; i++) {
      stepSimulation(sim, (s) => {
        for (const stroke of script.get(s.tick) ?? []) commitLine(s, stroke);
      });
      all.push(...drainEvents(sim));
    }
    return { snapshot: simulationSnapshot(sim), events: JSON.stringify(all) };
  };
  const first = run();
  const second = run();
  assert.equal(second.snapshot, first.snapshot);
  assert.equal(second.events, first.events);
});

test('PHY-16 frame-rate independence: 25ms, 50ms and 12.5ms frames agree', () => {
  const run = (frameMs: number, frames: number): string => {
    const engine = new BounceEngine();
    for (let i = 0; i < frames; i++) engine.advance(frameMs);
    return simulationSnapshot(engine.sim);
  };
  const a = run(25, 120); // 3000 ms in 25 ms frames
  const b = run(50, 60); // 3000 ms in 50 ms frames
  const c = run(12.5, 240); // 3000 ms in 12.5 ms frames
  assert.equal(b, a);
  assert.equal(c, a);
});

test('PHY-17 narrow intersections never loop, NaN, or exceed 4 responses', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 100, ay: 300, bx: 180, by: 420 });
  commitLine(sim, { ax: 260, ay: 300, bx: 180, by: 420 }); // narrow V
  commitLine(sim, { ax: 90, ay: 480, bx: 270, by: 560 }); // crossed pair below
  commitLine(sim, { ax: 90, ay: 560, bx: 270, by: 480 });
  place(sim, 180, 200, 0, 0);
  for (let i = 0; i < 1200; i++) stepSimulation(sim);
  assert.ok(Number.isFinite(sim.ball.x) && Number.isFinite(sim.ball.y));
  assert.ok(Number.isFinite(sim.ball.vx) && Number.isFinite(sim.ball.vy));
  assert.ok(sim.maxResponsesInAnyTick <= 4, `responses=${sim.maxResponsesInAnyTick}`);
  assert.ok(sim.cash >= 0);
});

test('PHY-18 a Bounciness upgrade applies to existing lines on the next impact', () => {
  const sim = createSimulation();
  commitLine(sim, { ax: 60, ay: 500, bx: 300, by: 500 });
  place(sim, 180, 200, 0, 0);
  drainEvents(sim);
  const ratios: number[] = [];
  let upgraded = false;
  for (let i = 0; i < 1200 && ratios.length < 2; i++) {
    stepSimulation(sim);
    for (const ev of drainEvents(sim)) {
      if (ev.type === 'contact' && ev.paid) {
        ratios.push(ev.outgoingNormalSpeed / ev.incomingNormalSpeed);
        if (!upgraded) {
          upgraded = true;
          sim.levels.bounciness = 12; // purchase lands between ticks
        }
      }
    }
  }
  assert.equal(ratios.length, 2);
  assert.ok(close(ratios[0]!, 0.6, 1e-9), `first ratio=${ratios[0]}`);
  assert.ok(close(ratios[1]!, 0.96, 1e-9), `second ratio=${ratios[1]}`);
});

test('bounciness fixture: max restitution strikes the upper segment at tick 39', () => {
  const build = (level: number): SimState => {
    const sim = createSimulation();
    sim.levels.bounciness = level;
    commitLine(sim, { ax: 84, ay: 420, bx: 276, by: 420 }); // lower, id 1
    commitLine(sim, { ax: 84, ay: 260, bx: 276, by: 260 }); // upper, id 2
    place(sim, 180, 408, 0, 630);
    drainEvents(sim);
    return sim;
  };
  // Start restitution: the rebound apex never reaches the upper segment.
  const soft = build(0);
  for (let i = 0; i < 120; i++) {
    stepSimulation(soft);
    for (const ev of drainEvents(soft))
      assert.ok(!(ev.type === 'contact' && ev.lineId === 2), 'upper segment touched at e=0.60');
  }
  // Max restitution: the upper segment is struck exactly at tick 39.
  const hard = build(12);
  let upperTick = -1;
  for (let i = 0; i < 60 && upperTick < 0; i++) {
    stepSimulation(hard);
    for (const ev of drainEvents(hard))
      if (ev.type === 'contact' && ev.lineId === 2) upperTick = ev.tick;
  }
  assert.equal(upperTick, 39);
});
