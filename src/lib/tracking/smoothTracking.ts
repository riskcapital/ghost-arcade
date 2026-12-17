/**
 * Smooth tracked points for live effects: a One Euro filter per coordinate
 * (steady when still, quick when moving) and a presence that eases in when
 * a hand or body is found and out when it is lost, while the points coast
 * on and slow down, so nothing pops on or off the screen.
 */

/** One Euro filter: a low-pass whose cutoff rises with speed. */
export class OneEuro {
  private x = 0;
  private dx = 0;
  private primed = false;

  constructor(public minCutoff = 2, public beta = 3, public dCutoff = 1.0) {}

  private static alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  reset(x: number): void {
    this.x = x;
    this.dx = 0;
    this.primed = true;
  }

  get value(): number { return this.x; }
  /** Filtered speed (units per second). */
  get speed(): number { return this.dx; }

  filter(raw: number, dt: number): number {
    if (!this.primed || !Number.isFinite(this.x)) {
      this.reset(raw);
      return raw;
    }
    const step = Math.max(1e-4, dt);
    const rawDx = (raw - this.x) / step;
    this.dx += (rawDx - this.dx) * OneEuro.alpha(this.dCutoff, step);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += (raw - this.x) * OneEuro.alpha(cutoff, step);
    return this.x;
  }

  /** No new sample: keep moving at the filtered speed, slowing down. */
  coast(dt: number, damping = 4): number {
    this.dx *= Math.exp(-damping * dt);
    this.x += this.dx * dt;
    return this.x;
  }
}

export type TrackOptions = {
  /** 0 = raw, 1 = very smooth. */
  smoothing?: number;
  /** Seconds to lead the motion by (hides tracking latency). */
  predict?: number;
  /** Seconds to fade in when found, and out when lost. */
  fadeIn?: number;
  fadeOut?: number;
};

/**
 * The filter's resting cutoff for a Smoothing value (0..1): 3 Hz to 0.2 Hz
 * (the default 0.15 is about 2 Hz), and 0 is no filtering at all (the raw
 * points, as the setting says). Moving, the cutoff rises with speed, so a
 * still hand is steady and a fast one does not lag.
 */
export function smoothingCutoff(smoothing: number): number {
  const s = Math.min(1, Math.max(0, Number.isFinite(smoothing) ? smoothing : 0.15));
  if (s <= 0) return Number.POSITIVE_INFINITY;
  return 3 * Math.pow(0.2 / 3, s);
}

/** The most a point is led ahead of where it was seen (stage units): a landmark that jumps does not throw it off the screen. */
export const MAX_LEAD = 0.12;

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/**
 * A fixed set of 3D points that are seen together (a hand, a body). Feed it
 * every frame with the raw points or null; read `points` (smoothed and led
 * by `predict`), `velocity` and `presence` (0..1, eased).
 */
export class PointTrack {
  readonly points: Float32Array;
  readonly velocity: Float32Array;
  private filters: OneEuro[];
  private level = 0;
  private everSeen = false;
  seen = false;

  constructor(readonly count: number) {
    this.points = new Float32Array(count * 3);
    this.velocity = new Float32Array(count * 3);
    this.filters = Array.from({ length: count * 3 }, () => new OneEuro());
  }

  /** Eased presence, 0 (gone) to 1 (fully here). */
  get presence(): number { return smoothstep(this.level); }

  update(raw: ArrayLike<number> | null, dt: number, options: TrackOptions = {}): void {
    const step = Math.min(0.1, Math.max(1 / 480, Number.isFinite(dt) ? dt : 1 / 60));
    const cutoff = smoothingCutoff(options.smoothing ?? 0.15);
    const predict = Math.min(0.08, Math.max(0, options.predict ?? 0));
    const fadeIn = Math.max(0.02, options.fadeIn ?? 0.22);
    const fadeOut = Math.max(0.02, options.fadeOut ?? 0.45);
    const valid = !!raw && raw.length >= this.count * 3;
    if (valid) {
      // Found again after it had faded away: start where it is now, not by
      // sliding over from where it was lost.
      const fresh = !this.everSeen || this.level <= 0.001;
      for (let i = 0; i < this.count * 3; i += 1) {
        const f = this.filters[i];
        f.minCutoff = cutoff;
        const v = Number(raw![i]);
        if (!Number.isFinite(v)) continue;
        if (fresh) f.reset(v);
        else f.filter(v, step);
      }
      this.everSeen = true;
      this.level = Math.min(1, this.level + step / fadeIn);
    } else {
      for (const f of this.filters) f.coast(step);
      this.level = Math.max(0, this.level - step / fadeOut);
    }
    this.seen = valid;
    for (let i = 0; i < this.count * 3; i += 1) {
      const f = this.filters[i];
      this.velocity[i] = f.speed;
      const lead = valid ? Math.max(-MAX_LEAD, Math.min(MAX_LEAD, f.speed * predict)) : 0;
      this.points[i] = f.value + lead;
    }
  }
}
