/**
 * خط وكرة economy benchmark — Astra's reference player against his gates.
 *
 * Usage: node --import tsx scripts/benchmark-bounce.ts [seed] [maxMinutes]
 *
 * The reference player (Astra's definition): every 180 ticks draw one
 * horizontal 192-unit segment centred on the ball's X (clamped 100..260),
 * with Y cycling 368 / 448 / 528; buy upgrades in the balanced rotation
 * Bounce Value → Max Lines → Bounciness → … whenever the next in rotation
 * is affordable. A single-seed run is indicative evidence only — Astra's
 * gates quote a 10-seed median; run several seeds to compare.
 *
 * Gates checked: first Bounce Value purchase ≤ 15 s; paid impacts
 * ≥ 900 by minute 10 and ≥ 2600 by minute 30; full caps ≤ 65 minutes.
 */
import { commitLine } from '../packages/games/bounce/drawing.ts';
import { buyUpgrade, type UpgradeId } from '../packages/games/bounce/economy.ts';
import { createSimulation, stepSimulation } from '../packages/games/bounce/simulation.ts';

const seed = Number(process.argv[2] ?? 20261231);
const maxMinutes = Number(process.argv[3] ?? 90);
const TICKS_PER_MINUTE = 120 * 60;
const DRAW_EVERY_TICKS = 180;
const SEGMENT_HALF = 96;
const Y_CYCLE = [368, 448, 528];

const sim = createSimulation(seed);
// Astra's balanced order is the 4-cycle BV → ML → B → BV (×12 = 48 buys:
// Bounce Value appears twice per cycle, matching its 24 levels).
const rotation: UpgradeId[] = ['bounceValue', 'maxLines', 'bounciness', 'bounceValue'];
let rotationIndex = 0;
let drawIndex = 0;
let firstBvPurchaseTick = -1;
let impactsAt10 = -1;
let impactsAt30 = -1;
let cappedTick = -1;
const maxTick = maxMinutes * TICKS_PER_MINUTE;

const allCapped = (): boolean =>
  sim.levels.bounceValue >= 24 && sim.levels.maxLines >= 12 && sim.levels.bounciness >= 12;

for (let tick = 0; tick < maxTick; tick++) {
  // Reference player acts between ticks: buy, then draw on schedule.
  for (;;) {
    const next = rotation[rotationIndex % rotation.length]!;
    const before = sim.levels[next];
    const result = buyUpgrade(sim, next);
    if (!result.ok) break;
    if (next === 'bounceValue' && firstBvPurchaseTick < 0) firstBvPurchaseTick = sim.tick;
    if (sim.levels[next] === before) break; // safety, never expected
    rotationIndex += 1;
    // Skip capped entries in the rotation.
    let guard = 0;
    while (guard++ < 3) {
      const candidate = rotation[rotationIndex % rotation.length]!;
      const cap = candidate === 'bounceValue' ? 24 : 12;
      if (sim.levels[candidate] < cap) break;
      rotationIndex += 1;
    }
  }
  if (tick % DRAW_EVERY_TICKS === 0 && sim.ball.active) {
    const cx = Math.min(260, Math.max(100, sim.ball.x));
    const y = Y_CYCLE[drawIndex % Y_CYCLE.length]!;
    drawIndex += 1;
    commitLine(sim, { ax: cx - SEGMENT_HALF, ay: y, bx: cx + SEGMENT_HALF, by: y });
  }
  stepSimulation(sim);
  if (impactsAt10 < 0 && sim.tick >= 10 * TICKS_PER_MINUTE) impactsAt10 = sim.totalPaidImpacts;
  if (impactsAt30 < 0 && sim.tick >= 30 * TICKS_PER_MINUTE) impactsAt30 = sim.totalPaidImpacts;
  if (allCapped()) {
    cappedTick = sim.tick;
    break;
  }
}

const minutes = (tick: number): string => (tick < 0 ? '—' : (tick / TICKS_PER_MINUTE).toFixed(2));
console.log(`seed=${seed}`);
console.log(`first Bounce Value purchase: ${minutes(firstBvPurchaseTick)} min (gate ≤ 0.25)`);
console.log(`paid impacts by minute 10: ${impactsAt10} (gate ≥ 900)`);
console.log(`paid impacts by minute 30: ${impactsAt30} (gate ≥ 2600)`);
console.log(`full caps at: ${minutes(cappedTick)} min (gate ≤ 65)`);
console.log(
  `final: cash=${sim.cash} totalEarned=${sim.totalEarned} totalPaidImpacts=${sim.totalPaidImpacts} levels=${JSON.stringify(sim.levels)}`,
);
