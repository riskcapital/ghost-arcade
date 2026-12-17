import { beforeAll, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

/**
 * Live's Loopers through the bridge (script protocol 8): the bridge asks for
 * them only while something wants them, mirrors their state, presses their
 * buttons, keeps pairs by name across the set changing, and tells listeners
 * when a Looper changes state. An older script is asked for nothing.
 */

type Listener = (messages: Record<string, unknown>[]) => void;
let deliver: Listener = () => {};
const sent: Record<string, unknown>[] = [];

// The stores this test loads expect a browser; the same shim the layer tests use.
function installDomShim(): void {
  const storage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => storage.clear(),
    key: () => null,
    length: 0,
  };
  const makeEl = (): any => ({
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
    dataset: {},
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    appendChild: (c: any) => c, removeChild: (c: any) => c,
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [],
    load() {}, play: () => Promise.resolve(), pause() {},
  });
  (globalThis as any).document = {
    documentElement: makeEl(),
    body: makeEl(),
    head: makeEl(),
    createElement: () => makeEl(),
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {}, removeEventListener() {},
    visibilityState: 'visible',
  };
  (globalThis as any).window = globalThis;
  (globalThis as any).dispatchEvent = () => true;
  (globalThis as any).CustomEvent ??= class extends Event {
    detail: unknown;
    constructor(name: string, options: any) { super(name); this.detail = options.detail; }
  };
  (globalThis as any).matchMedia = () => ({
    matches: false,
    addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {},
  });
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as any).cancelAnimationFrame = (id: number) => clearTimeout(id as never);
}

beforeAll(() => {
  installDomShim();
  (globalThis as any).window.ghostAbleton = {
    onMessage: (fn: Listener) => { deliver = fn; return () => {}; },
    onStatus: () => () => {},
    start: vi.fn(async () => ({ ok: true })),
    stop: vi.fn(async () => ({ ok: true })),
    send: vi.fn(async (m: Record<string, unknown>) => { sent.push(m); }),
    scriptStatus: vi.fn(async () => ({})),
  };
});

async function load() {
  const { abletonBridge } = await import('./abletonBridge');
  abletonBridge.initialize();
  return abletonBridge;
}

const hello = (v: number) => ({ t: 'hello', v, tempo: 120, num: 4, den: 4, playing: true, quantize: 4, beat: 0, xf: 0.5 });
const looper = (p: string, tn: string, state = 0) => ({
  p, n: 'Looper', tn, tc: 0, live12: true,
  params: [['Device On', 1, 0, 1, ['Off', 'On']], ['State', state, 0, 3, ['Stop', 'Record', 'Play', 'Overdub']]],
});

