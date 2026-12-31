/**
 * خط وكرة sound — a small WebAudio synth, no assets (Neon's direction).
 *
 * Bounce: a warm woodblock/kalimba plink that steps UP a pentatonic
 * scale with each consecutive paid bounce and resets after 1.5 s of
 * falling silence. Purchase: a coin-clink plus a watchmaker ratchet.
 * The AudioContext is created lazily on the first user gesture; when
 * sound is off nothing is scheduled and the renderer shows the 180 ms
 * contact ring instead (Claude's sound-off rule).
 */

/** Pentatonic ladder (A major-ish): warm, never harsh. */
const PENTA = [220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99];

export class BounceAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private streak = 0;
  private lastPaidAt = 0;
  enabled: boolean;

  constructor(enabled: boolean) {
    this.enabled = enabled;
  }

  /** Must be called from a user-gesture handler at least once. */
  unlock(): void {
    if (!this.enabled) return;
    this.ensureContext();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined' || typeof window.AudioContext === 'undefined') return null;
    try {
      this.ctx = new window.AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
      this.master = null;
    }
    return this.ctx;
  }

  /** Paid impact: plink, pitch rises with the consecutive-bounce streak. */
  plink(nowMs: number): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master || ctx.state !== 'running') return;
    if (nowMs - this.lastPaidAt > 1500) this.streak = 0;
    this.lastPaidAt = nowMs;
    const freq = PENTA[Math.min(this.streak, PENTA.length - 1)]!;
    this.streak += 1;
    const t = ctx.currentTime;
    // Kalimba body: sine fundamental + short woody partial, fast decay.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const partial = ctx.createOscillator();
    partial.type = 'triangle';
    partial.frequency.value = freq * 2.76;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.5, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    const partialGain = ctx.createGain();
    partialGain.gain.setValueAtTime(0.0001, t);
    partialGain.gain.exponentialRampToValueAtTime(0.12, t + 0.004);
    partialGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.connect(gain).connect(this.master);
    partial.connect(partialGain).connect(this.master);
    osc.start(t);
    partial.start(t);
    osc.stop(t + 0.3);
    partial.stop(t + 0.1);
  }

  /** Wall impact: a dull, quiet tick — audibly unpaid. */
  wallTick(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 140;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  /** Purchase: coin-clink (two bright pings) + ratchet clicks. */
  purchase(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master || ctx.state !== 'running') return;
    const t0 = ctx.currentTime;
    for (const [offset, freq] of [
      [0, 1567.98],
      [0.07, 2093],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      const t = t0 + offset;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(this.master!);
      osc.start(t);
      osc.stop(t + 0.4);
    }
    // Ratchet: five short filtered noise clicks.
    for (let i = 0; i < 5; i++) {
      const t = t0 + 0.16 + i * 0.045;
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.012), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let s = 0; s < data.length; s++) data[s] = (Math.random() * 2 - 1) * (1 - s / data.length);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 3200;
      filter.Q.value = 6;
      const gain = ctx.createGain();
      gain.gain.value = 0.18;
      src.connect(filter).connect(gain).connect(this.master!);
      src.start(t);
    }
  }

  /** Chalk whisper while drawing: quiet filtered noise tied to finger speed. */
  chalk(intensity01: number): void {
    if (!this.enabled || intensity01 <= 0.02) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const duration = 0.05;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let s = 0; s < data.length; s++) data[s] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2400 + intensity01 * 1600;
    filter.Q.value = 1.2;
    const gain = ctx.createGain();
    gain.gain.value = 0.015 + intensity01 * 0.035;
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
  }
}
