import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const shared = require('../../../electron/datahub/connectors/shared.cjs');
const env = require('../../../electron/datahub/connectors/environment.cjs');
const generic = require('../../../electron/datahub/connectors/generic.cjs');
const registry = require('../../../electron/datahub/connectors/index.cjs');

/** fetch stand-in: route table of url-prefix -> body | Error | (url, init) => Response. */
function mockFetch(routes: Record<string, unknown>) {
  const calls: Array<{ url: string; init: any }> = [];
  const fetch = async (url: string, init: any = {}) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    if (!key) return new Response('not found', { status: 404 });
    const route = routes[key];
    if (route instanceof Error) throw route;
    if (typeof route === 'function') return (route as any)(url, init);
    return new Response(typeof route === 'string' ? route : JSON.stringify(route), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, calls };
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('JSONPath-lite', () => {
  const doc = { a: { b: [{ v: 1 }, { v: '2.5' }, { v: 7 }] }, 'odd key': { x: 3 }, flag: true, n: null };
  it('reads keys, indices, quoted keys and reduces wildcards', () => {
    expect(shared.compileSelector('$.a.b[1].v')(doc)).toBe(2.5);
    expect(shared.compileSelector('$.a.b[-1].v')(doc)).toBe(7);
    expect(shared.compileSelector("$['odd key'].x")(doc)).toBe(3);
    expect(shared.compileSelector('$.a.b[*].v | max')(doc)).toBe(7);
    expect(shared.compileSelector('$.a.b[*].v | avg')(doc)).toBeCloseTo(3.5);
    expect(shared.compileSelector('$.a.b[*].v | count')(doc)).toBe(3);
    expect(shared.compileSelector('$.a.b[*].v')(doc)).toBe(7); // last by default
    expect(shared.compileSelector('$.flag')(doc)).toBe(1);
    expect(shared.compileSelector('$.n')(doc)).toBeUndefined();
    expect(shared.compileSelector('$.missing.deep')(doc)).toBeUndefined();
  });
  it('refuses selectors it cannot run', () => {
    for (const bad of ['a.b', '$.a[', '$..a', '$.a[?(@.v)]', '$.a | median', '$.a[*].b[*]']) {
      expect(() => shared.compileSelector(bad), bad).toThrow();
    }
    expect(() => shared.compileSelectors({ 'bad name': '$.a' })).toThrow();
    expect(() => shared.compileSelectors({})).toThrow();
  });
});

describe('fetchJson', () => {
  it('times out a hung server and refuses huge or non-JSON bodies', async () => {
    const hung = { fetch: (_url: string, init: any) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))) };
    await expect(shared.fetchJson(hung, 'https://x.test/', { timeoutMs: 20 })).rejects.toThrow(/timed out/);
    const big = mockFetch({ 'https://x.test/': () => new Response('x', { headers: { 'content-length': String(shared.MAX_BODY_BYTES + 1) } }) });
    await expect(shared.fetchJson(big, 'https://x.test/')).rejects.toThrow(/too large/);
    const html = mockFetch({ 'https://x.test/': '<html>' });
    await expect(shared.fetchJson(html, 'https://x.test/')).rejects.toThrow(/not JSON/);
    const limited = mockFetch({ 'https://x.test/': () => new Response('slow down', { status: 429, headers: { 'retry-after': '30' } }) });
    await expect(shared.fetchJson(limited, 'https://x.test/')).rejects.toMatchObject({ status: 429, retryAfterMs: 30000 });
  });
  it('allows only http(s)', () => {
    expect(() => shared.checkUrl('file:///etc/passwd')).toThrow();
    expect(() => shared.checkUrl('javascript:alert(1)')).toThrow();
    expect(shared.checkUrl('https://api.example.test/x').hostname).toBe('api.example.test');
  });
});

describe('weather:open-meteo', () => {
  const reply = { current: { time: '2026-12-05T12:00', temperature_2m: 4.2, relative_humidity_2m: 81, precipitation: 0.3, cloud_cover: 75, wind_speed_10m: 10, wind_direction_10m: 270, wind_gusts_10m: 17.5 } };
  it('asks only for the location and turns wind into a vector', async () => {
    const net = mockFetch({ 'https://api.open-meteo.com/v1/forecast': reply });
    const feed = registry.getConnector('weather:open-meteo').create({ lat: 59.437, lon: 24.7536 }, net);
    const { values } = await feed.poll();
    const url = new URL(net.calls[0].url);
    expect([...url.searchParams.keys()].sort()).toEqual(['current', 'latitude', 'longitude', 'wind_speed_unit']);
    expect(url.searchParams.get('latitude')).toBe('59.4370');
    expect(values).toMatchObject({ temperature: 4.2, humidity: 81, windSpeed: 10, windGusts: 17.5, windDirection: 270, cloudCover: 75 });
    // From the west (270) blows towards the east: +x.
    expect(values.windX).toBeCloseTo(10);
    expect(values.windY).toBeCloseTo(0);
    expect(feed.intervalMs).toBe(600000);
  });
  it('fails loudly on a reply without data and refuses a bad location', async () => {
    const feed = registry.getConnector('weather:open-meteo').create({ lat: 1, lon: 2 }, mockFetch({ 'https://api.open-meteo.com': { error: true } }));
    await expect(feed.poll()).rejects.toThrow(/current/);
    expect(() => registry.getConnector('weather:open-meteo').create({ lat: 'x', lon: 0 })).toThrow();
  });
});

