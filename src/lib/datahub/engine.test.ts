import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { fork } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { createDataHubEngine, validateFeeds } = require('../../../electron/datahub/engine.cjs');
const { packTable, createHistory, TABLE_COLUMNS, HISTORY_COLUMNS } = require('../../../electron/datahub/texture.cjs');
const { createDataHubHost, forkSpawner } = require('../../../electron/datahub/host.cjs');

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ga-datahub-engine-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Fake clock with a timer queue; advance() runs due timers in order. */
function fakeClock(start: number) {
  let now = start;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, ms), fn }); return id; },
    clearTimeout: (id: number) => { timers.delete(id); },
    async advance(ms: number, step = 100) {
      const end = now + ms;
      while (now < end) {
        now = Math.min(end, now + step);
        for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
          if (timer.at <= now && timers.has(id)) {
            timers.delete(id);
            timer.fn();
          }
        }
        await new Promise((r) => setImmediate(r));
      }
    },
  };
}

const T0 = Date.parse('2026-12-05T12:00:00Z');

describe('feed validation', () => {
  it('needs unique short ids and known types, fills connector defaults', () => {
    const [feed] = validateFeeds([{ id: 'sky', type: 'astro:sun-moon', config: { lat: 1 } }]);
    expect(feed.config).toMatchObject({ lat: 1, lon: -0.1278, intervalMs: 1000 });
    expect(feed.enabled).toBe(true);
    expect(() => validateFeeds([{ id: '1bad', type: 'astro:sun-moon' }])).toThrow(/id/);
    expect(() => validateFeeds([{ id: 'a', type: 'nope' }])).toThrow(/unknown type/);
    expect(() => validateFeeds([{ id: 'a', type: 'astro:sun-moon' }, { id: 'a', type: 'astro:sun-moon' }])).toThrow(/twice/);
  });
});

describe('texture packing', () => {
  it('table: one row per feed, (value, raw, trig, state) per field', () => {
    const tex = packTable([
      { state: 'live', signals: [{ value: 0.5, raw: 12, trigEnv: 1, valid: true }] },
      { state: 'replay', signals: [{ value: 0.25, raw: 3, trigEnv: 0, valid: true }, { value: 0, raw: 0, trigEnv: 0, valid: false }] },
    ]);
    expect(tex).toMatchObject({ slot: 0, width: TABLE_COLUMNS, height: 2 });
    expect([...tex.floats.slice(0, 4)]).toEqual([0.5, 12, 1, 1]);
    const row1 = TABLE_COLUMNS * 4;
    expect([...tex.floats.slice(row1, row1 + 8)]).toEqual([0.25, 3, 0, 0.5, 0, 0, 0, 0]);
  });
  it('history scrolls left with the newest sample in the last column', () => {
    const history = createHistory();
    history.reset(2);
    for (let i = 1; i <= 3; i++) history.push([{ value: i / 10, raw: i, trigEnv: 0, state: 1 }, { value: 1, raw: -i, trigEnv: 0, state: 1 }]);
    const tex = history.pack();
    expect(tex).toMatchObject({ slot: 1, width: HISTORY_COLUMNS, height: 2 });
    const col = (row: number, c: number) => tex.floats[(row * HISTORY_COLUMNS + c) * 4 + 1];
    expect([col(0, 253), col(0, 254), col(0, 255)]).toEqual([1, 2, 3]);
    expect(col(0, 252)).toBe(0);
    expect(col(1, 255)).toBe(-3);
  });
});

