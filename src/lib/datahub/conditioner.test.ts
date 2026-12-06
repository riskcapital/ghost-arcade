import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createConditioner, createAdaptiveRange } = require('../../../electron/datahub/conditioner.cjs');

const run = (c: any, seconds: number, hz = 60) => {
  let out = c.tick(0);
  for (let i = 0; i < Math.round(seconds * hz); i++) out = c.tick(1 / hz);
  return out;
};

describe('conditioner', () => {
  it('maps a physical domain to 0..1 with clamping, curves and invert', () => {
    const c = createConditioner({ domain: [0, 20], smoothing: { mode: 'none' } });
    c.push(5, 0);
    expect(c.tick(1 / 60).value).toBeCloseTo(0.25);
    c.push(40, 1);
    expect(c.tick(1 / 60).value).toBe(1);
    c.push(-3, 2);
    expect(c.tick(1 / 60).value).toBe(0);
    const inv = createConditioner({ domain: [0, 10], invert: true, curve: 'sqrt', smoothing: { mode: 'none' } });
    inv.push(2.5, 0);
    expect(inv.tick(0).value).toBeCloseTo(1 - Math.sqrt(0.25));
  });

  it('adaptive range widens at once on extremes and relaxes over its window', () => {
    const range = createAdaptiveRange({ windowMs: 1000, minSpan: 1e-6 });
    range.push(10, 0);
    expect(range.normalise(10)).toBe(0.5); // no span yet
    range.push(20, 10);
    expect(range.range()).toEqual([expect.any(Number), 20]);
    expect(range.normalise(20)).toBe(1);
    // Ten windows of 15s: both bounds drift towards 15.
    for (let t = 1000; t <= 10000; t += 1000) range.push(15, t);
    const [lo, hi] = range.range();
    expect(hi - lo).toBeLessThan(0.01);
    range.push(16, 10001);
    expect(range.normalise(16)).toBe(1);
  });

  it('spring-damper reaches a new target smoothly without overshoot when critically damped', () => {
    const c = createConditioner({ domain: [0, 1], smoothing: { mode: 'spring', stiffness: 30, damping: 1 } });
    c.push(0, 0);
    c.tick(1 / 60);
    c.push(1, 1);
    let max = 0;
    let prev = 0;
    let monotonic = true;
    for (let i = 0; i < 120; i++) {
      const { value } = c.tick(1 / 60);
      if (value < prev - 1e-9) monotonic = false;
      prev = value;
      max = Math.max(max, value);
    }
    expect(monotonic).toBe(true);
    expect(max).toBeLessThanOrEqual(1);
    expect(prev).toBeGreaterThan(0.99);
    // Half a second in, it is clearly moving but not there yet.
    const d = createConditioner({ domain: [0, 1], smoothing: { mode: 'spring', stiffness: 30, damping: 1 } });
    d.push(0, 0);
    d.tick(0);
    d.push(1, 1);
    const half = run(d, 0.25);
    expect(half.value).toBeGreaterThan(0.2);
    expect(half.value).toBeLessThan(0.9);
  });

  it('a huge frame gap cannot make a stiff spring explode', () => {
    const c = createConditioner({ domain: [0, 1], smoothing: { mode: 'spring', stiffness: 400, damping: 0.3 } });
    c.push(0, 0);
    c.tick(0);
    c.push(1, 1);
    for (let i = 0; i < 20; i++) {
      const { value } = c.tick(2.0);
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('exponential slew follows its time constant and honours a rate cap', () => {
    const c = createConditioner({ domain: [0, 1], smoothing: { mode: 'slew', tauMs: 1000 } });
    c.push(0, 0);
    c.tick(0);
    c.push(1, 1);
    const out = run(c, 1);
    expect(out.value).toBeCloseTo(1 - Math.exp(-1), 2);
    const capped = createConditioner({ domain: [0, 1], smoothing: { mode: 'slew', tauMs: 10, maxRate: 0.5 } });
    capped.push(0, 0);
    capped.tick(0);
    capped.push(1, 1);
    expect(run(capped, 1).value).toBeCloseTo(0.5, 2);
  });

  it('delta triggers fire on jumps, once per tick, and respect the cooldown', () => {
    const c = createConditioner({ domain: [0, 10], smoothing: { mode: 'none' }, trigger: { mode: 'delta', amount: 0.2, cooldownMs: 1000 } });
    expect(c.push(1, 0)).toBe(false);
    expect(c.push(1.5, 100)).toBe(false); // 0.05 jump
    expect(c.push(5, 200)).toBe(true);
    expect(c.tick(1 / 60).trig).toBe(1);
    expect(c.tick(1 / 60).trig).toBe(0);
    expect(c.push(9, 500)).toBe(false); // cooling down
    expect(c.push(1, 1300)).toBe(true);
  });

  it('threshold triggers use hysteresis so a noisy value fires once', () => {
    const c = createConditioner({ domain: [0, 1], smoothing: { mode: 'none' }, trigger: { mode: 'rise', threshold: 0.5, hysteresis: 0.1 } });
    const fired = [0.4, 0.55, 0.48, 0.52, 0.45, 0.51, 0.3, 0.6].map((v, i) => c.push(v, i * 10));
    expect(fired).toEqual([false, true, false, false, false, false, false, true]);
    const fall = createConditioner({ domain: [0, 1], smoothing: { mode: 'none' }, trigger: { mode: 'fall', threshold: 0.5, hysteresis: 0.05 } });
    expect([0.8, 0.4, 0.6, 0.3].map((v, i) => fall.push(v, i))).toEqual([false, true, false, true]);
  });

  it('impulses from connector events and cache seeding', () => {
    const c = createConditioner({ domain: [0, 8], smoothing: { mode: 'spring' } });
    c.impulse(5);
    expect(c.tick(0).trig).toBe(1);
    expect(c.tick(0).valid).toBe(false);
    c.seed(4, 10);
    const out = c.tick(1 / 60);
    expect(out.value).toBeCloseTo(0.5);
    expect(out.valid).toBe(true);
    expect(c.push(Number.NaN, 11)).toBe(false);
  });
});
