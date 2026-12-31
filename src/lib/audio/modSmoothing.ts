/**
 * Modulation feel: the smoothing stage between an audio source and the
 * param it moves.
 *
 * Raw analyser-driven sources jump: a kick goes 0 → 1 in one frame, a band
 * hovering near its floor chatters, a boosted band pins flat against 1. Every
 * audio modulation therefore passes through a per-param follower before it
 * reaches the param:
 *
 *  - a soft knee and floor taper (`shapeBand`) so quiet noise never chatters
 *    and high sensitivity compresses instead of clipping flat, and
 *  - a critically damped spring (`stepModSmooth`) with separate rise and fall
 *    times, so the value and its speed are both continuous: no single-frame
 *    jumps, no sharp corners when the music turns round.
 *
 * Four feels. `raw` is the old behaviour exactly (no knee, no follower).
 * A modulation without its own feel uses the app default (`modFeelDefault`).
 */
import { writable, get } from 'svelte/store';

/** How an audio modulation moves. */
export type ModFeel = 'silky' | 'liquid' | 'snappy' | 'raw';

export const MOD_FEELS: readonly ModFeel[] = ['silky', 'liquid', 'snappy', 'raw'];

export interface FeelPreset {
  /** Rise time (s): roughly how long the value takes to cover most of a rise. */
  attack: number;
  /** Fall time (s). */
  release: number;
  /** Spring damping ratio: 1 is critical (no overshoot), below 1 a little life. */
  damping: number;
}

export const FEEL_PRESETS: Readonly<Record<Exclude<ModFeel, 'raw'>, FeelPreset>> = {
  silky: { attack: 0.055, release: 0.42, damping: 1 },
  liquid: { attack: 0.16, release: 1.1, damping: 1 },
  // An 18 ms rise would land in a single 60 fps frame, a jump by another
  // name: 30 ms spreads it over two to three frames and still hits hard.
  snappy: { attack: 0.03, release: 0.2, damping: 0.85 },
};

/**
 * The feels for a source that is already a shaped hit (kick, snare).
 * The long falls above would hold it up until the next one, and the param
 * would hardly move: these only round it off.
 */
export const HIT_FEEL_PRESETS: Readonly<Record<Exclude<ModFeel, 'raw'>, FeelPreset>> = {
  silky: { attack: 0.022, release: 0.07, damping: 1 },
  liquid: { attack: 0.07, release: 0.26, damping: 1 },
  snappy: { attack: 0.012, release: 0.03, damping: 1 },
};
const HIT_SOURCES = new Set(['kick', 'snare']);
export function isHitSource(source: string): boolean {
  return HIT_SOURCES.has(source);
}

export function isModFeel(v: unknown): v is ModFeel {
  return typeof v === 'string' && (MOD_FEELS as readonly string[]).includes(v);
}

// ── App default ─────────────────────────────────────────────────────────

const FEEL_STORAGE_KEY = 'ga-mod-feel-default';

function loadDefaultFeel(): ModFeel {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FEEL_STORAGE_KEY) : null;
    return isModFeel(raw) ? raw : 'silky';
  } catch {
    return 'silky';
  }
}

/** The feel of every audio modulation that has not picked its own. */
export const modFeelDefault = writable<ModFeel>(loadDefaultFeel());

let currentDefault: ModFeel = get(modFeelDefault);
modFeelDefault.subscribe((feel) => {
  currentDefault = feel;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(FEEL_STORAGE_KEY, feel);
  } catch {
    // Storage full or blocked: the default still holds for this session.
  }
});

export function setModFeelDefault(feel: ModFeel): void {
  if (isModFeel(feel)) modFeelDefault.set(feel);
}

/** The feel a modulation runs with: its own, else the app default. */
export function resolveModFeel(mod: { feel?: unknown } | null | undefined): ModFeel {
  return isModFeel(mod?.feel) ? mod!.feel as ModFeel : currentDefault;
}

/**
 * Sources the follower applies to. LFOs and Auto are already smooth curves
 * of their own, and beat phase is a ramp that wraps on purpose: smoothing it
 * would sweep backwards across the wrap.
 */
const UNSMOOTHED = new Set(['manual', 'auto', 'beatPhase', 'lfo-sine', 'lfo-saw', 'lfo-square', 'lfo-tri']);

export function isSmoothedSource(source: string): boolean {
  return !UNSMOOTHED.has(source);
}

// ── Shaping ─────────────────────────────────────────────────────────────

