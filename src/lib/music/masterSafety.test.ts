import { describe, expect, it } from 'vitest';
import { CEILING, KNEE, softClip, softClipCurve } from './masterSafety';

describe('master soft clip', () => {
  it('leaves normal levels untouched', () => {
    for (const x of [0, 0.1, -0.5, KNEE, -KNEE]) expect(softClip(x)).toBe(x);
  });

  it('never passes the ceiling, however hot the input', () => {
    for (const x of [0.9, 1, 2, 10, -1, -10]) expect(Math.abs(softClip(x))).toBeLessThanOrEqual(CEILING);
  });

  it('is smooth and rising through the knee', () => {
    const a = softClip(KNEE - 0.001);
    const b = softClip(KNEE + 0.001);
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeCloseTo(0.002, 3);
  });

  it('builds an odd, monotonic shaper curve', () => {
    const c = softClipCurve(1025);
    expect(c[512]).toBe(0);
    expect(c[0]).toBeCloseTo(-c[1024], 6);
    for (let i = 1; i < c.length; i += 1) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]);
  });
});
