/**
 * The music as slow, smooth signals: what a setting can ride on without
 * jolting. Pure maths, stepped by visualAudio.ts from its own follower.
 *
 *   swell  the envelope with a soft rise and a long fall
 *   pulse  each hit as a surge that eases in and dies away over ~0.5 s
 *   morph  the hit count on a critically damped spring: a glide per hit
 */

export interface SmoothSignalState {
  /** The envelope eased: a soft rise and a long, smooth fall. */
  swell: number;
  /** Hits as an impulse that decays; `pulse` follows it with a soft attack. */
  kick: number;
  pulse: number;
  /** Hits counted without wrapping, and a spring easing toward them. */
  hits: number;
  morph: number;
  morphVel: number;
}

export function freshSmoothSignals(): SmoothSignalState {
  return { swell: 0, kick: 0, pulse: 0, hits: 0, morph: 0, morphVel: 0 };
}

export const SWELL_RISE = 0.06;
export const SWELL_FALL = 0.45;
export const KICK_DECAY = 0.45;
export const PULSE_RISE = 0.035;
export const MORPH_OMEGA = 7;

/** One-pole smoothing towards `target` with an attack and a release time, in seconds. */
export function attackRelease(current: number, target: number, dt: number, attack: number, release: number): number {
  if (!(dt > 0)) return current;
  const tau = Math.max(1e-4, target > current ? attack : release);
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

/** A hit (0-1): stacks on a busy part without running away, and counts towards morph. */
export function surge(state: SmoothSignalState, velocity: number): void {
  const v = Math.max(0, Math.min(1, Number.isFinite(velocity) ? velocity : 0));
  state.kick = Math.min(1.25, state.kick + v * (1 - 0.5 * Math.min(1, state.kick)));
  state.hits += 1;
}

/** Advance every signal by `dt` seconds with the envelope at `env`. */
export function smoothSignals(state: SmoothSignalState, env: number, dt: number): void {
  if (!(dt > 0)) return;
  const k = (tau: number) => 1 - Math.exp(-dt / tau);
  state.swell = attackRelease(state.swell, env, dt, SWELL_RISE, SWELL_FALL);
  state.kick *= Math.exp(-dt / KICK_DECAY);
  state.pulse += (Math.min(1, state.kick) - state.pulse) * k(PULSE_RISE);
  // Critically damped spring toward the hit count, in small steps so long frames stay stable.
  let left = dt;
  while (left > 0) {
    const h = Math.min(left, 1 / 120);
    const accel = MORPH_OMEGA * MORPH_OMEGA * (state.hits - state.morph) - 2 * MORPH_OMEGA * state.morphVel;
    state.morphVel += accel * h;
    state.morph += state.morphVel * h;
    left -= h;
  }
  // Keep the pair small without moving the gap between them.
  if (state.hits > 1e6) {
    state.hits -= 1e6;
    state.morph -= 1e6;
  }
}

/**
 * Hits from the audio follower's fast and slow bass and its highs: a rise
 * well above the recent run of rises is a hit. Adaptive, so it finds the
 * beat at any input gain.
 */
export interface OnsetState {
  prevBass: number;
  prevHigh: number;
  mean: number;
  dev: number;
  since: number;
}

export function freshOnsets(): OnsetState {
  return { prevBass: 0, prevHigh: 0, mean: 0, dev: 0.02, since: 1 };
}

/** Returns a hit's strength 0-1 when this frame is a hit, else 0. */
export function detectOnset(o: OnsetState, bassFast: number, high: number, dt: number): number {
  const flux = Math.max(0, bassFast - o.prevBass) + 0.5 * Math.max(0, high - o.prevHigh);
  o.prevBass = bassFast;
  o.prevHigh = high;
  o.since += dt;
  const k = 1 - Math.exp(-dt / 1.2);
  const threshold = o.mean + 2.2 * o.dev + 0.004;
  const hit = flux > threshold && o.since > 0.11;
  o.mean += (flux - o.mean) * k;
  o.dev += (Math.abs(flux - o.mean) - o.dev) * k;
  if (!hit) return 0;
  o.since = 0;
  return Math.max(0.35, Math.min(1, (flux - o.mean) / (6 * o.dev + 1e-4)));
}

/**
 * This frame's hit, from the rise found in the levels (`found`) and a kick or
 * snare the analyser gave (`struck`), which may come before its sound: that
 * one counts at once, and the rise it is followed by is the same hit.
 */
export function hitNow(o: OnsetState, found: number, struck: number): number {
  if (found > 0) return Math.max(found, struck);
  if (!(struck > 0) || o.since < 0.11) return 0;
  o.since = 0;
  return Math.max(0.35, Math.min(1, struck));
}

/** How long the loudest recent swell takes to fall away (seconds). */
export const MUSIC_SWELL_PEAK_SECONDS = 20;

/**
 * The swell a setting sees, 0-1: the music's swell
 * against its loudest of the last ~20 s. It pumps within each bar and sits
 * lower in a breakdown than in a drop, at any input gain.
 */
export function musicSwell(swell: number, peak: number): number {
  if (!(swell > 0)) return 0;
  return Math.max(0, Math.min(1, swell / Math.max(peak, 0.03)));
}
