import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  barSeconds,
  BLENDED_WARMUP_SECONDS,
  clampOverlapSeconds,
  EXACT_SETTLE_SECONDS,
  exactLoopWarmupSeconds,
  LOOP_CAMERA_MODES,
  loopFramePlan,
} from './perfectLoop';

const require = createRequire(import.meta.url);
const { createLoopBlend, loopBlendWeight } = require('../../../electron/loop-blend.cjs');

describe('loopFramePlan', () => {
  it('renders exactly the frames of a plain render', () => {
    expect(loopFramePlan(12, 60)).toMatchObject({ loopFrames: 720, warmupFrames: 0, overlapFrames: 0, renderedFrames: 720, loopPeriod: 0 });
  });

  it('keeps frames 0..N-1 of an exact loop, never a duplicated seam frame', () => {
    const plan = loopFramePlan(12, 60, { mode: 'exact', warmupSeconds: 12 });
    expect(plan).toMatchObject({ loopFrames: 720, warmupFrames: 720, overlapFrames: 0, capturedFrames: 720, renderedFrames: 1440 });
    // The Specters close on N / fps: frame N would be frame 0.
    expect(plan.loopPeriod).toBe(12);
    expect(loopFramePlan(8, 60, { mode: 'exact' }).warmupFrames).toBe(EXACT_SETTLE_SECONDS * 60);
  });

  it('snaps to the frames a bar preset rounds to', () => {
    // 4 bars at 127 BPM is 7.5590… s; the loop closes on the whole frames.
    const plan = loopFramePlan(barSeconds(4, 127), 60, { mode: 'exact' });
    expect(plan.loopFrames).toBe(454);
    expect(plan.loopPeriod).toBeCloseTo(454 / 60, 9);
  });

  it('adds a 2 s warmup and the overlap to a blended loop', () => {
    const plan = loopFramePlan(8, 30, { mode: 'blended', overlapSeconds: 1.5 });
    expect(plan).toMatchObject({ loopFrames: 240, warmupFrames: BLENDED_WARMUP_SECONDS * 30, overlapFrames: 45, capturedFrames: 285, renderedFrames: 345 });
    // Without an encoder to crossfade in, only the warmup is left.
    expect(loopFramePlan(8, 30, { mode: 'blended' }, false).overlapFrames).toBe(0);
    // Never more than half the loop.
    expect(loopFramePlan(2, 30, { mode: 'blended', overlapSeconds: 3 }).overlapFrames).toBe(30);
  });

  it('clamps the overlap to 0.5–3 s', () => {
    expect(clampOverlapSeconds(0.1)).toBe(0.5);
    expect(clampOverlapSeconds(9)).toBe(3);
    expect(clampOverlapSeconds(undefined)).toBe(1.5);
  });

  it('turns bars at the project tempo into seconds', () => {
    expect(barSeconds(8, 128)).toBe(15);
    expect(barSeconds(16, 120)).toBe(32);
    expect(barSeconds(4, 0)).toBe(8);
  });
});

describe('exactLoopWarmupSeconds', () => {
  it('warms up one whole cycle, within bounds', () => {
    expect(exactLoopWarmupSeconds(12)).toBe(12);
    expect(exactLoopWarmupSeconds(0.2)).toBe(EXACT_SETTLE_SECONDS);
    expect(exactLoopWarmupSeconds(120)).toBe(32);
  });
});

describe('loop-blend (encoder)', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  /** Frame f: every byte f * 10 (bytes wrap), in chunks of 3. */
  async function run(total: number, warmup: number, overlap: number, frameBytes = 8) {
    const tempDir = mkdtempSync(join(tmpdir(), 'loop-blend-'));
    dirs.push(tempDir);
    const blend = createLoopBlend({ tempDir, frameBytes, totalFrames: total, warmupFrames: warmup, overlapFrames: overlap });
    const out: number[][] = [];
    let current: number[] = [];
    const write = async (bytes: Buffer) => {
      current.push(...bytes);
      while (current.length >= frameBytes) { out.push(current.slice(0, frameBytes)); current = current.slice(frameBytes); }
    };
    for (let f = 0; f < total; f++) {
      const frame = Buffer.alloc(frameBytes, (f * 10) & 255);
      for (let at = 0; at < frameBytes; at += 3) await blend.write(frame.subarray(at, at + 3), f, write);
    }
    await blend.close();
    return { blend, out, left: readdirSync(tempDir) };
  }

  it('is off for a plain render', () => {
    expect(createLoopBlend({ tempDir: '/x', frameBytes: 4, totalFrames: 10 })).toBeNull();
  });

  it('drops the warmup of an exact loop and keeps every loop frame in order', async () => {
    const { blend, out } = await run(10, 4, 0);
    expect(blend.outputFrames).toBe(6);
    expect(out.map((f) => f[0])).toEqual([40, 50, 60, 70, 80, 90]);
  });

  it('crossfades the tail onto the head, rotated so only the head waits', async () => {
    // warmup 2, loop 8 (frames 2..9), overlap 3 (tail 10..12).
    const { blend, out, left } = await run(13, 2, 3);
    expect(blend.outputFrames).toBe(8);
    const w = [0, 1, 2].map((i) => loopBlendWeight(i, 3));
    expect(w[0]).toBe(0);
    expect(out.map((f) => f[0])).toEqual([
      50, 60, 70, 80, 90,
      // tail i blends toward head i: pure tail first, then more and more head.
      ...[0, 1, 2].map((i) => {
        const tail = ((10 + i) * 10) & 255;
        const head = (2 + i) * 10;
        return tail + Math.round((head - tail) * w[i]);
      }),
    ]);
    // Every byte of a frame blends alike, whatever the chunking.
    for (const frame of out) expect(new Set(frame).size).toBe(1);
    // The held head frames are gone once used.
    expect(left).toEqual([]);
  });

  it('refuses an overlap longer than half the loop', () => {
    expect(() => createLoopBlend({ tempDir: '/x', frameBytes: 4, totalFrames: 10, warmupFrames: 0, overlapFrames: 6 })).toThrow(/Invalid loop plan/);
  });
});

describe('loop camera modes', () => {
  it('offers the scene motion first, then the three loop moves the core knows', () => {
    expect(LOOP_CAMERA_MODES.map((m) => m.id)).toEqual(['scene', 'static', 'turntable', 'sway']);
  });
});
