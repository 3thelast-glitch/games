/**
 * خط وكرة drawing rules — one drag is one straight segment.
 *
 * Validation is pure (validateStroke mutates nothing); commitLine applies
 * a valid stroke. Invalid strokes NEVER recycle an existing line: all
 * rejection checks run before the capacity check removes the oldest line.
 */
import {
  DRAW_AREA,
  LINE_BALL_CLEARANCE,
  LINE_DUPLICATE_TOLERANCE,
  LINE_MAX_LENGTH,
  LINE_MIN_LENGTH,
} from './config.ts';
import { closestPointOnSegment } from './collision.ts';
import { maxLinesCapacity } from './economy.ts';
import { retireLine, type LineBody, type SimState } from './simulation.ts';

export interface Stroke {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export type LineResult =
  | { ok: true; lineId: number; clamped: boolean; replacedLineId: number | null }
  | {
      ok: false;
      reason: 'TOO_SHORT' | 'TOO_CLOSE' | 'DUPLICATE';
      clamped: boolean;
    };

/** Clamp a point into the drawing area; reports whether anything moved. */
export function clampToDrawArea(x: number, y: number): { x: number; y: number; clamped: boolean } {
  const cx = Math.min(DRAW_AREA.maxX, Math.max(DRAW_AREA.minX, x));
  const cy = Math.min(DRAW_AREA.maxY, Math.max(DRAW_AREA.minY, y));
  return { x: cx, y: cy, clamped: cx !== x || cy !== y };
}

/**
 * Normalise a raw stroke: clamp endpoints into the drawing area and
 * truncate an over-long segment along its own direction (never reject
 * for length above the maximum — Astra truncates).
 */
export function normalizeStroke(raw: Stroke): { stroke: Stroke; clamped: boolean } {
  const a = clampToDrawArea(raw.ax, raw.ay);
  const b = clampToDrawArea(raw.bx, raw.by);
  let clamped = a.clamped || b.clamped;
  let bx = b.x;
  let by = b.y;
  const dx = bx - a.x;
  const dy = by - a.y;
  const len = Math.hypot(dx, dy);
  if (len > LINE_MAX_LENGTH) {
    const f = LINE_MAX_LENGTH / len;
    bx = a.x + dx * f;
    by = a.y + dy * f;
    clamped = true;
  }
  return { stroke: { ax: a.x, ay: a.y, bx, by }, clamped };
}

function endpointsMatch(a: Stroke, b: LineBody): boolean {
  const tol = LINE_DUPLICATE_TOLERANCE;
  const same =
    Math.hypot(a.ax - b.ax, a.ay - b.ay) <= tol && Math.hypot(a.bx - b.bx, a.by - b.by) <= tol;
  const reversed =
    Math.hypot(a.ax - b.bx, a.ay - b.by) <= tol && Math.hypot(a.bx - b.ax, a.by - b.ay) <= tol;
  return same || reversed;
}

/**
 * Validate a normalised stroke against the current field.
 * Returns the rejection reason, or null when the stroke may commit.
 */
export function validateStroke(
  sim: SimState,
  stroke: Stroke,
): 'TOO_SHORT' | 'TOO_CLOSE' | 'DUPLICATE' | null {
  const len = Math.hypot(stroke.bx - stroke.ax, stroke.by - stroke.ay);
  if (len < LINE_MIN_LENGTH) return 'TOO_SHORT';
  if (sim.ball.active) {
    const near = closestPointOnSegment(sim.ball.x, sim.ball.y, stroke.ax, stroke.ay, stroke.bx, stroke.by);
    if (near.dist < LINE_BALL_CLEARANCE) return 'TOO_CLOSE';
  }
  for (const line of sim.lines) if (endpointsMatch(stroke, line)) return 'DUPLICATE';
  return null;
}

/**
 * Commit a raw stroke. On success the line is added with bornTick = the
 * current tick; when the field is at capacity the OLDEST line retires
 * first (reason REPLACED) and its id is reported.
 */
export function commitLine(sim: SimState, raw: Stroke): LineResult {
  const { stroke, clamped } = normalizeStroke(raw);
  const rejection = validateStroke(sim, stroke);
  if (rejection) return { ok: false, reason: rejection, clamped };

  let replacedLineId: number | null = null;
  const capacity = maxLinesCapacity(sim.levels.maxLines);
  if (sim.lines.length >= capacity) {
    const oldest = sim.lines[0]!;
    replacedLineId = oldest.id;
    retireLine(sim, oldest, 'REPLACED');
  }
  const line: LineBody = {
    id: sim.nextLineId++,
    ax: stroke.ax,
    ay: stroke.ay,
    bx: stroke.bx,
    by: stroke.by,
    bornTick: sim.tick,
    paidImpacts: 0,
    contactActive: false,
    restTicks: 0,
  };
  sim.lines.push(line);
  sim.events.push({ type: 'line-added', tick: sim.tick, lineId: line.id, replacedLineId });
  return { ok: true, lineId: line.id, clamped, replacedLineId };
}