describe('seismic:usgs', () => {
  const quake = (id: string, mag: number, minutesAgo: number, lon = -122, lat = 37, depth = 8) => ({
    id, properties: { mag, time: NOW - minutesAgo * 60000, place: `${id} place` }, geometry: { coordinates: [lon, lat, depth] },
  });
  const NOW = Date.parse('2026-12-05T12:00:00Z');
  it('summarises, measures distance and only spikes on quakes it has not seen', async () => {
    let features = [quake('a', 2.1, 50), quake('b', 4.6, 10, -122.4, 37.8, 12)];
    const net = { ...mockFetch({ 'https://earthquake.usgs.gov/': () => new Response(JSON.stringify({ features })) }), now: () => NOW };
    const feed = registry.getConnector('seismic:usgs').create({ lat: 37.77, lon: -122.42, minMagnitude: 3 }, net);
    const first = await feed.poll();
    expect(first.values).toMatchObject({ count: 2, maxMagnitude: 4.6, latestMagnitude: 4.6, latestDepth: 12 });
    expect(first.values.latestDistance).toBeLessThan(5);
    expect(first.values.latestAgeMinutes).toBeCloseTo(10);
    expect(first.events).toEqual([]); // first poll primes
    features = [quake('c', 3.4, 1), quake('d', 1.0, 2), ...features];
    const second = await feed.poll();
    expect(second.events.map((e: any) => [e.kind, e.value])).toEqual([['quake', 3.4]]);
    expect((await feed.poll()).events).toEqual([]);
  });
  it('filters by radius', () => {
    const doc = { features: [quake('near', 3, 1, -122.4, 37.8), quake('far', 6, 2, 140, 35)] };
    const { values } = env.parseUsgs(doc, { lat: 37.77, lon: -122.42, radiusKm: 500, seen: new Set(), nowMs: NOW });
    expect(values.count).toBe(1);
    expect(values.maxMagnitude).toBe(3);
  });
});

describe('space:noaa-swpc', () => {
  it('reads the newest value from header-row tables and object lists, tolerating one failure', async () => {
    const net = mockFetch({
      [env.SWPC.plasma]: [['time_tag', 'density', 'speed', 'temperature'], ['2026-12-05 11:50', '4.1', '402.3', '1'], ['2026-12-05 11:55', '5.2', null, '1'], ['2026-12-05 12:00', null, '410.0', '1']],
      [env.SWPC.mag]: new Error('ECONNRESET'),
      [env.SWPC.kp]: [{ time_tag: '2026-12-05T09:00:00', Kp: 3.33 }, { time_tag: '2026-12-05T12:00:00', Kp: 4.67 }],
    });
    const feed = registry.getConnector('space:noaa-swpc').create({}, net);
    const { values } = await feed.poll();
    expect(values).toEqual({ solarWindSpeed: 410, density: 5.2, kp: 4.67 });
  });
  it('fails when every product fails', async () => {
    const feed = registry.getConnector('space:noaa-swpc').create({}, mockFetch({ 'https://': new Error('offline') }));
    await expect(feed.poll()).rejects.toThrow(/offline/);
  });
});

describe('http:json', () => {
  it('polls with headers (env secrets expanded) and GraphQL bodies', async () => {
    const net = { ...mockFetch({ 'https://api.example.test/': { data: { rooms: [{ co2: 410 }, { co2: 980 }] } } }), processEnv: { MUSEUM_TOKEN: 's3cret' } };
    const feed = registry.getConnector('http:json').create({
      url: 'https://api.example.test/graphql', method: 'POST', graphql: '{ rooms { co2 } }',
      headers: { Authorization: 'Bearer ${env:MUSEUM_TOKEN}' }, fields: { co2max: '$.data.rooms[*].co2 | max', first: '$.data.rooms[0].co2' },
    }, net);
    const { values } = await feed.poll();
    expect(values).toEqual({ co2max: 980, first: 410 });
    expect(net.calls[0].init.headers.Authorization).toBe('Bearer s3cret');
    expect(JSON.parse(net.calls[0].init.body)).toEqual({ query: '{ rooms { co2 } }', variables: {} });
  });
  it('refuses unsafe settings up front', () => {
    const c = registry.getConnector('http:json');
    expect(() => c.create({ url: 'file:///x', fields: { a: '$.a' } })).toThrow();
    expect(() => c.create({ url: 'https://x.test', fields: { a: '$.a' }, headers: { Host: 'evil' } })).toThrow();
    expect(() => c.create({ url: 'https://x.test', method: 'DELETE', fields: { a: '$.a' } })).toThrow();
    expect(c.create({ url: 'https://x.test', fields: { a: '$.a' }, intervalMs: 10 }).intervalMs).toBe(2000);
  });
});

