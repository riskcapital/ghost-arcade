import { afterEach, describe, expect, it, vi } from 'vitest';

// The frame store's clip-source cache reaches the GPU runner and the settings store; not needed here.
vi.mock('../../show/tracks/showClipSources', () => ({ ShowClipSources: class {} }));
import { showTrackFrame } from '../../stores/showTrackFrame';
import { setTextClipFrameClock, textClipFrameClock, textClipFrameOffline, textClipTime } from './textClipTime';

/**
 * A lyric block's clock in an offline render: the render seeks the show one
 * frame at a time on its own clock, so every frame of a text block must land
 * exactly on the block's time at that frame, whatever the wall clock did and
 * in whatever order the frames come (the same frame as a scrub would draw).
 */
describe('text block clock under an offline render', () => {
  afterEach(() => showTrackFrame.set(null));

  it('lands every frame on the block time, forwards, backwards and with a stalled wall clock', () => {
    const state: { textClipAnchor?: { key: string; at: number; show: number | null } } = {};
    const start = 1.8;
    const frames = [2.0, 2.0 + 1 / 60, 2.0 + 2 / 60, 3.1, 2.5, 4.39];
    let wall = 100;
    for (const show of frames) {
      showTrackFrame.set({ time: show, playing: false, seekGeneration: 1, manualClock: true } as any);
      wall += Math.random() * 0.5; // the render's frames take as long as they take
      const t = textClipTime(state, { clipId: 'c', localTime: show - start, rate: 1, paused: true }, wall);
      expect(t).toBeCloseTo(show - start, 9);
    }
  });

  it('while playing, carries on from the frame clock between scene builds', () => {
    const state: { textClipAnchor?: { key: string; at: number; show: number | null } } = {};
    showTrackFrame.set({ time: 2, playing: true, seekGeneration: 1, manualClock: false } as any);
    expect(textClipTime(state, { clipId: 'c', localTime: 0.2, rate: 1, paused: false }, 10)).toBeCloseTo(0.2);
    expect(textClipTime(state, { clipId: 'c', localTime: 0.2, rate: 1, paused: false }, 10.5)).toBeCloseTo(0.7);
  });

  it('the 3D lyric looks read the core frame clock, not the wall clock', () => {
    setTextClipFrameClock(12.5);
    const wall = vi.spyOn(performance, 'now').mockReturnValue(999_999);
    expect(textClipFrameClock()).toBe(12.5);
    expect(textClipFrameOffline()).toBe(false);
    setTextClipFrameClock(3, true);
    expect(textClipFrameOffline()).toBe(true);
    setTextClipFrameClock(null);
    expect(textClipFrameClock()).toBeCloseTo(999.999);
    expect(textClipFrameOffline()).toBe(false);
    wall.mockRestore();
  });
});
