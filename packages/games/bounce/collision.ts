/**
 * خط وكرة collision geometry — swept circle-vs-capsule tests.
 *
 * A drawn segment is a capsule: the set of points within COLLISION_RADIUS
 * of the segment centreline (the radius already includes the ball radius
 * and the line half-thickness). The swept test is analytic — the moving
 * ball centre is ray-cast against the capsule boundary, which is made of
 * two offset segments and two endpoint circles. A candidate impact is
 * only valid while the ball is actually approaching the surface
 * (v·n < -1e-6); separating or perfectly tangential contact never
 * resolves and never pays (PHY-07).
 */
import { COLLISION_RADIUS, WALL_LEFT, WALL_RIGHT, WALL_TOP } from './config.ts';

export interface ClosestPoint {
  x: number;
  y: number;
  /** Projection parameter along the segment, clamped to [0, 1]. */
  u: number;
  dist: number;
}

export function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): ClosestPoint {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  const u = lenSq === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const x = ax + u * abx;
  const y = ay + u * aby;
  return { x, y, u, dist: Math.hypot(px - x, py - y) };
}

export interface SweepHit {
  /** Fraction of the swept displacement at the impact, in [0, 1]. */
  t: number;
  /** Unit outward normal at the impact point. */
  nx: number;
  ny: number;
}

const APPROACH_EPS = 1e-6;

/**
 * Earliest impact of a point moving by (dx, dy) against one capsule.
 * (vx, vy) is the current velocity, used only for approach filtering.
 * Returns null when there is no approaching impact along the path.
 */
export function sweepSegment(
  px: number,
  py: number,
  dx: number,
  dy: number,
  vx: number,
  vy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number = COLLISION_RADIUS,
): SweepHit | null {
  const start = closestPointOnSegment(px, py, ax, ay, bx, by);
  // Starting in contact: an impact at t=0 if the ball moves into the surface.
  if (start.dist <= radius + 1e-9) {
    let nx: number;
    let ny: number;
    if (start.dist > 1e-9) {
      nx = (px - start.x) / start.dist;
      ny = (py - start.y) / start.dist;
    } else {
      // Centre exactly on the centreline: oppose the velocity.
      const sp = Math.hypot(vx, vy) || 1;
      nx = -vx / sp;
      ny = -vy / sp;
    }
    if (vx * nx + vy * ny < -APPROACH_EPS) return { t: 0, nx, ny };
    if (start.dist < radius - 1e-9) {
      // Embedded and separating: no impact from this surface on this path.
      return null;
    }
    // Touching and separating/tangential: fall through — the analytic
    // crossings below are all exits, which the approach filter rejects.
  }

  let best: SweepHit | null = null;
  const consider = (t: number, nx: number, ny: number) => {
    if (t < -1e-9 || t > 1 + 1e-9) return;
    const tc = Math.min(1, Math.max(0, t));
    if (vx * nx + vy * ny >= -APPROACH_EPS) return;
    if (!best || tc < best.t) best = { t: tc, nx, ny };
  };

  // Endpoint circles.
  for (const [ex, ey] of [
    [ax, ay],
    [bx, by],
  ] as const) {
    const ox = px - ex;
    const oy = py - ey;
    const a = dx * dx + dy * dy;
    if (a === 0) continue;
    const b = 2 * (ox * dx + oy * dy);
    const c = ox * ox + oy * oy - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc < 0) continue;
    const t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t < -1e-9 || t > 1 + 1e-9) continue;
    const tc = Math.min(1, Math.max(0, t));
    const hx = px + dx * tc - ex;
    const hy = py + dy * tc - ey;
    const hl = Math.hypot(hx, hy) || 1;
    consider(tc, hx / hl, hy / hl);
  }

  // Offset faces: signed distance to the segment's supporting line.
  const abx = bx - ax;
  const aby = by - ay;
  const len = Math.hypot(abx, aby);
  if (len > 0) {
    const ux = abx / len;
    const uy = aby / len;
    const nx = -uy;
    const ny = ux;
    const s0 = (px - ax) * nx + (py - ay) * ny;
    const dn = dx * nx + dy * ny;
    if (dn !== 0) {
      for (const side of [1, -1] as const) {
        const t = (side * radius - s0) / dn;
        if (t < -1e-9 || t > 1 + 1e-9) continue;
        const tc = Math.min(1, Math.max(0, t));
        const hx = px + dx * tc;
        const hy = py + dy * tc;
        const w = (hx - ax) * ux + (hy - ay) * uy;
        if (w < -1e-9 || w > len + 1e-9) continue;
        consider(tc, side * nx, side * ny);
      }
    }
  }
  return best;
}

/** Swept impact against the three reflecting wall planes (centre planes). */
export function sweepWalls(
  px: number,
  py: number,
  dx: number,
  dy: number,
  vx: number,
  vy: number,
): SweepHit | null {
  let best: SweepHit | null = null;
  const consider = (t: number, nx: number, ny: number) => {
    if (t < -1e-9 || t > 1 + 1e-9) return;
    const tc = Math.min(1, Math.max(0, t));
    if (vx * nx + vy * ny >= -APPROACH_EPS) return;
    if (!best || tc < best.t) best = { t: tc, nx, ny };
  };
  if (dx < 0) consider((WALL_LEFT - px) / dx, 1, 0);
  if (dx > 0) consider((WALL_RIGHT - px) / dx, -1, 0);
  if (dy < 0) consider((WALL_TOP - py) / dy, 0, 1);
  return best;
}