describe('streams', () => {
  it('ws:stream subscribes, throttles, and reconnects with backoff', async () => {
    const sockets: any[] = [];
    class FakeSocket {
      sent: string[] = [];
      onopen: any; onmessage: any; onclose: any; onerror: any;
      constructor(public url: string) { sockets.push(this); queueMicrotask(() => this.onopen?.()); }
      send(text: string) { this.sent.push(text); }
      close() { this.onclose?.({ code: 1000 }); }
    }
    const timers: Array<[() => void, number]> = [];
    let now = 0;
    const emitted: any[] = [];
    const errors: string[] = [];
    const feed = registry.getConnector('ws:stream').create(
      { url: 'wss://stream.example.test/', subscribe: { op: 'sub' }, fields: { price: '$.p' }, throttleMs: 100 },
      { WebSocket: FakeSocket, now: () => now, setTimeout: (fn: () => void, ms: number) => { timers.push([fn, ms]); return timers.length; }, clearTimeout: () => {} },
    );
    feed.start((r: any) => emitted.push(r.values), (e: Error) => errors.push(e.message));
    await Promise.resolve();
    expect(sockets[0].sent).toEqual(['{"op":"sub"}']);
    sockets[0].onmessage({ data: '{"p": 1}' });
    now = 50;
    sockets[0].onmessage({ data: '{"p": 2}' }); // inside the throttle window: held
    sockets[0].onmessage({ data: 'not json' });
    sockets[0].onmessage({ data: '{"p": 3}' }); // merged with the held one
    expect(emitted).toEqual([{ price: 1 }]);
    expect(timers.at(-1)![1]).toBe(50); // trailing flush when the window closes
    now = 100;
    timers.at(-1)![0]();
    expect(emitted).toEqual([{ price: 1 }, { price: 3 }]);
    sockets[0].onclose({ code: 1006 });
    expect(errors[0]).toMatch(/closed: code 1006; retrying in 1 s/);
    expect(timers.at(-1)![1]).toBe(1000);
    timers.at(-1)![0]();
    expect(sockets.length).toBe(2);
    sockets[1].onclose({ code: 1006 });
    expect(timers.at(-1)![1]).toBe(2000);
    feed.stop();
  });

  it('sse parser splits events and joins multi-line data', () => {
    const got: string[] = [];
    const parse = generic.createSseParser((d: string) => got.push(d));
    parse('data: {"a":1}\n\nda');
    parse('ta: line1\ndata: line2\r\n\r\n: comment\n\n');
    expect(got).toEqual(['{"a":1}', 'line1\nline2']);
  });
});

describe('file:watch', () => {
  it('reads the last CSV row and re-reads only when the file changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ga-datahub-file-'));
    dirs.push(dir);
    const file = join(dir, 'visitors.csv');
    writeFileSync(file, 'time,visitors,"co2 ppm"\n09:00,12,420\n10:00,40,"615"\n');
    const feed = registry.getConnector('file:watch').create({ path: file }, {});
    const first = await feed.poll();
    expect(first.values).toEqual({ visitors: 40, co2_ppm: 615 });
    expect((await feed.poll()).unchanged).toBe(true);
    writeFileSync(file, 'time,visitors,"co2 ppm"\n09:00,12,420\n10:00,40,615\n11:00,77,700\n');
    expect((await feed.poll()).values.visitors).toBe(77);
  });
  it('reads JSON with selectors and refuses relative paths', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ga-datahub-file-'));
    dirs.push(dir);
    const file = join(dir, 'signage.json');
    writeFileSync(file, JSON.stringify({ hall: { level: 0.7 } }));
    const feed = registry.getConnector('file:watch').create({ path: file, fields: { level: '$.hall.level' } }, {});
    expect((await feed.poll()).values).toEqual({ level: 0.7 });
    expect(() => registry.getConnector('file:watch').create({ path: 'relative.csv' })).toThrow(/absolute/);
  });
  it('csv helper handles quotes, semicolons and row picks', () => {
    expect(generic.splitCsvLine('a,"b, c","d ""q"""')).toEqual(['a', 'b, c', 'd "q"']);
    expect(generic.parseCsvValues('x;y\n1;2\n3;4', { row: 0 })).toEqual({ x: 1, y: 2 });
  });
});

describe('registry', () => {
  it('lists every working connector; stubs stay registered and say why they cannot run yet', () => {
    const types = registry.describeConnectors().map((c: any) => c.type);
    for (const type of ['astro:sun-moon', 'weather:open-meteo', 'seismic:usgs', 'space:noaa-swpc', 'http:json', 'ws:stream', 'sse:stream', 'file:watch', 'mqtt:client', 'ocean:noaa-buoy', 'air:open-meteo', 'space:iss', 'air:flights']) {
      expect(types).toContain(type);
    }
    const crowd = registry.getConnector('crowd:text');
    expect(crowd.stub).toBe(true);
    expect(crowd.fields.length).toBeGreaterThan(0);
    expect(() => crowd.create({})).toThrow(/not available yet/);
  });
});
