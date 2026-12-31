/**
 * خط وكرة renderer — Neon's "Chalk & Brass" on Canvas 2D.
 *
 * Performance contract: the field and the ball are pre-baked sprites; no
 * shadowBlur, no filters, no per-frame gradients; floating labels, rings
 * and sparks come from fixed object pools (12 / 8 / 24). The renderer
 * consumes RenderFrame + FxEvent only — it never touches game state.
 */
import { FIELD_HEIGHT, FIELD_WIDTH } from './config.ts';
import type { FxEvent, RenderFrame } from './state.ts';

const IVORY = '#F5EFE6';
const TERRACOTTA = '#E06D4F';
const BRASS = '#F59E0B';
const CREAM = '#FEF3C7';
const INK = '#141311';
const DUST = 'rgba(217,119,6,0.20)';

const BALL_DRAW_RADIUS = 12; // visual radius (mock + Neon: 24 dp orb)
const BAKE = 2; // sprite supersampling

interface FloatLabel {
  active: boolean;
  x: number;
  y: number;
  text: string;
  bornMs: number;
  big: boolean;
}

interface Ring {
  active: boolean;
  x: number;
  y: number;
  bornMs: number;
  paid: boolean;
  soundOff: boolean;
}

interface Spark {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bornMs: number;
}

export interface RenderOptions {
  reducedMotion: boolean;
  soundOn: boolean;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Pre-baked field: vertical charcoal gradient + 3% paper tooth. */
function bakeField(): HTMLCanvasElement {
  const c = makeCanvas(FIELD_WIDTH * BAKE, FIELD_HEIGHT * BAKE);
  const g = c.getContext('2d')!;
  g.scale(BAKE, BAKE);
  const grad = g.createLinearGradient(0, 0, 0, FIELD_HEIGHT);
  grad.addColorStop(0, '#1B1917');
  grad.addColorStop(1, '#141311');
  g.fillStyle = grad;
  g.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
  // Paper tooth: sparse low-alpha specks, baked once.
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * FIELD_WIDTH;
    const y = Math.random() * FIELD_HEIGHT;
    g.fillStyle = Math.random() > 0.5 ? 'rgba(255,250,238,0.030)' : 'rgba(0,0,0,0.05)';
    g.fillRect(x, y, 1.1, 1.1);
  }
  // Faint top light line, echoing the frame catchlight.
  g.fillStyle = 'rgba(254,243,199,0.05)';
  g.fillRect(0, 0, FIELD_WIDTH, 1);
  return c;
}

/** Pre-baked brass orb with a 135° specular highlight. */
function bakeBall(): HTMLCanvasElement {
  const size = BALL_DRAW_RADIUS * 2 * BAKE + 8;
  const c = makeCanvas(size, size);
  const g = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const r = BALL_DRAW_RADIUS * BAKE;
  const grad = g.createRadialGradient(
    cx - r * 0.35,
    cy - r * 0.4,
    r * 0.1,
    cx,
    cy,
    r * 1.05,
  );
  grad.addColorStop(0, '#FEF3C7');
  grad.addColorStop(0.55, '#F59E0B');
  grad.addColorStop(1, '#92400E');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(253,230,138,0.55)';
  g.lineWidth = 1.5 * BAKE;
  g.beginPath();
  g.arc(cx, cy, r - 0.75 * BAKE, 0, Math.PI * 2);
  g.stroke();
  return c;
}

