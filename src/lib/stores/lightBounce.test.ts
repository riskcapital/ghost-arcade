// Light Bounce is saved per layer: it survives save and load, a guarded
// import drops junk, and each pick or slider drag is one undo step.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

let layers: typeof import('./layers');
let types: typeof import('../types');
let historyModule: typeof import('./history');
let hooks: typeof import('./historyHooks');
let keyframes: typeof import('./keyframeTimeline');
let settingsModule: typeof import('./settings');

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

beforeAll(async () => {
  installDomShim();
  layers = await import('./layers');
  types = await import('../types');
  historyModule = await import('./history');
  hooks = await import('./historyHooks');
  keyframes = await import('./keyframeTimeline');
  settingsModule = await import('./settings');
});

// ── App.svelte's wiring ────────────────────────────────────────────────
type Captured = { project: any; keyframes: unknown; output: any };
const project = () => layers.project;
function capture(): Captured {
  return { project: get(layers.project), keyframes: keyframes.keyframeTimeline.exportAll(), output: settingsModule.settings.captureOutputHistory() };
}
function commit(c: unknown) {
  const state = c as Captured;
  historyModule.history.record(state.project, state.keyframes, state.output);
}
function resetHistory() {
  hooks.cancelPendingHistorySnapshot();
  const state = capture();
  historyModule.history.init(state.project, state.keyframes, state.output);
}
function wireHistory() {
  hooks.setHistoryCallback(() => commit(capture()), {
    capture,
    commit,
    amend: () => {
      const state = capture();
      historyModule.history.amend(state.project, state.keyframes, state.output);
    },
    amendTo: (c: unknown) => {
      const state = c as Captured;
      historyModule.history.amend(state.project, state.keyframes, state.output, { live: true });
    },
  });
  hooks.setProjectReplacedCallback(() => queueMicrotask(resetHistory));
}
function apply(step: import('./history').HistorySnapshot | null) {
  if (!step) return false;
  layers.project.set(step.project);
  hooks.beginHistoryRestore();
  try {
    keyframes.keyframeTimeline.importAll(Array.isArray(step.keyframes) ? step.keyframes as any : []);
  } finally {
    hooks.endHistoryRestore();
  }
  return true;
}
function undo() {
  hooks.flushPendingHistorySnapshot();
  const moved = apply(historyModule.history.undo(get(layers.project)));
  if (moved) hooks.noteLiveChange();
  return moved;
}
function redo() {
  hooks.flushPendingHistorySnapshot();
  const moved = apply(historyModule.history.redo(get(layers.project)));
  if (moved) hooks.noteLiveChange();
  return moved;
}
const steps = () => get(historyModule.history).past.length;
const layerById = (id: string) => get(layers.project).layers.find((l) => l.id === id);

function projectPayload(name: string, layerList: any[] = []) {
  return { version: '2.1.10', project: { id: name, name, width: 1920, height: 1080, layers: layerList } };
}

async function openProject(name: string, layerList: any[] = []) {
  expect(layers.project.importProject(projectPayload(name, layerList))).toBe(true);
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(async () => {
  wireHistory();
  const facade = types.createLayer('facade', 'Facade', 'media');
  facade.source = { id: 's1', type: 'image', src: 'facade.png', name: 'facade.png' } as any;
  const height = types.createLayer('height', 'Height', 'media');
  height.source = { id: 's2', type: 'image', src: 'height.png', name: 'height.png' } as any;
  await openProject('bounce', [facade, height, types.createLayer('neon', 'Neon', 'lines')]);
  resetHistory();
});

afterEach(() => {
  vi.useRealTimers();
  hooks.cancelPendingHistorySnapshot();
});

describe('Light Bounce on a layer', () => {
  it('survives save and load', async () => {
    project().setLightBounce('facade', { enabled: true, emitters: ['neon'], relief: 'image', reliefLayerId: 'height' });
    project().setLightBounce('facade', { lightHeight: 64, intensity: 1.6, falloff: 300, depth: 30, softness: 0.4, quality: 'fine' });
    const saved = JSON.parse(JSON.stringify(project().exportProject()));
    await openProject('reopened', saved.project.layers);
    expect(layerById('facade')?.lightBounce).toEqual({
      enabled: true, emitters: ['neon'], surfaceLayerId: null, relief: 'image', reliefLayerId: 'height',
      lightHeight: 64, intensity: 1.6, falloff: 300, depth: 30, softness: 0.4, quality: 'fine',
    });
    expect(layerById('neon')?.lightBounce).toBeUndefined();
  });

  it('guards a saved config on load', async () => {
    const facade = types.createLayer('facade', 'Facade', 'media');
    (facade as any).lightBounce = { enabled: true, emitters: ['neon', 7, 'neon'], relief: 'lidar', intensity: 99, quality: 'ultra' };
    await openProject('junk', [facade]);
    expect(layerById('facade')?.lightBounce).toMatchObject({
      enabled: true, emitters: ['neon'], relief: 'luminance', intensity: 8, quality: 'balanced', lightHeight: 40,
    });
  });

  it('undoes and redoes a pick in one step', () => {
    const before = steps();
    project().setLightBounce('facade', { enabled: true });
    project().setLightBounce('facade', { emitters: ['neon'] });
    expect(steps()).toBe(before + 2);
    expect(undo()).toBe(true);
    expect(layerById('facade')?.lightBounce?.emitters).toEqual([]);
    expect(layerById('facade')?.lightBounce?.enabled).toBe(true);
    expect(undo()).toBe(true);
    expect(layerById('facade')?.lightBounce ?? null).toBeNull();
    expect(redo()).toBe(true);
    expect(redo()).toBe(true);
    expect(layerById('facade')?.lightBounce?.emitters).toEqual(['neon']);
  });

  it('folds a slider drag into one undo step', () => {
    vi.useFakeTimers();
    project().setLightBounce('facade', { enabled: true });
    const before = steps();
    for (const value of [1.2, 1.4, 1.8, 2.2]) project().setLightBounce('facade', { intensity: value }, true);
    hooks.flushPendingHistorySnapshot();
    expect(steps()).toBe(before + 1);
    expect(layerById('facade')?.lightBounce?.intensity).toBe(2.2);
    expect(undo()).toBe(true);
    expect(layerById('facade')?.lightBounce?.intensity).toBe(1.1);
  });
});
