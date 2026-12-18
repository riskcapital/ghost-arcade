import { describe, expect, it } from 'vitest';
import {
  GIVE_UP_MS, SHOW_AFTER_MS, loaderShows, readWarmup, routeWarmup, showingAt, warmupProgress, warmupStage,
  type WarmupMap,
} from './apparitionWarmup';

describe('Apparition start-up loader', () => {
  it('starts a layer warming when Apparition first draws it, and forgets it when it stops', () => {
    const a = routeWarmup({}, new Set(['L1']), 1000, 40);
    expect(a.L1).toEqual({ since: 1000, ready: false, baseline: 40 });
    // The same layer next frame: nothing changes (same object).
    expect(routeWarmup(a, new Set(['L1']), 1016, 41)).toBe(a);
    expect(routeWarmup(a, new Set(), 1032, 42)).toEqual({});
  });

  it('shows only once start-up takes longer than the threshold', () => {
    const entry = { since: 0, ready: false, baseline: null };
    expect(loaderShows(entry, SHOW_AFTER_MS - 1)).toBe(false);
    expect(loaderShows(entry, SHOW_AFTER_MS)).toBe(true);
    expect(loaderShows(entry, GIVE_UP_MS + 1)).toBe(false);
  });

  it('hides on the layer’s first frame from the core', () => {
    let map: WarmupMap = routeWarmup({}, new Set(['L1', 'L2']), 0, null);
    map = readWarmup(map, { frames: { L1: 0 }, presented: 10 });
    expect(map.L1.ready).toBe(false);
    map = readWarmup(map, { frames: { L1: 1 }, presented: 11 });
    expect(map.L1.ready).toBe(true);
    expect(map.L2.ready).toBe(false);
    expect(loaderShows(map.L1, 2000)).toBe(false);
    expect(loaderShows(map.L2, 2000)).toBe(true);
  });

  it('a layer on a warm engine never shows it', () => {
    let map: WarmupMap = routeWarmup({}, new Set(['L1']), 0, null);
    map = readWarmup(map, { frames: { L1: 2 }, presented: 5 });
    expect(loaderShows(map.L1, SHOW_AFTER_MS + 10)).toBe(false);
    expect(showingAt(map, {}, SHOW_AFTER_MS + 10)).toEqual({});
  });

  it('falls back to frames presented on a core without per-layer counts', () => {
    let map: WarmupMap = routeWarmup({}, new Set(['L1']), 0, null);
    map = readWarmup(map, { frames: null, presented: 100 });
    expect(map.L1).toMatchObject({ ready: false, baseline: 100 });
    map = readWarmup(map, { frames: null, presented: 101 });
    expect(map.L1.ready).toBe(false);
    map = readWarmup(map, { frames: null, presented: 103 });
    expect(map.L1.ready).toBe(true);
  });

  it('keeps a shown loader a moment after the frame so it fades out', () => {
    let map: WarmupMap = routeWarmup({}, new Set(['L1']), 0, null);
    let shown = showingAt(map, {}, 500);
    expect(shown.L1).toMatchObject({ since: 0, active: true });
    map = readWarmup(map, { frames: { L1: 1 }, presented: 1 });
    shown = showingAt(map, shown, 900);
    expect(shown.L1.active).toBe(false);
    expect(showingAt(map, shown, 2000)).toEqual({});
  });

  it('labels the stages in order and never fills the line before the frame', () => {
    expect(warmupStage(100)).toBe('compile');
    expect(warmupStage(1200)).toBe('warm');
    expect(warmupStage(4000)).toBe('light');
    expect(warmupProgress(60_000)).toBeLessThan(1);
    expect(warmupProgress(500)).toBeLessThan(warmupProgress(1500));
    expect(warmupProgress(10, true)).toBe(1);
  });
});