export class BounceRenderer {
  private fieldSprite: HTMLCanvasElement;
  private ballSprite: HTMLCanvasElement;
  private labels: FloatLabel[] = Array.from({ length: 12 }, () => ({
    active: false,
    x: 0,
    y: 0,
    text: '',
    bornMs: 0,
    big: false,
  }));
  private rings: Ring[] = Array.from({ length: 8 }, () => ({
    active: false,
    x: 0,
    y: 0,
    bornMs: 0,
    paid: false,
    soundOff: false,
  }));
  private sparks: Spark[] = Array.from({ length: 24 }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    bornMs: 0,
  }));
  private labelFlip = false;
  private lastLabel: { x: number; y: number; at: number } | null = null;
  private squash: { at: number; nx: number; ny: number } | null = null;
  private trail: { x: number; y: number; at: number }[] = [];
  private edgeGlowAt = -Infinity;

  constructor() {
    this.fieldSprite = bakeField();
    this.ballSprite = bakeBall();
  }

  /** Size the backing store to the element (DPR clamped at 2). */
  resize(canvas: HTMLCanvasElement): void {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round((rect.width * FIELD_HEIGHT / FIELD_WIDTH) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  private spawnLabel(x: number, y: number, text: string, nowMs: number, big: boolean): void {
    const slot = this.labels.find((l) => !l.active) ?? this.labels[0]!;
    let ox = 0;
    let oy = 0;
    if (this.lastLabel && nowMs - this.lastLabel.at < 300 && Math.abs(x - this.lastLabel.x) < 40) {
      this.labelFlip = !this.labelFlip;
      ox = this.labelFlip ? 16 : -16;
      oy = -8;
    }
    slot.active = true;
    slot.x = x + ox;
    slot.y = y + oy;
    slot.text = text;
    slot.bornMs = nowMs;
    slot.big = big;
    this.lastLabel = { x: slot.x, y: slot.y, at: nowMs };
  }

  private ingestFx(fx: FxEvent[], nowMs: number, opts: RenderOptions): void {
    for (const ev of fx) {
      if (ev.type === 'edge-glow') {
        this.edgeGlowAt = nowMs;
      } else if (ev.type === 'ball-exited') {
        if (ev.earned > 0) this.spawnLabel(ev.x, 612, `+${ev.earned}`, nowMs, false);
      } else if (ev.type === 'contact') {
        const ring = this.rings.find((r) => !r.active) ?? this.rings[0]!;
        ring.active = true;
        ring.x = ev.x;
        ring.y = ev.y;
        ring.bornMs = nowMs;
        ring.paid = ev.paid;
        ring.soundOff = !opts.soundOn;
        if (ev.paid) {
          this.squash = { at: nowMs, nx: ev.nx, ny: ev.ny };
          this.spawnLabel(ev.x, ev.y - 22, `+${ev.amount}`, nowMs, false);
          if (!opts.reducedMotion) {
            const count = 4 + Math.floor(Math.random() * 2);
            let spawned = 0;
            for (const s of this.sparks) {
              if (spawned >= count) break;
              if (s.active) continue;
              const spread = (Math.random() - 0.5) * 1.6;
              const speed = 40 + Math.random() * 70;
              s.active = true;
              s.x = ev.x;
              s.y = ev.y;
              s.vx = (ev.nx + spread * -ev.ny) * speed;
              s.vy = (ev.ny + spread * ev.nx) * speed;
              s.bornMs = nowMs;
              spawned += 1;
            }
          }
        }
      }
    }
  }

  draw(canvas: HTMLCanvasElement, frame: RenderFrame, fx: FxEvent[], nowMs: number, opts: RenderOptions): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.ingestFx(fx, nowMs, opts);
    const scale = canvas.width / FIELD_WIDTH;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
    ctx.drawImage(this.fieldSprite, 0, 0, FIELD_WIDTH, FIELD_HEIGHT);

    // ---- lines
    for (const line of frame.lines) this.drawLine(ctx, line, nowMs, opts);

    // ---- pending ghost (a line waiting for the ball to clear)
    if (frame.pendingGhost) {
      const g = frame.pendingGhost;
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = IVORY;
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(g.ax, g.ay);
      ctx.lineTo(g.bx, g.by);
      ctx.stroke();
      ctx.restore();
    }

    // ---- coach ghost: a tilted line + tracing finger under a waiting ball
    if (frame.coachGhost && frame.ball.visible) this.drawCoach(ctx, nowMs, opts);

    // ---- drawing preview
    if (frame.preview) this.drawPreview(ctx, frame.preview, nowMs);

    // ---- two-tap anchor
    if (frame.tapAnchor) {
      ctx.save();
      ctx.fillStyle = BRASS;
      ctx.beginPath();
      ctx.arc(frame.tapAnchor.x, frame.tapAnchor.y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(245,158,11,0.6)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(frame.tapAnchor.x, frame.tapAnchor.y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // ---- trail (behind the ball)
    const ball = frame.ball;
    if (ball.visible && !opts.reducedMotion) {
      const speed = Math.hypot(ball.vx, ball.vy);
      if (speed > 60) {
        this.trail.push({ x: ball.x, y: ball.y, at: nowMs });
        if (this.trail.length > 40) this.trail.shift();
      } else if (this.trail.length) {
        this.trail.shift();
      }
      const sizes = [7, 6, 5, 4, 3];
      const alphas = [0.3, 0.24, 0.18, 0.12, 0.07];
      for (let k = 0; k < 5; k++) {
        const target = nowMs - (k + 1) * 36;
        let best: { x: number; y: number; at: number } | null = null;
        for (const p of this.trail) if (p.at <= target) best = p;
        if (!best) continue;
        ctx.save();
        ctx.globalAlpha = alphas[k]!;
        ctx.fillStyle = BRASS;
        ctx.beginPath();
        ctx.arc(best.x, best.y, sizes[k]! / 2 + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      while (this.trail.length && nowMs - this.trail[0]!.at > 400) this.trail.shift();
    } else {
      this.trail.length = 0;
    }

    // ---- ball
    if (ball.visible) {
      let sx = 1;
      let sy = 1;
      let angle = 0;
      if (this.squash && !opts.reducedMotion) {
        const age = nowMs - this.squash.at;
        if (age < 55) {
          sx = 1.24;
          sy = 0.78;
        } else if (age < 165) {
          const f = 1 - (age - 55) / 110;
          sx = 1 + 0.24 * f;
          sy = 1 - 0.22 * f;
        } else {
          this.squash = null;
        }
        if (this.squash) angle = Math.atan2(this.squash.ny, this.squash.nx) + Math.PI / 2;
      }
      const bob = ball.waiting ? Math.sin(nowMs / 480) * 2 : 0;
      const size = BALL_DRAW_RADIUS * 2 + 4;
      ctx.save();
      ctx.translate(ball.x, ball.y + bob);
      ctx.rotate(angle);
      ctx.scale(sx, sy);
      ctx.drawImage(this.ballSprite, -size / 2, -size / 2, size, size);
      ctx.restore();
    } else {
      // Respawn drop marker at the spawn point.
      const pulse = 0.35 + 0.25 * Math.sin(nowMs / 300);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = BRASS;
      ctx.beginPath();
      ctx.moveTo(180 - 6, 14);
      ctx.lineTo(180 + 6, 14);
      ctx.lineTo(180, 24);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // ---- sparks
    for (const s of this.sparks) {
      if (!s.active) continue;
      const age = nowMs - s.bornMs;
      if (age > 260) {
        s.active = false;
        continue;
      }
      const t = age / 1000;
      ctx.save();
      ctx.globalAlpha = 1 - age / 260;
      ctx.fillStyle = CREAM;
      ctx.fillRect(s.x + s.vx * t - 1, s.y + s.vy * t - 1, 2, 2);
      ctx.restore();
    }

    // ---- impact rings
    for (const r of this.rings) {
      if (!r.active) continue;
      const duration = r.soundOff ? 180 : 220;
      const age = nowMs - r.bornMs;
      if (age > duration) {
        r.active = false;
        continue;
      }
      const f = age / duration;
      ctx.save();
      if (opts.reducedMotion) {
        ctx.globalAlpha = 0.5 * (1 - f);
        ctx.strokeStyle = r.paid ? BRASS : '#8C857B';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 14, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.globalAlpha = 0.8 * (1 - f);
        ctx.strokeStyle = r.paid ? BRASS : '#8C857B';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 4 + 13 * f, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // ---- floating +N labels
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const l of this.labels) {
      if (!l.active) continue;
      const age = nowMs - l.bornMs;
      if (age > 620) {
        l.active = false;
        continue;
      }
      const rise = opts.reducedMotion ? 0 : 36 * easeOut(age / 620);
      const alpha = age > 380 ? 1 - (age - 380) / 240 : 1;
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = `800 ${l.big ? 19 : 15}px system-ui, sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      const y = l.y - rise;
      ctx.strokeText(l.text, l.x, y);
      ctx.fillStyle = CREAM;
      ctx.fillText(l.text, l.x, y);
    }
    ctx.restore();

    // ---- edge glow after an outside-area refusal
    if (nowMs - this.edgeGlowAt < 300) {
      const f = 1 - (nowMs - this.edgeGlowAt) / 300;
      ctx.save();
      ctx.globalAlpha = 0.55 * f;
      ctx.strokeStyle = TERRACOTTA;
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, FIELD_WIDTH - 3, FIELD_HEIGHT - 3);
      ctx.restore();
    }
  }

  private drawLine(
    ctx: CanvasRenderingContext2D,
    line: RenderFrame['lines'][number],
    nowMs: number,
    opts: RenderOptions,
  ): void {
    const msLeft = line.lifeLeft01 * 10000;
    // Ageing layers (coordination): Neon's terracotta shift + thinning in
    // the last 1000 ms, Claude's dashed pattern in the same window, and
    // Astra's final-600 ms fade.
    let core = IVORY;
    let width = 4.5;
    let alpha = 1;
    let dashed = line.state === 'resting';
    if (msLeft <= 1000) {
      const f = 1 - msLeft / 1000; // 0 fresh-in-window → 1 at expiry
      core = mixColor([245, 239, 230], [224, 109, 79], f);
      width = 4.5 - 1.5 * f;
      dashed = true;
      if (msLeft <= 350) width = Math.max(1.5, 3 - 1.5 * (1 - msLeft / 350));
    }
    if (msLeft < 600) alpha = Math.max(0, msLeft / 600);
    if (line.state === 'marked') alpha *= 0.55 + 0.45 * Math.sin(nowMs / 90);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    if (dashed && !opts.reducedMotion) ctx.setLineDash([6, 5]);
    // Dust pass.
    ctx.strokeStyle = DUST;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(line.ax, line.ay);
    ctx.lineTo(line.bx, line.by);
    ctx.stroke();
    // Core pass.
    ctx.strokeStyle = core;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(line.ax, line.ay);
    ctx.lineTo(line.bx, line.by);
    ctx.stroke();
    ctx.setLineDash([]);
    // Brass pin-dots at both endpoints.
    ctx.fillStyle = BRASS;
    for (const [px, py] of [
      [line.ax, line.ay],
      [line.bx, line.by],
    ] as const) {
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // About-to-be-replaced cross mark at the midpoint.
    if (line.state === 'marked') {
      const mx = (line.ax + line.bx) / 2;
      const my = (line.ay + line.by) / 2;
      ctx.strokeStyle = TERRACOTTA;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(mx - 5, my - 5);
      ctx.lineTo(mx + 5, my + 5);
      ctx.moveTo(mx + 5, my - 5);
      ctx.lineTo(mx - 5, my + 5);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPreview(
    ctx: CanvasRenderingContext2D,
    preview: NonNullable<RenderFrame['preview']>,
    nowMs: number,
  ): void {
    void nowMs;
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = preview.valid ? IVORY : TERRACOTTA;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 5]);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(preview.ax, preview.ay);
    ctx.lineTo(preview.bx, preview.by);
    ctx.stroke();
    ctx.setLineDash([]);
    // Hollow brass ring floating above the fingertip.
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = BRASS;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(preview.bx, preview.by - 28, 10, 0, Math.PI * 2);
    ctx.stroke();
    // Stop mark at the truncated end when the drag exceeds max length.
    if (preview.tooLong) {
      const dx = preview.bx - preview.ax;
      const dy = preview.by - preview.ay;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      ctx.strokeStyle = TERRACOTTA;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(preview.bx - nx * 7, preview.by - ny * 7);
      ctx.lineTo(preview.bx + nx * 7, preview.by + ny * 7);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCoach(ctx: CanvasRenderingContext2D, nowMs: number, opts: RenderOptions): void {
    // A tilted ghost line below the hanging ball + a finger tracing it.
    const ax = 105;
    const ay = 138;
    const bx = 255;
    const by = 166;
    const progress = opts.reducedMotion ? 1 : ((nowMs % 1700) / 1200 > 1 ? 1 : (nowMs % 1700) / 1200);
    const fx = ax + (bx - ax) * progress;
    const fy = ay + (by - ay) * progress;
    ctx.save();
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = IVORY;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(fx, fy);
    ctx.stroke();
    ctx.setLineDash([]);
    // Ghost finger: soft ring + dot at the tracing point.
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = CREAM;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(fx, fy, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = CREAM;
    ctx.beginPath();
    ctx.arc(fx, fy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function easeOut(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - c, 3);
}

function mixColor(a: [number, number, number], b: [number, number, number], f: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * f);
  const g = Math.round(a[1] + (b[1] - a[1]) * f);
  const bl = Math.round(a[2] + (b[2] - a[2]) * f);
  return `rgb(${r},${g},${bl})`;
}