describe('engine', () => {
  it('polls, conditions at tick rate, lays out data:<feed>.<field> and packs dataTex0', async () => {
    const clock = fakeClock(T0);
    let wind = 5;
    const fetch = async () => new Response(JSON.stringify({ current: { wind_speed_10m: wind, wind_direction_10m: 0, temperature_2m: 10 } }));
    const layouts: any[] = [];
    const engine = createDataHubEngine({
      cacheDir: tempDir(), env: { fetch, now: clock.now }, now: clock.now,
      setTimer: clock.setTimeout, clearTimer: clock.clearTimeout, onLayout: (l: any) => layouts.push(l),
    });
    engine.configure([
      { id: 'sky', type: 'astro:sun-moon', config: { lat: 51.5, lon: -0.12 } },
      { id: 'weather', type: 'weather:open-meteo', config: { lat: 51.5, lon: -0.12, intervalMs: 60000 }, fields: { windSpeed: { domain: [0, 20], smoothing: { mode: 'slew', tauMs: 500 } } } },
    ]);
    expect(layouts.at(-1).signals.map((s: any) => s.name)).toContain('data:weather.windSpeed');
    const windSignal = layouts.at(-1).signals.find((s: any) => s.name === 'data:weather.windSpeed');
    expect(windSignal).toMatchObject({ row: 1, column: 0 });
    await clock.advance(200);
    let frame: any;
    for (let i = 0; i < 120; i++) frame = engine.tick(1 / 60);
    expect(frame.values[windSignal.index]).toBeCloseTo(0.25, 2);
    const table = frame.textures[0];
    expect(table).toMatchObject({ slot: 0, width: 16, height: 2 });
    expect(table.floats[(1 * 16 + 0) * 4 + 1]).toBe(5); // raw
    expect(table.floats[(1 * 16 + 0) * 4 + 3]).toBe(1); // live
    // Sun elevation at London noon in December: low but up.
    const sunEl = layouts.at(-1).signals.find((s: any) => s.name === 'data:sky.sunElevation');
    expect(table.floats[(0 * 16 + sunEl.column) * 4 + 1]).toBeGreaterThan(10);
    // Next poll: the value slews over rather than stepping.
    wind = 15;
    await clock.advance(60000, 5000);
    frame = engine.tick(1 / 60);
    expect(frame.values[windSignal.index]).toBeLessThan(0.3);
    for (let i = 0; i < 180; i++) frame = engine.tick(1 / 60);
    expect(frame.values[windSignal.index]).toBeCloseTo(0.75, 2);
    engine.stop();
  });

  it('a hung API never stalls ticks and the feed fails over and backs off', async () => {
    const clock = fakeClock(T0);
    let hang = false;
    let calls = 0;
    const fetch = async (_url: string, init: any) => {
      calls += 1;
      if (hang) return new Promise(() => {}); // ignores even the abort
      return new Response(JSON.stringify({ current: { wind_speed_10m: 8, wind_direction_10m: 90 } }));
    };
    const statuses: any[] = [];
    const engine = createDataHubEngine({
      cacheDir: tempDir(), env: { fetch, now: clock.now }, now: clock.now,
      setTimer: clock.setTimeout, clearTimer: clock.clearTimeout, onStatus: (s: any) => statuses.push(s), crossfadeMs: 1000,
    });
    engine.configure([{ id: 'w', type: 'weather:open-meteo', config: { lat: 0, lon: 0, intervalMs: 60000 }, staleAfterMs: 90000 }]);
    await clock.advance(100);
    engine.tick(1 / 60);
    expect(engine.status()[0].state).toBe('live');
    hang = true;
    // Poll at 60 s hangs; the guard (120 s) fails it; retries back off from 5 s.
    const started = Date.now();
    for (let s = 0; s < 400; s += 5) {
      await clock.advance(5000, 1000);
      engine.tick(1 / 60);
    }
    expect(Date.now() - started).toBeLessThan(5000);
    const status = engine.status()[0];
    expect(status.failures).toBeGreaterThanOrEqual(2);
    expect(status.error).toMatch(/did not finish/);
    expect(['stale', 'replay']).toContain(status.state);
    expect(status.warning).toMatch(/offline/);
    expect(calls).toBeLessThan(10);
    engine.stop();
  });

  it('re-tunes a running feed without fetching it again, and sends raw readings', async () => {
    const clock = fakeClock(T0);
    let calls = 0;
    const fetch = async () => { calls += 1; return new Response(JSON.stringify({ current: { wind_speed_10m: 10, wind_direction_10m: 0 } })); };
    const engine = createDataHubEngine({
      cacheDir: tempDir(), env: { fetch, now: clock.now }, now: clock.now,
      setTimer: clock.setTimeout, clearTimer: clock.clearTimeout,
    });
    const spec = { id: 'w', type: 'weather:open-meteo', config: { lat: 0, lon: 0, intervalMs: 600000 }, fields: { windSpeed: { domain: [0, 20], smoothing: { mode: 'none' } } } };
    engine.configure([spec]);
    await clock.advance(200);
    let frame = engine.tick(1 / 60);
    expect(calls).toBe(1);
    expect(frame.values[0]).toBeCloseTo(0.5, 3);
    expect(frame.raw[0]).toBe(10);
    // A new range and label: same source, so no new request and no jump back to 0.
    engine.configure([{ ...spec, label: 'Wind', fields: { windSpeed: { domain: [0, 40], smoothing: { mode: 'none' } } } }]);
    await clock.advance(200);
    frame = engine.tick(1 / 60);
    expect(calls).toBe(1);
    expect(frame.values[0]).toBeCloseTo(0.25, 3);
    expect(engine.status()[0]).toMatchObject({ label: 'Wind', state: 'live' });
    // A new location is a different source: fetched again.
    engine.configure([{ ...spec, config: { ...spec.config, lat: 10 } }]);
    await clock.advance(200);
    expect(calls).toBe(2);
    engine.stop();
  });

  it('connector events become trigger impulses and events', async () => {
    const clock = fakeClock(T0);
    let features: any[] = [];
    const fetch = async () => new Response(JSON.stringify({ features }));
    const events: any[] = [];
    const engine = createDataHubEngine({
      cacheDir: tempDir(), env: { fetch, now: clock.now }, now: clock.now,
      setTimer: clock.setTimeout, clearTimer: clock.clearTimeout, onEvent: (e: any) => events.push(e),
    });
    engine.configure([{ id: 'quakes', type: 'seismic:usgs', config: { intervalMs: 30000, minMagnitude: 3 } }]);
    await clock.advance(100);
    engine.tick(1 / 60);
    features = [{ id: 'q1', properties: { mag: 5.1, time: T0, place: 'Somewhere' }, geometry: { coordinates: [0, 0, 10] } }];
    await clock.advance(30000, 1000);
    const index = engine.signals.find((s: any) => s.name === 'data:quakes.latestMagnitude').index;
    const frame = engine.tick(1 / 60);
    expect(frame.trig[index]).toBe(1);
    expect(frame.textures[0].floats[(0 * 16 + 0) * 4 + 2]).toBe(1); // trigger envelope
    expect(events).toEqual([expect.objectContaining({ signal: 'data:quakes.latestMagnitude', kind: 'quake', value: 5.1 })]);
    const later = engine.tick(0.5);
    expect(later.trig[index]).toBe(0);
    expect(later.textures[0].floats[2]).toBeLessThan(0.2);
    engine.stop();
  });

  it('keeps unchanged feeds running across reconfiguration, and stubs report an error', async () => {
    const engine = createDataHubEngine({ cacheDir: tempDir() });
    engine.configure([{ id: 'sky', type: 'astro:sun-moon', config: { lat: 0, lon: 0 } }]);
    const v1 = engine.layoutVersion;
    engine.configure([
      { id: 'sky', type: 'astro:sun-moon', config: { lat: 0, lon: 0 } },
      { id: 'buoy', type: 'ocean:noaa-buoy', config: {} },
    ]);
    expect(engine.layoutVersion).toBe(v1 + 1);
    const buoy = engine.status().find((s: any) => s.id === 'buoy');
    expect(buoy).toMatchObject({ state: 'error' });
    expect(buoy.error).toMatch(/not available yet/);
    engine.stop();
  });
});

