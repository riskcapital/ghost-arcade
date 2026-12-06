/**
 * The patch matrix's envelope preview: a route's own response to a test
 * kick, through the real evaluator.
 */
import { describe, expect, it } from 'vitest';
import { previewRoute, previewSignal } from './signalBusPreview';

const route = (fields: Partial<Parameters<typeof previewRoute>[0]> = {}) => ({ mode: 'env' as const, amount: 1, attackMs: 0, releaseMs: 0, curve: 'linear' as const, ...fields });

describe('envelope preview', () => {
  it('env with no follower is the test signal itself', () => {
    const out = previewRoute(route(), 1.5, 150);
    expect(out.length).toBe(150);
    for (let i = 0; i < 150; i += 7) expect(out[i]).toBeCloseTo(previewSignal(Math.ceil((i * 360) / 150) / 240), 2);
  });

  it('a negative amount turns it upside down', () => {
    const up = previewRoute(route());
    const down = previewRoute(route({ amount: -1 }));
    for (let i = 0; i < up.length; i += 5) expect(up[i]! + down[i]!).toBeCloseTo(1, 4);
  });

  it('a long release holds the peaks up; trig pulses to the top on each hit', () => {
    const quick = previewRoute(route());
    const slow = previewRoute(route({ releaseMs: 800 }));
    const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
    expect(sum(slow)).toBeGreaterThan(sum(quick) * 1.5);
    const trig = previewRoute(route({ mode: 'trig', releaseMs: 200 }));
    expect(Math.max(...trig)).toBe(1);
    expect(Math.min(...trig.slice(20))).toBeLessThan(0.5);
  });

  it('add and mul read against a target resting at the middle', () => {
    const add = previewRoute(route({ mode: 'add', amount: 0.5 }));
    expect(Math.min(...add)).toBeGreaterThanOrEqual(0.5 - 1e-6);
    const mul = previewRoute(route({ mode: 'mul' }));
    expect(Math.max(...mul)).toBeLessThanOrEqual(0.5 + 1e-6);
  });
});
