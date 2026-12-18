import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { releaseScreenPattern, screenPatternFrames, screenPatternIsCurrent, setScreenPatternFrames, showScreenPattern } from './screenOutputStatus';

afterEach(() => {
  setScreenPatternFrames(null);
  vi.useRealTimers();
});

describe('auto-map stripes belong to one scan at a time', () => {
  it('an older scan ending late, and its delayed acknowledgement, cannot touch a newer scan', () => {
    const a = showScreenPattern('req-A', { s1: 2, s2: 0 });
    const b = showScreenPattern('req-B', { s1: 0, s2: 3 }); // B takes the projectors over
    // A's delayed "shown" check fires: it no longer describes what is on the projectors.
    expect(screenPatternIsCurrent('req-A', a)).toBe(false);
    // A ends late: nothing changes.
    expect(releaseScreenPattern('req-A')).toBe(false);
    expect(get(screenPatternFrames)).toEqual({ s1: 0, s2: 3 });
    expect(screenPatternIsCurrent('req-B', b)).toBe(true);
    // A's phone disconnects: still B's.
    releaseScreenPattern('req-A');
    expect(get(screenPatternFrames)).toEqual({ s1: 0, s2: 3 });
    // B ends: the picture comes back.
    expect(releaseScreenPattern('req-B')).toBe(true);
    expect(get(screenPatternFrames)).toEqual({});
  });

  it('a later frame of the same scan replaces the acknowledgement of its earlier one', () => {
    const first = showScreenPattern('req-A', { s1: 1 });
    const second = showScreenPattern('req-A', { s1: 2 });
    expect(screenPatternIsCurrent('req-A', first)).toBe(false);
    expect(screenPatternIsCurrent('req-A', second)).toBe(true);
  });

  it('the watchdog only clears the show that armed it', () => {
    vi.useFakeTimers();
    showScreenPattern('req-A', { s1: 1 });
    vi.advanceTimersByTime(10000);
    showScreenPattern('req-B', { s1: 5 });
    vi.advanceTimersByTime(6000); // A's 15 s would have passed
    expect(get(screenPatternFrames)).toEqual({ s1: 5 });
    vi.advanceTimersByTime(10000);
    expect(get(screenPatternFrames)).toEqual({}); // B's own watchdog, after a silent phone
  });
});
