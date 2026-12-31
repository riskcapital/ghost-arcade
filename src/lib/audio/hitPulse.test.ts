import { describe, expect, it } from 'vitest';
import { HitPulse } from './hitPulse';
import { stepModSmooth } from './modSmoothing';

/** A steady part at `bpm`, followed the way a param follows it. */
function play(bpm: number, feel: 'silky' | 'snappy', source: (since: number, hit: boolean, beat: number, beatMs: number) => number) {
  const beatMs = 60000 / bpm;
  const s = { value: 0, vel: 0 };
  let [low, high, topAt, next, last] = [1, 0, 0, 0, 0];
  for (let i = 0; i < 60 * 15; i++) {
    const t = i / 60;
    const hit = t >= next;
    if (hit) { last = next; next += beatMs / 1000; }
    const v = stepModSmooth(s, source(t - last, hit, (t * 1000) / beatMs, beatMs), 1 / 60, feel, true);
    if (i < 240) continue;
    low = Math.min(low, v);
    if (v > high) { high = v; topAt = t - last; }
  }
  return { low, high, topAt };
}

describe('hits as a param wants them', () => {
  it.each([70, 100, 128, 150, 174])('a kick at %i goes most of the way and comes back before the next', (bpm) => {
    for (const feel of ['silky', 'snappy'] as const) {
      const p = new HitPulse();
      const { low, high, topAt } = play(bpm, feel, (_since, hit) => { if (hit) p.trigger(1); return p.update(1 / 60); });
      expect(high - low).toBeGreaterThan(0.65);
      expect(topAt).toBeLessThan(0.08);
    }
  });

  it('a soft hit still shows, and silence stays still', () => {
    const p = new HitPulse();
    expect(p.update(1 / 60)).toBe(0);
    p.trigger(0.1);
    let top = 0;
    for (let i = 0; i < 90; i++) top = Math.max(top, p.update(1 / 60));
    expect(top).toBeGreaterThan(0.6);
    expect(p.value).toBe(0);
  });

  it('a second hit on top of the first never drops first', () => {
    const p = new HitPulse();
    p.trigger(1);
    for (let i = 0; i < 4; i++) p.update(1 / 60);
    const was = p.value;
    p.trigger(0.2);
    expect(p.update(1 / 60)).toBeGreaterThanOrEqual(was);
  });
});
