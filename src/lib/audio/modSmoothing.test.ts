import { describe, expect, it } from 'vitest';
import {
  FEEL_PRESETS,
  FLOOR_TAPER,
  KNEE,
  ModSmoother,
  floorTaper,
  isSmoothedSource,
  resolveModFeel,
  shapeBand,
  softKnee,
  stepModSmooth,
  type ModFeel,
} from './modSmoothing';

const FRAME = 1 / 60;

/** Feed `inputs` one per frame through a fresh follower; returns the outputs. */
function run(feel: ModFeel, inputs: number[], dt = FRAME, start = 0): number[] {
  const s = { value: start, vel: 0 };
  return inputs.map((x) => stepModSmooth(s, x, dt, feel));
}

const maxDelta = (xs: number[], from = 0) => xs.reduce((m, x, i) => Math.max(m, Math.abs(x - (i === 0 ? from : xs[i - 1]))), 0);

describe('shaping', () => {
  it('soft knee is the identity below the knee and meets it with slope 1', () => {
    expect(softKnee(0.5)).toBe(0.5);
    expect(softKnee(KNEE)).toBeCloseTo(KNEE, 9);
    const e = 1e-4;
    expect((softKnee(KNEE + e) - softKnee(KNEE)) / e).toBeCloseTo(1, 3);
  });

  it('soft knee bends toward 1 without reaching or passing it', () => {
    let prev = softKnee(KNEE);
    for (let x = KNEE + 0.01; x < 4; x += 0.01) {
      const y = softKnee(x);
      expect(y).toBeGreaterThan(prev);
      expect(y).toBeLessThan(1);
      prev = y;
    }
    expect(softKnee(1)).toBeGreaterThan(0.94);
  });

  it('floor taper starts flat and joins y = x smoothly', () => {
    expect(floorTaper(0)).toBe(0);
    expect(floorTaper(0.001)).toBeLessThan(0.0001);
    expect(floorTaper(FLOOR_TAPER)).toBeCloseTo(FLOOR_TAPER, 9);
    const e = 1e-5;
    expect((floorTaper(FLOOR_TAPER) - floorTaper(FLOOR_TAPER - e)) / e).toBeCloseTo(1, 3);
    expect(floorTaper(0.5)).toBe(0.5);
  });

  it('raw keeps the old hard clamp; other feels never pin flat at Sensitivity 1.5', () => {
    expect(shapeBand(0.9, 1.5, 'raw')).toBe(1);
    expect(shapeBand(0.7, 1.5, 'raw')).toBe(1);
    const a = shapeBand(0.7, 1.5, 'silky');
    const b = shapeBand(0.9, 1.5, 'silky');
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(1);
  });

  it('noise near silence stays near zero', () => {
    for (let x = 0.002; x <= 0.04; x += 0.002) expect(shapeBand(x, 1, 'silky')).toBeLessThanOrEqual(0.76 * x);
    expect(shapeBand(0.01, 1, 'silky')).toBeLessThan(0.003);
  });
});

