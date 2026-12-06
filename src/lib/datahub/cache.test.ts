import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { createFeedCache, createFailover, safeFeedDir, nearestIndex, HOUR_MS, DAY_MS } = require('../../../electron/datahub/cache.cjs');

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ga-datahub-cache-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const T0 = Date.parse('2026-12-01T00:00:00Z');

describe('feed cache (24 h ring on disk)', () => {
  it('keeps feed folders inside the cache folder', () => {
    expect(safeFeedDir('weather-1')).toBe('weather-1');
    expect(safeFeedDir('../../etc')).toBe('______etc');
    expect(() => safeFeedDir('..')).toThrow();
  });

  it('writes hourly segments, throttles, and reloads what it wrote', async () => {
    const dir = tempDir();
    let now = T0;
    const cache = createFeedCache({ dir, feedId: 'weather', now: () => now, minIntervalMs: 60000 });
    for (let minute = 0; minute < 180; minute += 1) {
      now = T0 + minute * 60000;
      cache.record({ wind: minute, temp: 10 + minute / 100 }, now);
      cache.record({ wind: -1 }, now + 1000); // throttled
    }
    await cache.flush();
    expect(cache.size()).toBe(180);
    const files = readdirSync(join(dir, 'weather')).sort();
    expect(files).toEqual(['h00.jsonl', 'h01.jsonl', 'h02.jsonl']);
    expect(JSON.parse(readFileSync(join(dir, 'weather', 'h01.jsonl'), 'utf8').split('\n')[0])).toEqual({ hour: Math.floor(T0 / HOUR_MS) + 1 });

    const reloaded = createFeedCache({ dir, feedId: 'weather', now: () => now });
    expect(await reloaded.load()).toBe(180);
    expect(reloaded.sampleAt(T0 + 90 * 60000 + 20000).v.wind).toBe(90);
    expect(reloaded.history('wind', 1, now).length).toBe(61);
  });

  it('is a ring: a segment from yesterday is overwritten, nothing older than a day loads', async () => {
    const dir = tempDir();
    let now = T0;
    const cache = createFeedCache({ dir, feedId: 'f', now: () => now, minIntervalMs: 0 });
    cache.record({ x: 1 }, T0 + 5 * 60000);
    now = T0 + DAY_MS + 10 * 60000; // same segment (h00), next day
    cache.record({ x: 2 }, now);
    await cache.flush();
    const lines = readFileSync(join(dir, 'f', 'h00.jsonl'), 'utf8').trim().split('\n');
    expect(lines.length).toBe(2); // header + today's only
    const reloaded = createFeedCache({ dir, feedId: 'f', now: () => now });
    await reloaded.load();
    expect(reloaded.size()).toBe(1);
    expect(reloaded.latest().v.x).toBe(2);
  });

  it('survives a torn last line and a garbage segment', async () => {
    const dir = tempDir();
    const now = T0 + 30 * 60000;
    const cache = createFeedCache({ dir, feedId: 'f', now: () => now, minIntervalMs: 0 });
    cache.record({ x: 1 }, T0 + 60000);
    cache.record({ x: 2 }, T0 + 120000);
    await cache.flush();
    writeFileSync(join(dir, 'f', 'h00.jsonl'), `${readFileSync(join(dir, 'f', 'h00.jsonl'), 'utf8')}{"t":12`);
    writeFileSync(join(dir, 'f', 'h05.jsonl'), 'not json\n{"t":1}\n');
    const reloaded = createFeedCache({ dir, feedId: 'f', now: () => now });
    expect(await reloaded.load()).toBe(2);
  });

  it('finds the nearest sample', () => {
    const samples = [{ t: 0 }, { t: 10 }, { t: 20 }];
    expect(nearestIndex(samples, -5)).toBe(0);
    expect(nearestIndex(samples, 14)).toBe(1);
    expect(nearestIndex(samples, 16)).toBe(2);
    expect(nearestIndex(samples, 99)).toBe(2);
    expect(nearestIndex([], 1)).toBe(-1);
  });
});

describe('failover (replay on outage)', () => {
  async function dayOfData() {
    const dir = tempDir();
    let now = T0;
    const cache = createFeedCache({ dir, feedId: 'w', now: () => now, minIntervalMs: 0 });
    // Yesterday: the value is the hour of day.
    for (let minute = 0; minute <= 24 * 60; minute += 10) {
      now = T0 + minute * 60000;
      cache.record({ wind: (minute / 60) % 24 }, now);
    }
    await cache.flush();
    return { cache, start: now };
  }

  it('stays live while data is fresh', async () => {
    const { cache, start } = await dayOfData();
    const fo = createFailover({ cache, staleAfterMs: 60000, crossfadeMs: 10000, label: 'Weather' });
    fo.live({ wind: 50 }, start);
    const out = fo.update(start + 1000);
    expect(out).toMatchObject({ state: 'live', mix: 0, warning: null, values: { wind: 50 } });
  });

  it('crossfades to the same time yesterday on failure, then back on recovery', async () => {
    const { cache, start } = await dayOfData();
    const fo = createFailover({ cache, staleAfterMs: 600000, crossfadeMs: 10000, failuresToOutage: 2, label: 'Weather' });
    fo.live({ wind: 50 }, start);
    fo.update(start);
    fo.failed();
    expect(fo.update(start + 1000).state).toBe('live'); // one failure is not an outage
    fo.failed();
    const t = start + 6 * HOUR_MS; // 06:00 the next day -> yesterday's 06:00 = 6
    const first = fo.update(t - 5000);
    expect(first.state).toBe('replay');
    expect(first.warning).toMatch(/Weather is offline/);
    const mid = fo.update(t);
    expect(mid.mix).toBeCloseTo(0.5, 5);
    expect(mid.values.wind).toBeCloseTo(50 * 0.5 + 6 * 0.5, 0);
    const full = fo.update(t + 5000);
    expect(full.mix).toBe(1);
    expect(full.values.wind).toBeCloseTo(6, 0);
    // Recovery: fresh live data fades back rather than stepping.
    fo.live({ wind: 20 }, t + 6000);
    const back = fo.update(t + 10000);
    expect(back.state).toBe('live');
    expect(back.mix).toBeCloseTo(0.5, 5);
    expect(back.values.wind).toBeGreaterThan(6);
    expect(back.values.wind).toBeLessThan(20);
    expect(fo.update(t + 20000).values.wind).toBe(20);
  });

  it('goes stale (holding) with an empty cache, and waits with nothing at all', async () => {
    const cache = createFeedCache({ dir: tempDir(), feedId: 'x', now: () => T0, minIntervalMs: 0 });
    const fo = createFailover({ cache, staleAfterMs: 1000, crossfadeMs: 0, label: 'X' });
    expect(fo.update(T0).state).toBe('waiting');
    fo.live({ v: 3 }, T0);
    const out = fo.update(T0 + 5000);
    expect(out.state).toBe('stale');
    expect(out.values.v).toBe(3);
    expect(out.warning).toMatch(/holding/);
  });

  it('starts straight on replay when the app boots into an outage', async () => {
    const { cache, start } = await dayOfData();
    const fo = createFailover({ cache, staleAfterMs: 1000, crossfadeMs: 10000, label: 'W' });
    const out = fo.update(start + 3 * HOUR_MS);
    expect(out.state).toBe('replay');
    expect(out.mix).toBe(1);
    expect(out.values.wind).toBeCloseTo(3, 0);
  });
});
