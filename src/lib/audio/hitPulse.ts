/**
 * The shape a hit gives a param: up within a couple of frames, down again
 * before the next one, so a param on the kick visibly goes there and comes
 * back at any tempo. `visual.kick` / `visual.snare` hang on for longer (their
 * 350 ms fall never empties between beats), which suits a glow, not a param.
 */

/** Seconds from nothing to the top. */
export const HIT_RISE = 0.03;
/** The fall's time constant (s): under 4% is left after half a beat at 70, and after a beat at 140. */
export const HIT_FALL = 0.12;

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export class HitPulse {
  value = 0;
  private age = Infinity;
  private from = 0;
  private peak = 0;

  /** `strength` 0..1: a soft hit still goes most of the way. */
  trigger(strength = 1): void {
    const s = Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 1;
    this.from = this.value;
    this.peak = Math.max(this.value, 0.7 + 0.3 * s);
    this.age = 0;
  }

  update(dt: number): number {
    if (!(dt > 0) || this.age === Infinity) return this.value;
    this.age += dt;
    this.value = this.age < HIT_RISE
      ? this.from + (this.peak - this.from) * smooth(this.age / HIT_RISE)
      : this.peak * Math.exp(-(this.age - HIT_RISE) / HIT_FALL);
    if (this.value < 1e-4) this.reset();
    return this.value;
  }

  /** Seconds since it struck; Infinity while nothing is left of it. */
  get since(): number { return this.age; }

  reset(): void {
    this.value = 0;
    this.age = Infinity;
    this.from = 0;
    this.peak = 0;
  }
}