describe('step response', () => {
  const step = Array.from({ length: 180 }, () => 1);

  it('raw follows the input exactly (the old behaviour)', () => {
    expect(run('raw', [0, 1, 0.3, 1])).toEqual([0, 1, 0.3, 1]);
  });

  it.each([
    ['silky', 0.3],
    ['liquid', 0.12],
    ['snappy', 0.62],
  ] as const)('%s never jumps 0 → 1 in a frame (max per-frame delta < %s)', (feel, bound) => {
    const out = run(feel, step);
    expect(out[0]).toBeLessThan(bound);
    expect(maxDelta(out)).toBeLessThan(bound);
    expect(out[out.length - 1]).toBeGreaterThan(0.98);
  });

  it('rises faster than it falls', () => {
    for (const feel of ['silky', 'liquid', 'snappy'] as const) {
      const p = FEEL_PRESETS[feel];
      expect(p.attack).toBeLessThan(p.release);
      const up = run(feel, Array(12).fill(1))[11];
      const down = 1 - run(feel, Array(12).fill(0), FRAME, 1)[11];
      expect(up).toBeGreaterThan(down);
    }
  });

  it('critically damped feels never overshoot', () => {
    for (const feel of ['silky', 'liquid'] as const) {
      expect(Math.max(...run(feel, step))).toBeLessThanOrEqual(1);
      const fall = run(feel, Array(240).fill(0), FRAME, 1);
      expect(Math.min(...fall)).toBeGreaterThanOrEqual(0);
    }
  });

  it('has no corner when the music turns round: the per-frame change itself changes gradually', () => {
    // A hit (0 → 1) cut short after 3 frames, then silence.
    const input = [1, 1, 1, ...Array(60).fill(0)];
    const out = run('silky', input);
    const deltas = out.map((x, i) => x - (i === 0 ? 0 : out[i - 1]));
    const jerk = deltas.slice(1).map((d, i) => Math.abs(d - deltas[i]));
    // A one-pole follower would flip its slope in one frame (jerk ≈ 2 × the slope).
    expect(Math.max(...jerk)).toBeLessThan(0.12);
  });

  it('settles: jitter around a level near the knee does not chatter through', () => {
    const jitter = Array.from({ length: 240 }, (_, i) => shapeBand(i % 2 ? 0.86 : 0.74, 1, 'silky'));
    const out = run('silky', jitter).slice(120);
    expect(Math.max(...out) - Math.min(...out)).toBeLessThan(0.03);
  });

  it('a long frame is integrated in small steps and stays stable', () => {
    const s = { value: 0, vel: 0 };
    expect(stepModSmooth(s, 1, 0.25, 'snappy')).toBeLessThanOrEqual(1);
    expect(Number.isFinite(s.vel)).toBe(true);
  });
});

describe('determinism', () => {
  const signal = Array.from({ length: 600 }, (_, i) => Math.max(0, Math.sin(i * 0.37) * Math.sin(i * 0.051)));

  it('the same inputs at the same frame times give the same curve, bit for bit', () => {
    for (const feel of ['silky', 'liquid', 'snappy'] as const) {
      expect(run(feel, signal)).toEqual(run(feel, signal));
    }
  });

  it('a follower that is cleared (a seek or a new export) starts again from its target', () => {
    const m = new ModSmoother();
    m.beginFrame();
    expect(m.step('k', 0.7, FRAME, 'silky')).toBe(0.7);
    m.beginFrame();
    m.step('k', 0, FRAME, 'silky');
    m.clear();
    m.beginFrame();
    expect(m.step('k', 0.2, FRAME, 'silky')).toBe(0.2);
  });
});

describe('ModSmoother', () => {
  it('drops followers whose modulation stopped running', () => {
    const m = new ModSmoother();
    m.beginFrame();
    m.step('a', 0.5, FRAME, 'silky');
    m.step('b', 0.5, FRAME, 'silky');
    m.endFrame();
    expect(m.size).toBe(2);
    m.beginFrame();
    m.step('a', 0.5, FRAME, 'silky');
    m.endFrame();
    expect(m.size).toBe(1);
  });
});

describe('sources and feel', () => {
  it('leaves LFOs, Auto and the beat ramp alone', () => {
    for (const s of ['lfo-sine', 'lfo-tri', 'auto', 'manual', 'beatPhase']) expect(isSmoothedSource(s)).toBe(false);
    for (const s of ['bass', 'kick', 'snare', 'presence', 'swell', 'surge', 'glide']) expect(isSmoothedSource(s)).toBe(true);
  });

  it('a modulation without its own feel uses the default; its own feel wins', () => {
    expect(resolveModFeel({})).toBe('silky');
    expect(resolveModFeel({ feel: 'raw' })).toBe('raw');
    expect(resolveModFeel({ feel: 'bogus' })).toBe('silky');
  });
});
