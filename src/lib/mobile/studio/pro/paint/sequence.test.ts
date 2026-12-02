import { describe, expect, it } from 'vitest';
import { playbackProgress, sequenceSlots, strokeProgress, DEFAULT_PLAYBACK } from './sequence';

// Values worked out from the desktop's lightPaintingSequenceSlots / lightPaintingStrokeProgress
// (src/lib/renderer/lightPaintingNative.ts), which these are copied from.
describe('draw modes match the desktop', () => {
  const centers = [{ x: 0.1, y: 0.9 }, { x: 0.5, y: 0.5 }, { x: 0.9, y: 0.1 }, { x: 0.3, y: 0.6 }];
  it('orders strokes', () => {
    expect(sequenceSlots(centers, 'recorded', 1, 0)).toEqual([0, 1, 2, 3]);
    expect(sequenceSlots(centers, 'alternating', 1, 0)).toEqual([0, 2, 3, 1]);
    expect(sequenceSlots(centers, 'topDown', 1, 0)).toEqual([3, 1, 0, 2]);
    expect(sequenceSlots(centers, 'bottomUp', 1, 0)).toEqual([0, 2, 3, 1]);
    expect(sequenceSlots(centers, 'centerOut', 1, 0)[1]).toBe(0);
    expect(sequenceSlots(centers, 'outsideIn', 1, 0)[1]).toBe(3);
    const r = sequenceSlots(centers, 'random', 7, 0);
    expect([...r].sort()).toEqual([0, 1, 2, 3]);
    expect(sequenceSlots(centers, 'random', 7, 0)).toEqual(r);
  });
  it('staggers, loops and plays once', () => {
    const base = { durations: [2, 2], order: [0, 1], stagger: true, gap: 1, hold: 0 };
    expect(strokeProgress({ ...base, loop: 'forward', time: 1 })).toEqual([0.5, 0]);
    expect(strokeProgress({ ...base, loop: 'forward', time: 4 })).toEqual([1, 0.5]);
    expect(strokeProgress({ ...base, loop: 'forward', time: 6 })).toEqual([0, 0]);
    expect(strokeProgress({ ...base, loop: 'once', time: 60 })).toEqual([1, 1]);
    expect(strokeProgress({ ...base, stagger: false, loop: 'forward', time: 1 })).toEqual([0.5, 0.5]);
    expect(strokeProgress({ ...base, loop: 'reverse', time: 1 })).toEqual([1, 1]);
  });
  it('gives every draw-on stroke a progress by id', () => {
    const strokes = [{ id: 'a', beats: 2, samples: [{ x: 0, y: 0 }] }, { id: 'b', beats: 2, samples: [{ x: 1, y: 1 }] }];
    const m = playbackProgress(strokes, { ...DEFAULT_PLAYBACK, gapBeats: 0 }, 1);
    expect(m.get('a')).toBeCloseTo(0.5);
    expect(m.get('b')).toBe(0);
  });
});
