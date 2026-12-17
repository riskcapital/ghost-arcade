import { describe, expect, it } from 'vitest';
import { MAX_LEAD, OneEuro, PointTrack, smoothingCutoff } from './smoothTracking';

const DT = 1 / 60;

/** A deterministic jitter in -1..1. */
function jitter(i: number): number {
  const s = Math.sin(i * 12.9898) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

describe('OneEuro', () => {
  it('steadies a still point that jitters', () => {
    const f = new OneEuro(smoothingCutoff(0.15), 3);
    let raw = 0;
    let out = 0;
    for (let i = 0; i < 600; i += 1) {
      const x = 0.004 * jitter(i);
      const y = f.filter(0.5 + x, DT) - 0.5;
      if (i > 30) { raw += x * x; out += y * y; }
    }
    // Frame-to-frame tracker noise: the filtered point shakes a third as much.
    expect(Math.sqrt(out / raw)).toBeLessThan(0.35);
  });

  it('keeps up with a fast move (little lag)', () => {
    const f = new OneEuro(smoothingCutoff(0.15), 3);
    let out = 0;
    for (let i = 0; i <= 30; i += 1) out = f.filter(i * DT * 2, DT); // 2 units a second
    expect(Math.abs(out - 1)).toBeLessThan(0.06);
  });

  it('smooths more as Smoothing rises', () => {
    expect(smoothingCutoff(0)).toBeGreaterThan(smoothingCutoff(0.5));
    expect(smoothingCutoff(0.5)).toBeGreaterThan(smoothingCutoff(1));
    expect(smoothingCutoff(Number.NaN)).toBeCloseTo(smoothingCutoff(0.15));
  });

  it('coasts on and slows down without samples', () => {
    const f = new OneEuro(2, 6);
    for (let i = 0; i <= 30; i += 1) f.filter(i * DT, DT);
    const a = f.value;
    f.coast(DT);
    const b = f.value;
    for (let i = 0; i < 120; i += 1) f.coast(DT);
    expect(b).toBeGreaterThan(a);
    expect(Math.abs(f.speed)).toBeLessThan(0.01);
  });
});

describe('PointTrack', () => {
  const raw = (x: number) => [x, 1, 0, x + 0.1, 1.2, 0];

  it('eases in when found and out when lost, never popping', () => {
    const track = new PointTrack(2);
    const levels: number[] = [];
    for (let i = 0; i < 30; i += 1) { track.update(raw(0), DT); levels.push(track.presence); }
    for (let i = 0; i < 40; i += 1) { track.update(null, DT); levels.push(track.presence); }
    expect(levels[0]).toBeGreaterThan(0);
    expect(levels[0]).toBeLessThan(0.1);
    expect(Math.max(...levels)).toBe(1);
    expect(levels[levels.length - 1]).toBe(0);
    for (let i = 1; i < levels.length; i += 1) expect(Math.abs(levels[i] - levels[i - 1])).toBeLessThan(0.15);
  });

  it('holds the last place while fading out', () => {
    const track = new PointTrack(2);
    for (let i = 0; i < 20; i += 1) track.update(raw(0.3), DT);
    track.update(null, DT);
    expect(track.points[0]).toBeCloseTo(0.3, 3);
    expect(track.seen).toBe(false);
    expect(track.presence).toBeGreaterThan(0.9);
  });

  it('starts where a hand is found again, not sliding from where it was lost', () => {
    const track = new PointTrack(2);
    for (let i = 0; i < 20; i += 1) track.update(raw(-1), DT);
    for (let i = 0; i < 60; i += 1) track.update(null, DT);
    expect(track.presence).toBe(0);
    track.update(raw(1), DT);
    expect(track.points[0]).toBeCloseTo(1, 5);
  });

  it('follows a quick return without a reset (still fading out)', () => {
    const track = new PointTrack(2);
    for (let i = 0; i < 20; i += 1) track.update(raw(0), DT);
    for (let i = 0; i < 3; i += 1) track.update(null, DT);
    track.update(raw(0.02), DT);
    expect(track.points[0]).toBeGreaterThan(0);
    expect(track.points[0]).toBeLessThan(0.02);
  });

  it('leads a moving point by the prediction', () => {
    const plain = new PointTrack(1);
    const led = new PointTrack(1);
    for (let i = 0; i < 40; i += 1) {
      plain.update([i * DT, 0, 0], DT, { predict: 0 });
      led.update([i * DT, 0, 0], DT, { predict: 0.03 });
    }
    expect(led.points[0]).toBeGreaterThan(plain.points[0] + 0.02);
  });

  it('passes the points through untouched at Smoothing 0, and still knows their speed', () => {
    const t = new PointTrack(1);
    t.update([0, 0, 0], DT, { smoothing: 0 });
    for (let i = 1; i <= 5; i += 1) t.update([i * 0.1, 0, 0], DT, { smoothing: 0 });
    expect(t.points[0]).toBeCloseTo(0.5, 6);
    expect(t.velocity[0]).toBeGreaterThan(0);
  });

  it('never leads a jumping landmark off the screen', () => {
    const t = new PointTrack(1);
    for (let i = 0; i < 10; i += 1) t.update([0, 0, 0], DT, { predict: 0.04 });
    // One frame's landmark jumps across the picture.
    t.update([3, 0, 0], DT, { predict: 0.04, smoothing: 0 });
    expect(t.points[0]).toBeLessThanOrEqual(3 + MAX_LEAD + 1e-6);
  });

  it('ignores short or broken samples as not seen', () => {
    const track = new PointTrack(2);
    track.update([1, 2], DT);
    expect(track.seen).toBe(false);
    expect(track.presence).toBe(0);
  });
});