describe('Live Loopers through the bridge', () => {
  it('an older script is asked for nothing and a press says it needs an update', async () => {
    const bridge = await load();
    deliver([hello(7)]);
    sent.length = 0;
    bridge.watchLoopers(true);
    expect(sent.filter((m) => m.t === 'scan_loopers')).toEqual([]);
    expect(bridge.loopersNeedUpdate()).toBe(true);
    await expect(bridge.looperCommand('t0/d0', 'record')).resolves.toMatchObject({ ok: false, needsUpdate: true });
    bridge.watchLoopers(false);
    deliver([{ t: 'bye' }]);
  });

  it('follows the Loopers while wanted, pairs by name, presses, and reports state changes', async () => {
    const bridge = await load();
    sent.length = 0;
    deliver([hello(8)]);
    // Nothing wants them yet.
    expect(sent.filter((m) => m.t === 'scan_loopers')).toEqual([]);
    bridge.watchLoopers(true);
    expect(sent.filter((m) => m.t === 'scan_loopers')).toEqual([{ t: 'scan_loopers', on: true }]);
    deliver([{ t: 'loopers', o: 0, count: 2, items: [looper('t0/d0', 'Drums'), looper('t2/d1', 'Bass')] }]);
    expect(get(bridge).loopers.map((l) => l.path)).toEqual(['t0/d0', 't2/d1']);

    expect(bridge.pairLooper(1, 't2/d1', 'both')).toEqual({ track: 1, kind: 't', liveTrack: 'Bass', ordinal: 0, mode: 'both' });
    bridge.watchLoopers(false);
    // The pair still wants them: no "off".
    expect(sent.filter((m) => m.t === 'scan_loopers' && m.on === false)).toEqual([]);

    const changes: unknown[] = [];
    const off = bridge.onLooperState((c) => changes.push([c.path, c.previous, c.state, c.pairedTracks]));
    deliver([{ t: 'lp', p: 't2/d1', k: 1, v: 1 }]);
    deliver([{ t: 'lp', p: 't2/d1', k: 0, v: 0 }]);
    expect(changes).toEqual([['t2/d1', 'stop', 'record', [1]]]);

    // A press on the paired track: Live's Looper is recording, so it goes to play.
    const pressed = bridge.pressPairedLooper(1, 'press')!;
    expect(sent.at(-1)).toEqual({ t: 'looper_cmd', p: 't2/d1', cmd: 'play' });
    deliver([{ t: 'looper_done', p: 't2/d1', cmd: 'play', ok: true, via: 'device', error: null }]);
    await expect(pressed).resolves.toEqual({ ok: true, via: 'device', error: null });
    expect(bridge.pressPairedLooper(5, 'press')).toBeNull();

    // The set changed: Bass moved to track 4. The pair follows it by name.
    deliver([{ t: 'loopers', o: 0, count: 2, items: [looper('t0/d0', 'Drums'), looper('t4/d0', 'Bass', 2)] }]);
    expect(bridge.pairedLooper(1)?.looper?.path).toBe('t4/d0');

    // Saved with the project, and back.
    const saved = bridge.serialize() as Record<string, unknown>;
    expect(saved.looperPairs).toEqual([{ track: 1, kind: 't', liveTrack: 'Bass', ordinal: 0, mode: 'both' }]);
    bridge.unpairLooper(1);
    expect(sent.at(-1)).toEqual({ t: 'scan_loopers', on: false });
    expect(get(bridge).loopers).toEqual([]);
    bridge.hydrate(saved);
    expect(get(bridge).looperPairs).toHaveLength(1);
    expect(sent.at(-1)).toEqual({ t: 'scan_loopers', on: true });

    // A new connection asks again.
    deliver([{ t: 'bye' }]);
    sent.length = 0;
    deliver([hello(8)]);
    expect(sent.filter((m) => m.t === 'scan_loopers')).toEqual([{ t: 'scan_loopers', on: true }]);
    off();
    bridge.reset();
  });

  it('device lists carry the class name', async () => {
    const bridge = await load();
    deliver([hello(8), { t: 'devices', i: 0, devices: [{ n: 'My Looper', cls: 'Looper', p: [['Device On', 1]] }, { n: 'EQ', p: [] }] }]);
    expect(get(bridge).devices[0]).toEqual([
      { name: 'My Looper', params: [{ name: 'Device On', value: 1 }], className: 'Looper' },
      { name: 'EQ', params: [] },
    ]);
  });
});

describe('Setting up the Live set', () => {
  it('sends a plan as a setup command that the plan cannot rename or renumber', async () => {
    const bridge = await load();
    deliver([hello(8)]);
    sent.length = 0;
    void bridge.setupSet({ tracks: [{ name: 'Drums', midi: false }], t: 'delete_track', id: 999 } as never);
    expect(sent.at(-1)).toMatchObject({ t: 'setup', tracks: [{ name: 'Drums', midi: false }] });
    expect(sent.at(-1)!.id).not.toBe(999);
  });

  it('keeps only what the script reads, checked', async () => {
    const { normalizeSetupPlan } = await import('./abletonBridge');
    expect(normalizeSetupPlan({ t: 'stop', tracks: [{ name: ' Bass ', midi: true, color: 0xff0000, extra: 1 }], rename: [{ k: 'scene', i: 2, name: 'Drop' }] }))
      .toEqual({ tracks: [{ name: 'Bass', midi: true, color: 0xff0000 }], rename: [{ k: 'scene', i: 2, name: 'Drop' }] });
    for (const bad of [null, [], { tracks: 'x' }, { tracks: [{ name: 'A' }] }, { scenes: [{ name: '' }] }, { rename: [{ k: 'device', i: 0, name: 'x' }] }, { rename: [{ k: 'track', i: -1, name: 'x' }] }, { tracks: [{ name: 'A', midi: true, color: 'red' }] }, { scenes: Array.from({ length: 65 }, () => ({ name: 'S' })) }]) {
      expect(typeof normalizeSetupPlan(bad), JSON.stringify(bad)?.slice(0, 60)).toBe('string');
    }
  });
});

describe('Watching Live\u2019s Loopers', () => {
  it('keeps watching while anyone still wants them', async () => {
    const bridge = await load();
    deliver([hello(8)]);
    sent.length = 0;
    bridge.watchLoopers(true, 'hybrid-strip');
    bridge.watchLoopers(true, 'signals');
    bridge.watchLoopers(false, 'signals');
    expect(sent.filter((m) => m.t === 'scan_loopers' && m.on === false)).toEqual([]);
    bridge.watchLoopers(false, 'hybrid-strip');
    expect(sent.filter((m) => m.t === 'scan_loopers').at(-1)).toEqual({ t: 'scan_loopers', on: false });
  });
});
