import { beforeAll, describe, expect, it, vi } from 'vitest';
import { get, writable } from 'svelte/store';

// A Link Audio session with one channel, and listening that only records the ask.
vi.mock('../sync/linkAudio', async (original) => ({
  ...(await original<typeof import('../sync/linkAudio')>()),
  linkAudio: writable({ enabled: true, channels: [{ id: 'ch-1', name: 'Main', peer: 'Live' }], listening: null, level: 0, underruns: 0, error: null }),
}));
const station = vi.hoisted(() => ({ clearLoopTrack: vi.fn(), pressLoopTrack: vi.fn(), stopLoopTrack: vi.fn(), startAllLoopTracks: vi.fn(), stopAllLoopTracks: vi.fn() }));
vi.mock('./loopStation', () => station);
vi.mock('./musicRuntime', async (original) => ({
  ...(await original<typeof import('./musicRuntime')>()),
  startLiveInput: vi.fn(async () => {}),
}));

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

let A: typeof import('./audioLabActions');
let musicStudio: typeof import('./musicStudioStore').musicStudio;
beforeAll(async () => {
  installDomShim();
  A = await import('./audioLabActions');
  musicStudio = (await import('./musicStudioStore')).musicStudio;
});

describe('Audio Lab actions for agents', () => {
  it('kits: the set kit, a live kit’s room, refusal for unknown kits and non-live kits', () => {
    expect(A.setDrumKit('kit.veranda', { room: 0.5 })).toEqual({ ok: true, value: { room: 0.5, crush: 0.41, echo: 1 } });
    expect(get(musicStudio).drumKit).toBe('kit.veranda');
    expect(A.setDrumKit('kit.nope').ok).toBe(false);
    expect(A.setDrumKit('kit.boom', { room: 1 })).toMatchObject({ ok: false });
    expect(A.getAudioLabState().kitLive['kit.veranda'].room).toBe(0.5);
  });

  it('routes a Link Audio channel to a band input with its monitor off (no doubling, no howl)', async () => {
    musicStudio.setLiveInput(0, { monitor: true });
    expect(await A.routeLinkAudioChannel('ch-1', { bandInput: 0 })).toEqual({ ok: true, value: undefined });
    expect(get(musicStudio).inputDevices[0]).toBe('link-audio:ch-1');
    expect(get(musicStudio).liveInputs[0].monitor).toBe(false);
  });

  it('never clears a loop on an action it does not know', async () => {
    expect(await A.loopStation('erase' as never, 0)).toMatchObject({ ok: false });
    expect(await A.loopStation('press', 9)).toMatchObject({ ok: false });
    expect(station.clearLoopTrack).not.toHaveBeenCalled();
    expect(await A.loopStation('clear', 2)).toEqual({ ok: true, value: undefined });
    expect(station.clearLoopTrack).toHaveBeenCalledWith(2);
  });

  it('checks before it changes: a refused kit leaves the set’s kit; a cable keeps its own id and ends', () => {
    A.setDrumKit('kit.veranda');
    expect(A.setDrumKit('kit.boom', { room: 1 })).toMatchObject({ ok: false });
    expect(get(musicStudio).drumKit).toBe('kit.veranda');
    expect(A.setSessionClip('toString' as never, 0, null)).toMatchObject({ ok: false });
    const made = A.connectCable('cv:inst.drums.level', 'cv:inst.bass.level', { id: 'stolen', from: 'x', to: 'y' } as never);
    if (made.ok) {
      const cable = Object.values(get(musicStudio).cables).flat().find((c) => c.id === made.value)!;
      expect(cable).toMatchObject({ from: 'cv:inst.drums.level', to: 'cv:inst.bass.level' });
    }
  });

  it('refuses what cannot work, with why', () => {
    expect(A.setSongSections('no-song', [{ name: 'A', row: 0, bars: 4 }])).toMatchObject({ ok: false });
    expect(A.setSessionClip('nope' as never, 0, null)).toMatchObject({ ok: false });
    expect(A.setSessionClip('beats', 0, { kind: 'beat' })).toMatchObject({ ok: false });
    expect(A.connectCable('bad id with spaces', 'x')).toMatchObject({ ok: false });
    expect(A.controlLive({ do: 'play' })).toMatchObject({ ok: false, error: expect.stringMatching(/not connected/) });
    expect(A.setLiveMode('sideways' as never)).toMatchObject({ ok: false });
    expect(A.setLiveMode('hybrid')).toEqual({ ok: true, value: undefined });
    expect(A.getAudioLabState().liveMode).toBe('hybrid');
  });
});