describe('worker process', () => {
  it('runs feeds out of process and streams frames with dataTex0 to the host', async () => {
    const frames: any[] = [];
    const host = createDataHubHost({
      spawn: forkSpawner(fork, { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }),
      cacheDir: tempDir(),
      onFrame: (frame: any) => frames.push(frame),
      sendTexture: async () => {},
    });
    try {
      const result = await host.configure([{ id: 'sky', type: 'astro:sun-moon', config: { lat: 59.437, lon: 24.7536 } }]);
      expect(result.signals).toBe(8);
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && (frames.length < 5 || !frames.at(-1).textures[0].floats[3])) await new Promise((r) => setTimeout(r, 50));
      const frame = frames.at(-1);
      expect(frame.values).toBeInstanceOf(Float32Array);
      expect(frame.values.length).toBe(8);
      expect(frame.textures[0]).toMatchObject({ slot: 0, width: 16, height: 1 });
      expect(frame.textures[0].floats).toBeInstanceOf(Float32Array);
      expect(frame.textures[0].floats[3]).toBe(1); // live
      const state = host.state();
      expect(state.running).toBe(true);
      expect(state.layout.signals[1].name).toBe('data:sky.sunElevation');
      expect(state.stats.textureUploads).toBeGreaterThan(0);
      await expect(host.test({ id: 't', type: 'astro:sun-moon', config: { lat: 0, lon: 0 } })).resolves.toHaveProperty('values.sunElevation');
      await expect(host.test({ id: 't', type: 'astro:sun-moon', config: { lat: 99, lon: 0 } })).rejects.toThrow(/lat/);
    } finally {
      await host.stop();
    }
  }, 20000);

  it('restarts a worker that dies', async () => {
    let spawned = 0;
    const real = forkSpawner(fork, { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const children: any[] = [];
    const host = createDataHubHost({
      spawn: (path: string) => { spawned += 1; const c = real(path); children.push(c); return c; },
      cacheDir: tempDir(),
    });
    try {
      await host.configure([{ id: 'sky', type: 'astro:sun-moon', config: { lat: 0, lon: 0 } }]);
      children[0].kill();
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && !(spawned === 2 && host.state().running && host.state().lastFrameAt)) await new Promise((r) => setTimeout(r, 50));
      expect(spawned).toBe(2);
      expect(host.state().stats.restarts).toBe(1);
    } finally {
      await host.stop();
    }
  }, 20000);
});
