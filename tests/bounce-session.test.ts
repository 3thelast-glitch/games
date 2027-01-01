/**
 * خط وكرة session-guard + takeover-save regressions — the two defects an
 * automated review (Codex, PR #182) found in the two-tab behaviour:
 *
 * 1. The guard's interval beat its own heartbeat BEFORE checking the other
 *    tab's, so on the heartbeat-only path (no BroadcastChannel) two tabs
 *    kept overwriting each other, each read its own id back, and both
 *    stayed "active", writing competing saves.
 * 2. takeover() never raised saveDue (pause() does), so a tab that lost
 *    the session stopped without a final save and every paid bounce
 *    since the last 1 s checkpoint was lost.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { claimSession } from '../packages/games/bounce/persistence.ts';
import { BounceEngine } from '../packages/games/bounce/state.ts';

function fakeLocalStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    length: 0,
  };
}

test('session guard: a superseded tab stops beating and deactivates (heartbeat path)', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const g = globalThis as Record<string, unknown>;
  const prevStorage = g.localStorage;
  const prevChannel = g.BroadcastChannel;
  g.localStorage = fakeLocalStorage();
  // Force the heartbeat-only path: no BroadcastChannel in this context.
  g.BroadcastChannel = class {
    constructor() {
      throw new Error('unavailable');
    }
  };
  try {
    let aTakeovers = 0;
    const a = claimSession(() => aTakeovers++);
    const b = claimSession(() => {});
    // Several heartbeat cycles pass; the older tab must notice the newer
    // claim, deactivate, and never overwrite the stored heartbeat again.
    // (Tick one interval at a time: a single large tick jumps the mocked
    // clock past the heartbeat freshness window, which real time never
    // does — each interval fires with the clock at its scheduled time.)
    for (let i = 0; i < 5; i++) mock.timers.tick(2000);
    assert.equal(a.active, false, 'older tab must deactivate after the newer claim');
    assert.equal(aTakeovers, 1, 'older tab is told exactly once');
    assert.equal(b.active, true, 'newer tab stays the single active session');
    const stored = JSON.parse(
      (g.localStorage as ReturnType<typeof fakeLocalStorage>).getItem('naqla-bounce-session')!,
    ) as { id: string };
    for (let i = 0; i < 3; i++) mock.timers.tick(2000);
    const later = JSON.parse(
      (g.localStorage as ReturnType<typeof fakeLocalStorage>).getItem('naqla-bounce-session')!,
    ) as { id: string };
    assert.equal(later.id, stored.id, 'the stored heartbeat is never overwritten by the old tab again');
    a.dispose();
    b.dispose();
  } finally {
    g.localStorage = prevStorage;
    g.BroadcastChannel = prevChannel;
    mock.timers.reset();
  }
});

test('takeover requests a final save so recent progress is not lost', () => {
  const engine = new BounceEngine();
  assert.equal(engine.saveDue, false);
  engine.takeover();
  assert.equal(engine.runState, 'inactiveWindow');
  assert.equal(
    engine.saveDue,
    true,
    'takeover must raise saveDue, exactly like pause() does',
  );
});
