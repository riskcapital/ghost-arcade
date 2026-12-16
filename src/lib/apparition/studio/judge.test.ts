import { describe, expect, it } from 'vitest';
import { frameStats, framingCorrection, judgeFrame } from './judge';

const W = 64, H = 36;
function frame(paint: (x: number, y: number) => number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.max(0, Math.min(255, paint(x, y)));
    const i = (y * W + x) * 4;
    d[i] = v; d[i + 1] = v * 0.9; d[i + 2] = v * 0.7; d[i + 3] = 255;
  }
  return d;
}
const blob = (cx: number, cy: number, r: number, phase = 0) => (x: number, y: number) => {
  const d = Math.hypot(x - cx, y - cy);
  return d < r ? 120 + 110 * Math.sin(x * 0.9 + phase) * Math.cos(y * 0.7) : 6;
};

describe('Random render judge', () => {
  it('rejects a black frame and a static one, and passes a lit, moving, centred form', () => {
    const black = frameStats(frame(() => 0), W, H);
    expect(judgeFrame(black).why).toContain('too dark');

    const a = frameStats(frame(blob(32, 18, 13)), W, H);
    const still = frameStats(frame(blob(32, 18, 13)), W, H, a.L);
    expect(judgeFrame(still).why).toContain('static');

    const moved = frameStats(frame(blob(32, 18, 13, 1.3)), W, H, a.L);
    const good = judgeFrame(moved);
    expect(good.why).toEqual([]);
    expect(good.score).toBeGreaterThan(0.8);
  });

  it('flags a form pushed into a corner and asks the camera to come closer to a tiny one', () => {
    const a = frameStats(frame(blob(6, 5, 4)), W, H);
    const b = frameStats(frame(blob(6, 5, 4, 1.2)), W, H, a.L);
    const v = judgeFrame(b);
    expect(v.why).toContain('off centre');
    expect(framingCorrection(b).distance).toBeLessThan(1);
  });
});