/** Below this a band tapers to 0 with zero slope, so noise near silence stays still. */
export const FLOOR_TAPER = 0.08;
/** Above this a band bends toward 1 instead of clipping flat. */
export const KNEE = 0.8;

/**
 * A soft knee: identity below `KNEE`, then an asymptotic bend toward 1 with
 * slope 1 at the joint (no corner), so a boosted band never slams into the
 * ceiling. 1 in reads about 0.95 out; 1.5 in about 0.998.
 */
export function softKnee(x: number): number {
  if (!Number.isFinite(x) || x <= 0) return 0;
  if (x <= KNEE) return x;
  return KNEE + (1 - KNEE) * Math.tanh((x - KNEE) / (1 - KNEE));
}

/** Cubic floor taper: 0 at 0 with zero slope, meets y = x at `FLOOR_TAPER` with slope 1. */
export function floorTaper(x: number): number {
  if (!Number.isFinite(x) || x <= 0) return 0;
  if (x >= FLOOR_TAPER) return x;
  const e = FLOOR_TAPER;
  return (x * x * (2 * e - x)) / (e * e);
}

/**
 * A band after Sensitivity and gain, ready for a param. `raw` keeps the old
 * hard clamp; every other feel tapers the floor and bends the top.
 */
export function shapeBand(value: number, gain: number, feel: ModFeel): number {
  const v = (Number.isFinite(value) ? value : 0) * (Number.isFinite(gain) ? gain : 1);
  if (feel === 'raw') return v <= 0 ? 0 : v >= 1 ? 1 : v;
  return Math.min(1, softKnee(floorTaper(v)));
}

// ── The follower ────────────────────────────────────────────────────────

export interface ModSmoothState {
  value: number;
  vel: number;
}

/** Integration step: short enough that the snappiest spring stays stable. */
const SUBSTEP = 1 / 240;
/** A critically damped spring reaches ~63% of a step after 2.15 / omega, the one-pole time constant's 63% point. */
const OMEGA_PER_TAU = 2.15;

/**
 * Move `state` toward `target` over `dt` seconds with the feel's spring:
 * rising with the attack time, falling with the release time. Velocity is
 * carried across a reversal, so the curve has no corners. Returns the new
 * value, kept in 0..1.
 */
export function stepModSmooth(state: ModSmoothState, target: number, dt: number, feel: ModFeel, hit = false): number {
  const t = Number.isFinite(target) ? target : 0;
  if (feel === 'raw') {
    state.value = t;
    state.vel = 0;
    return t;
  }
  if (!(dt > 0) || !Number.isFinite(dt)) return state.value;
  const preset = (hit ? HIT_FEEL_PRESETS : FEEL_PRESETS)[feel];
  let left = Math.min(dt, 0.25);
  while (left > 1e-9) {
    const h = Math.min(left, SUBSTEP);
    const tau = t > state.value ? preset.attack : preset.release;
    const omega = OMEGA_PER_TAU / Math.max(1e-3, tau);
    const accel = omega * omega * (t - state.value) - 2 * preset.damping * omega * state.vel;
    // Semi-implicit Euler: velocity first, then position with the new velocity.
    state.vel += accel * h;
    state.value += state.vel * h;
    left -= h;
  }
  if (state.value < 0) {
    state.value = 0;
    if (state.vel < 0) state.vel = 0;
  } else if (state.value > 1) {
    state.value = 1;
    if (state.vel > 0) state.vel = 0;
  }
  return state.value;
}

/**
 * Per-modulation followers, keyed by the modulation's key. A key seen for
 * the first time starts at its target (as the old instant path did), so a
 * new modulation never sweeps in from 0.
 */
export class ModSmoother {
  private states = new Map<string, ModSmoothState & { frame: number }>();
  private frame = 0;

  /** Call once per engine frame before `step`. */
  beginFrame(): void {
    this.frame++;
  }

  step(key: string, target: number, dt: number, feel: ModFeel, hit = false): number {
    let s = this.states.get(key);
    if (!s) {
      s = { value: Number.isFinite(target) ? Math.max(0, Math.min(1, target)) : 0, vel: 0, frame: this.frame };
      this.states.set(key, s);
      return s.value;
    }
    s.frame = this.frame;
    return stepModSmooth(s, target, dt, feel, hit);
  }

  /** Drop followers no modulation stepped this frame (removed, released, layer gone). */
  endFrame(): void {
    for (const [key, s] of this.states) if (s.frame !== this.frame) this.states.delete(key);
  }

  forget(key: string): void {
    this.states.delete(key);
  }

  clear(): void {
    this.states.clear();
  }

  get size(): number {
    return this.states.size;
  }
}
