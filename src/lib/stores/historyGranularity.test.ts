/**
 * Undo granularity: one undo takes back one thing.
 *
 * Users reported that Cmd/Ctrl+Z "undoes a lot of things". The causes pinned
 * here: a slider edit still waiting for its debounce was folded into
 * whatever came next, mutators that never recorded were swallowed into the
 * following step, live control (MIDI, show fades) wrote undo steps or was
 * reverted by them, and adding a layer took two undos. (Opening a project
 * resetting the history is in historyReset.test.ts.)
 *
 * The harness wires history exactly as App.svelte does.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

let layers: typeof import('./layers');
let types: typeof import('../types');
let historyModule: typeof import('./history');
let hooks: typeof import('./historyHooks');
let keyframes: typeof import('./keyframeTimeline');
let settingsModule: typeof import('./settings');
let stageEffects: typeof import('./stageEffects');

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
  stageEffects = await import('./stageEffects');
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
  await openProject('start', [
    types.createLayer('a', 'A', 'color'),
    types.createLayer('b', 'B', 'color'),
  ]);
  resetHistory();
});

afterEach(() => {
  vi.useRealTimers();
  hooks.cancelPendingHistorySnapshot();
  hooks.setHistoryCallback(() => {});
  hooks.setProjectReplacedCallback(null);
});

describe('a debounced edit is its own step', () => {
  it('keeps an opacity change and an added layer apart', () => {
    vi.useFakeTimers();
    layers.project.updateLayer('a', { opacity: 0.4 });
    vi.advanceTimersByTime(200);
    layers.project.addColorLayer('New');
    vi.advanceTimersByTime(700);
    expect(steps()).toBe(2);

    undo();
    expect(get(layers.project).layers.map((l) => l.name)).not.toContain('New');
    expect(layerById('a')!.opacity).toBe(0.4);
    undo();
    expect(layerById('a')!.opacity).toBe(1);
  });

  it('coalesces a slider drag into one step, even with a pause in it', () => {
    vi.useFakeTimers();
    for (const value of [0.9, 0.8, 0.7, 0.6]) {
      layers.project.updateLayer('a', { opacity: value });
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(400); // holds still, still under the debounce
    layers.project.updateLayer('a', { opacity: 0.5 });
    vi.advanceTimersByTime(700);
    expect(steps()).toBe(1);
    undo();
    expect(layerById('a')!.opacity).toBe(1);
  });

  it('keeps a blend-mode change and the opacity drag after it apart', () => {
    vi.useFakeTimers();
    layers.project.updateLayer('a', { blendMode: 'screen' });
    vi.advanceTimersByTime(300);
    layers.project.updateLayer('a', { opacity: 0.5 });
    vi.advanceTimersByTime(100);
    layers.project.updateLayer('a', { opacity: 0.25 });
    vi.advanceTimersByTime(700);
    expect(steps()).toBe(2);
    undo();
    expect(layerById('a')!.opacity).toBe(1);
    expect(layerById('a')!.blendMode).toBe('screen');
  });

  it('treats edits within one gesture as one step whatever they touch', () => {
    vi.useFakeTimers();
    layers.project.updateLayer('a', { opacity: 0.5 });
    layers.project.updateLayer('a', { blendMode: 'add' });
    keyframes.keyframeTimeline.addKeyframe('a', 'opacity', 0, 0.5);
    vi.advanceTimersByTime(700);
    expect(steps()).toBe(1);
  });

  it('commits the waiting edit before undo and redo', () => {
    vi.useFakeTimers();
    layers.project.updateLayer('a', { opacity: 0.6 });
    undo();
    expect(layerById('a')!.opacity).toBe(1);
    redo();
    expect(layerById('a')!.opacity).toBe(0.6);
  });

  it('makes an add-layer one undo, default shader included', async () => {
    // The browser renderer gives a new media layer a default shader a
    // moment after it is added.
    const previous = get(settingsModule.settings).experimental;
    settingsModule.settings.update((s) => ({ ...s, experimental: { ...s.experimental, outputNativeCore: false } }));
    try {
      const id = layers.project.addLayer('Media', 'media')!;
      await vi.waitFor(() => expect(layerById(id)?.source).toBeTruthy());
      expect(steps()).toBe(1);
      undo();
      expect(layerById(id)).toBeUndefined();
      redo();
      expect(layerById(id)?.source?.type).toBe('shader');
    } finally {
      settingsModule.settings.update((s) => ({ ...s, experimental: previous }));
    }
  });
});

describe('live control is not an edit', () => {
  it('writes no step and does not end a debounce in progress', () => {
    vi.useFakeTimers();
    layers.project.updateLayer('a', { opacity: 0.5 });
    for (const value of [0.1, 0.2, 0.3]) {
      vi.advanceTimersByTime(100);
      layers.project.updateLayer('b', { opacity: value }, { history: false });
    }
    vi.advanceTimersByTime(700);
    expect(steps()).toBe(1);
  });

  it('is not reverted by undoing an edit to another layer', () => {
    layers.project.setLayerBlendMode('a', 'multiply');
    layers.project.updateLayer('b', { opacity: 0.2 }, { history: false });
    undo();
    expect(layerById('a')!.blendMode).toBe('normal');
    expect(layerById('b')!.opacity).toBe(0.2);
  });

  it('does not record a MIDI-style shader value write', () => {
    layers.project.setLayerSource('a', { id: 's', type: 'shader', src: 'builtin:grid', name: 'Grid', shaderValues: { x: 0 } } as any);
    const before = steps();
    layers.project.setLayerSource('a', { ...layerById('a')!.source!, shaderValues: { x: 0.7 } }, { history: false });
    expect(steps()).toBe(before);
  });

  it('keeps play/pause out of the steps', () => {
    layers.project.setLayerSource('a', { id: 'v', type: 'video', src: '/v.mp4', name: 'Clip', isPlaying: true } as any);
    const before = steps();
    layers.project.updateLayer('a', { source: { ...layerById('a')!.source!, isPlaying: false } });
    hooks.flushPendingHistorySnapshot();
    expect(steps()).toBe(before);
  });
});

describe('a live change made before an edit', () => {
  const live = (fn: () => void) => hooks.runAsLiveControl(fn);

  it('is not undone with a one-shot edit to another layer', () => {
    live(() => layers.project.updateLayer('b', { opacity: 0.3 }, { history: false }));
    layers.project.setLayerBlendMode('a', 'multiply');
    expect(steps()).toBe(1);
    undo();
    expect(layerById('a')!.blendMode).toBe('normal');
    expect(layerById('b')!.opacity).toBe(0.3);
    redo();
    expect(layerById('a')!.blendMode).toBe('multiply');
    expect(layerById('b')!.opacity).toBe(0.3);
  });

  it('is not undone with a slider edit to another layer', () => {
    vi.useFakeTimers();
    live(() => layers.project.updateLayer('b', { opacity: 0.3 }, { history: false }));
    vi.advanceTimersByTime(16);
    layers.project.updateLayer('a', { opacity: 0.6 });
    vi.advanceTimersByTime(700);
    expect(steps()).toBe(1);
    undo();
    expect(layerById('a')!.opacity).toBe(1);
    expect(layerById('b')!.opacity).toBe(0.3);
  });

  it('made while a slider edit waits is not undone with the next edit', () => {
    vi.useFakeTimers();
    layers.project.updateLayer('a', { opacity: 0.6 });
    vi.advanceTimersByTime(100);
    live(() => layers.project.updateLayer('b', { opacity: 0.3 }, { history: false }));
    vi.advanceTimersByTime(700);
    layers.project.setLayerBlendMode('a', 'multiply');
    expect(steps()).toBe(2);
    undo();
    expect(layerById('a')!.blendMode).toBe('normal');
    expect(layerById('a')!.opacity).toBe(0.6);
    expect(layerById('b')!.opacity).toBe(0.3);
    undo();
    expect(layerById('a')!.opacity).toBe(1);
    expect(layerById('b')!.opacity).toBe(0.3);
  });

  it('after an automated preset recall is not undone with the next edit', async () => {
    vi.useFakeTimers();
    live(() => layers.project.updateLayer('b', { opacity: 0.25 }, { history: false }));
    layers.noteAutomatedRecall([]);
    vi.advanceTimersByTime(1);
    layers.project.setLayerBlendMode('a', 'screen');
    undo();
    expect(layerById('a')!.blendMode).toBe('normal');
    expect(layerById('b')!.opacity).toBe(0.25);
  });

  it('does not change the step the project is at, so saved stays saved', () => {
    const id = historyModule.history.currentStepId();
    live(() => layers.project.updateLayer('b', { opacity: 0.3 }, { history: false }));
    layers.project.setLayerBlendMode('a', 'multiply');
    undo();
    expect(historyModule.history.currentStepId()).toBe(id);
  });

  it('is kept by undoing past the step it was folded into', () => {
    layers.project.setLayerBlendMode('a', 'multiply');
    live(() => layers.project.updateLayer('b', { opacity: 0.3 }, { history: false }));
    layers.project.setLayerBlendMode('a', 'screen');
    undo();
    expect(layerById('a')!.blendMode).toBe('multiply');
    undo();
    expect(layerById('a')!.blendMode).toBe('normal');
    expect(layerById('b')!.opacity).toBe(0.3);
    redo();
    redo();
    expect(layerById('a')!.blendMode).toBe('screen');
    expect(layerById('b')!.opacity).toBe(0.3);
  });

  it('is kept when a redo follows it', () => {
    layers.project.setLayerBlendMode('a', 'multiply');
    undo();
    live(() => layers.project.updateLayer('b', { opacity: 0.3 }, { history: false }));
    redo();
    expect(layerById('a')!.blendMode).toBe('multiply');
    expect(layerById('b')!.opacity).toBe(0.3);
  });

  it('is not folded into a step an undo went back to', () => {
    layers.project.setLayerBlendMode('a', 'multiply');
    live(() => layers.project.updateLayer('b', { opacity: 0.3 }, { history: false }));
    undo();
    layers.project.setLayerBlendMode('a', 'screen');
    undo();
    expect(layerById('a')!.blendMode).toBe('normal');
    expect(layerById('b')!.opacity).toBe(0.3);
  });
});

describe('the view is not part of a step', () => {
  it('keeps the live selection through undo, and moves it off a layer the undo removed', () => {
    const added = layers.project.addColorLayer('Added');
    const addedId = get(layers.project).layers.find((l) => l.name === 'Added')!.id;
    expect(added).toBeUndefined();
    layers.project.selectLayer('a');
    layers.project.setLayerBlendMode('b', 'screen');
    undo();
    expect(get(layers.project).selectedLayerId).toBe('a');
    layers.project.selectLayer(addedId);
    undo();
    expect(layerById(addedId)).toBeUndefined();
    expect(get(layers.project).selectedLayerId).not.toBe(addedId);
  });

  it('does not make a step of selecting a layer or folding a group', () => {
    layers.project.selectLayer('b');
    hooks.recordDiscreteAction();
    layers.project.update((p) => ({ ...p, layers: p.layers.map((l) => (l.id === 'a' ? { ...l, groupCollapsed: true } : l)) }));
    hooks.recordDiscreteAction();
    expect(steps()).toBe(0);
  });
});

describe('every user-facing mutator records a step', () => {
  function fxProject() {
    layers.project.setEffectChain(null, [{ id: 'cfx', type: 'blur' as any, enabled: true, params: { amount: 0.25 } as any, opacity: 1 }]);
    layers.project.setEffectChain('a', [{ id: 'lfx', type: 'blur' as any, enabled: true, params: { amount: 0.25 } as any, opacity: 1 }]);
    layers.project.addMappingStageEffect({ ...stageEffects.createDefaultStageEffect('radial-pulse'), id: 'sfx' });
    resetHistory();
  }

  const cases: Array<[string, () => void]> = [
    ['resetEffectParams', () => layers.project.resetEffectParams('a', 'lfx')],
    ['toggleMappingCompositionEffect', () => layers.project.toggleMappingCompositionEffect('cfx')],
    ['updateMappingCompositionEffect', () => layers.project.updateMappingCompositionEffect('cfx', { opacity: 0.5 })],
    ['resetMappingCompositionEffectParams', () => {
      layers.project.updateMappingCompositionEffectParams('cfx', { amount: 0.9 } as any);
      layers.project.resetMappingCompositionEffectParams('cfx');
    }],
    ['setMappingStageEffectActive', () => layers.project.setMappingStageEffectActive(
      get(layers.project).mappingComposition?.activeStageEffectId === 'sfx' ? null : 'sfx')],
    ['toggleMappingStageEffectInTimeline', () => layers.project.toggleMappingStageEffectInTimeline('sfx')],
    ['updateMappingStageEffect', () => layers.project.updateMappingStageEffect('sfx', { opacity: 0.4 } as any)],
    ['updateMappingStageEffectParam', () => layers.project.updateMappingStageEffectParam('sfx', 'speed', 3)],
    ['saveStagePreset', () => layers.project.saveStagePreset('Look A')],
    ['setProjectDimensions', () => layers.project.setProjectDimensions(1280, 720)],
    ['addWLEDController', () => layers.project.addWLEDController({ id: 'w', name: 'W', ipAddr: '10.0.0.2', port: 21324, ledCount: 30, enabled: true } as any)],
    ['addWLEDGroup', () => layers.project.addWLEDGroup({ id: 'g', name: 'G', members: [] } as any)],
    ['saveSVKeyboardPreset', () => layers.project.saveSVKeyboardPreset({ id: 'k', name: 'K' } as any)],
    ['setShaderValueAuto', () => {
      layers.project.update((p) => ({ ...p, layers: p.layers.map((l) => (l.id === 'a' ? { ...l, source: { id: 's', type: 'shader', src: 'x', name: 'x', shaderValues: { x: 0 } } as any } : l)) }));
      layers.project.setShaderValueAuto('a', 'x', { enabled: true } as any);
    }],
    ['setEffectParamAuto', () => layers.project.setEffectParamAuto('a', 'lfx', 'amount', { enabled: true } as any)],
  ];

  it.each(cases)('%s', (_name, run) => {
    fxProject();
    run();
    hooks.flushPendingHistorySnapshot();
    expect(steps()).toBeGreaterThanOrEqual(1);
  });

  it('does not record the Screen FX that beat automation or a hold button picks', () => {
    fxProject();
    layers.project.setMappingStageEffectActive(
      get(layers.project).mappingComposition?.activeStageEffectId === 'sfx' ? null : 'sfx', { history: false });
    hooks.flushPendingHistorySnapshot();
    expect(steps()).toBe(0);
  });

  it('records a stage preset load as one step', () => {
    fxProject();
    const presetId = layers.project.saveStagePreset('Look A');
    layers.project.updateLayer('a', { opacity: 0.1 });
    hooks.flushPendingHistorySnapshot();
    const before = steps();
    layers.project.loadStagePreset(presetId);
    expect(steps()).toBe(before + 1);
    layers.project.loadStagePreset(presetId, { history: false });
    expect(steps()).toBe(before + 1);
  });
});

describe('mergeProjectStep', () => {
  const layer = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, opacity: 1, ...extra });
  const proj = (layerList: any[], extra: Record<string, unknown> = {}) => ({ name: 'p', width: 1920, layers: layerList, ...extra }) as any;

  it('restores only what the step changed', () => {
    const from = proj([layer('a', { opacity: 0.5 }), layer('b')]);
    const to = proj([layer('a'), layer('b')]);
    const liveB = layer('b', { opacity: 0.3 });
    const live = proj([layer('a', { opacity: 0.5 }), liveB], { selectedLayerId: 'b' });
    const merged = historyModule.mergeProjectStep(live, to, from);
    expect(merged.layers[0].opacity).toBe(1);
    expect(merged.layers[1]).toBe(liveB);
    expect(merged.selectedLayerId).toBe('b');
  });

  it('takes project fields the step changed and keeps the rest live', () => {
    const merged = historyModule.mergeProjectStep(
      proj([], { name: 'live', width: 800 }),
      proj([], { name: 'p', width: 1280 }),
      proj([], { name: 'p', width: 1920 }),
    );
    expect(merged.width).toBe(1280);
    expect(merged.name).toBe('live');
  });

  it('re-attaches runtime refs and keeps group folding on a restored layer', () => {
    const texture = { isTexture: true };
    const live = proj([{ ...layer('a', { opacity: 0.2, groupCollapsed: true }), source: { id: 's', isPlaying: true, texture } }]);
    const merged = historyModule.mergeProjectStep(live, proj([{ ...layer('a'), source: { id: 's' } }]), proj([{ ...layer('a', { opacity: 0.2 }), source: { id: 's' } }]));
    expect(merged.layers[0].opacity).toBe(1);
    expect((merged.layers[0] as any).groupCollapsed).toBe(true);
    expect((merged.layers[0].source as any).texture).toBe(texture);
    expect((merged.layers[0].source as any).isPlaying).toBe(true);
  });
});

describe('LED FX latching', () => {
  it('is one at a time: latching one lets go of the latched one, and only that one', async () => {
    const { createWLEDEffect } = await import('../wled/effects');
    const ids = ['ledfx-a', 'ledfx-b', 'ledfx-c'];
    for (const id of ids) layers.project.addWLEDEffect({ ...createWLEDEffect('solid-color'), id });
    const activeIds = () => (get(layers.project).wledEffects ?? []).filter(e => ids.includes(e.id) && e.active).map(e => e.id);
    layers.project.updateWLEDEffect('ledfx-a', { active: true });
    expect(activeIds()).toEqual(['ledfx-a']);
    layers.project.updateWLEDEffect('ledfx-b', { active: true });
    expect(activeIds()).toEqual(['ledfx-b']);
    // Other edits leave the latched one alone.
    layers.project.updateWLEDEffect('ledfx-c', { amount: 0.5 });
    expect(activeIds()).toEqual(['ledfx-b']);
    layers.project.updateWLEDEffect('ledfx-b', { active: false });
    expect(activeIds()).toEqual([]);
    for (const id of ids) layers.project.removeWLEDEffect(id);
  });
});

describe('lines traced from layers', () => {
  const linesLayer = () => get(layers.project).layers.find((l) => l.type === 'lines');
  const moveA = (dx: number) => {
    const c = layerById('a')!.corners;
    const shift = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y });
    layers.project.updateLayer('a', {
      corners: { topLeft: shift(c.topLeft), topRight: shift(c.topRight), bottomLeft: shift(c.bottomLeft), bottomRight: shift(c.bottomRight) },
    });
  };
  const firstX = () => (linesLayer()!.linesContent!.elements[0].shape.points[0].x);

  it('adds the Lines layer as one step that undo takes away and redo brings back linked', async () => {
    expect(layers.project.addLinesFromLayers(['a'], 'edges')).toBe(4);
    await Promise.resolve();
    expect(steps()).toBe(1);
    undo();
    expect(linesLayer()).toBeUndefined();
    redo();
    expect(linesLayer()!.linesContent!.elements.every((e) => e.link?.layerId === 'a')).toBe(true);
  });

  it('keeps following its layer through a move, undo and redo without steps of its own', async () => {
    const { startLinkedLinesSync } = await import('../lines/linkedLines');
    const stop = startLinkedLinesSync(layers.project);
    try {
      vi.useFakeTimers();
      layers.project.addLinesFromLayers(['a'], 'edges');
      const x0 = firstX();
      moveA(0.1);
      vi.advanceTimersByTime(700);
      expect(firstX()).toBeCloseTo(x0 + 0.1, 6);
      expect(steps()).toBe(2);

      undo();
      expect(firstX()).toBeCloseTo(x0, 6);
      redo();
      expect(firstX()).toBeCloseTo(x0 + 0.1, 6);
      vi.advanceTimersByTime(700);
      expect(steps()).toBe(2);
    } finally {
      stop();
    }
  });

  it('come back on their layer from a stage preset, and keep their shape when it is deleted', async () => {
    const { startLinkedLinesSync } = await import('../lines/linkedLines');
    const stop = startLinkedLinesSync(layers.project);
    try {
      layers.project.addLinesFromLayers(['a'], 'outline');
      const x0 = firstX();
      const preset = layers.project.saveStagePreset('Traced');
      moveA(0.2);
      expect(firstX()).toBeCloseTo(x0 + 0.2, 6);
      layers.project.loadStagePreset(preset);
      expect(firstX()).toBeCloseTo(x0, 6);
      expect(linesLayer()!.linesContent!.elements[0].link).toEqual({ layerId: 'a', edge: 'outline' });

      layers.project.removeLayer('a');
      expect(firstX()).toBeCloseTo(x0, 6);
      undo();
      moveA(0.05);
      expect(firstX()).toBeCloseTo(x0 + 0.05, 6);
    } finally {
      stop();
    }
  });

  it('survive a save and reopen still linked to the same layer', async () => {
    layers.project.addLinesFromLayers(['a', 'b'], 'edges');
    const saved = JSON.parse(JSON.stringify(layers.project.exportProject()));
    expect(layers.project.importProject(saved)).toBe(true);
    const els = linesLayer()!.linesContent!.elements;
    expect(els).toHaveLength(8);
    expect(new Set(els.map((e) => e.link?.layerId))).toEqual(new Set(['a', 'b']));
    expect(els.filter((e) => e.link?.layerId === 'a').map((e) => e.link?.edge)).toEqual([0, 1, 2, 3]);
  });
});

describe('media picked for several layers', () => {
  it('is one undo step, and each layer keeps its own source through a save', async () => {
    const { applyToMediaTargets } = await import('../media/mediaTargeting');
    const media = [types.createLayer('m1', 'M1', 'media'), types.createLayer('m2', 'M2', 'media')];
    await openProject('media', media);
    resetHistory();
    const shader = (id: string) => ({
      id: `pick-${id}`, type: 'shader' as const, src: 'builtin:plasma', name: 'Plasma',
      shaderCode: 'void main(){}', shaderInputs: [], shaderValues: { speed: 1 }, shaderImageInputs: {},
    });
    await applyToMediaTargets(['m1', 'm2'], (id) => {
      layers.project.setLayerSource(id, shader(id) as any);
      layers.project.setRenderQuality(id, 0.5);
    });
    expect(steps()).toBe(1);
    undo();
    expect(layerById('m1')!.source?.id).not.toBe('pick-m1');
    expect(layerById('m2')!.source?.id).not.toBe('pick-m2');
    redo();
    expect(layerById('m1')!.source?.id).toBe('pick-m1');
    expect(layerById('m2')!.renderQuality).toBe(0.5);

    const saved = JSON.parse(JSON.stringify(layers.project.exportProject()));
    expect(layers.project.importProject(saved)).toBe(true);
    layers.project.updateLayer('m1', { source: { ...layerById('m1')!.source!, shaderValues: { speed: 3 } } });
    expect(layerById('m2')!.source?.shaderValues).toEqual({ speed: 1 });
    expect(layerById('m2')!.source?.id).toBe('pick-m2');
  });
});

describe('a mesh point group drag', () => {
  it('is one undo step for the whole group', async () => {
    const mesh = types.createLayer('mesh', 'Mesh', 'color') as any;
    mesh.meshGrid = {
      rows: 2, cols: 2, points: [[{ x: 0, y: 0 }, { x: 1, y: 0 }], [{ x: 0, y: 1 }, { x: 1, y: 1 }]],
    };
    await openProject('mesh', [mesh]);
    resetHistory();
    const { meshPointsMovedBy } = await import('../utils/mappingNudge');
    const from = layerById('mesh')!.meshGrid!.points;
    const cells = [{ row: 0, col: 0 }, { row: 1, col: 1 }];
    // As MeshWarpHandles drags: setMeshPoints on every move, one step on release.
    for (const dx of [0.01, 0.02, 0.03]) {
      layers.project.setMeshPoints('mesh', meshPointsMovedBy(from, layerById('mesh')!.corners, cells, { x: dx, y: 0 })!);
    }
    hooks.recordDiscreteAction();
    expect(steps()).toBe(1);
    undo();
    expect(layerById('mesh')!.meshGrid!.points).toEqual(from);
    redo();
    expect(layerById('mesh')!.meshGrid!.points[1][1].x).not.toBe(1);
  });
});

describe('a Lines layer at the SVG import cap', () => {
  it('records, undoes and saves 128 outlines of 8,192 points without stalling', async () => {
    const lineTypes = await import('../lines/types');
    const big = types.createLayer('big', 'Big', 'lines') as any;
    big.linesContent.elements = Array.from({ length: 128 }, (_, i) => {
      const pts = Array.from({ length: 64 }, (_, k) => ({ x: (i + k / 64) / 128, y: 0.5 + 0.4 * Math.sin(k / 10 + i) }));
      return lineTypes.createLineElement(lineTypes.createDefaultFreehandLine(pts));
    });
    await openProject('big', [big]);
    resetHistory();
    const started = performance.now();
    for (let n = 0; n < 10; n++) {
      const content = layerById('big')!.linesContent!;
      layers.project.updateLayer('big', {
        linesContent: { ...content, elements: content.elements.map((e, i) => (i === n ? { ...e, name: `edit ${n}` } : e)) },
      }, { history: false });
      hooks.recordDiscreteAction();
    }
    for (let n = 0; n < 10; n++) undo();
    for (let n = 0; n < 10; n++) redo();
    const elapsed = performance.now() - started;
    expect(steps()).toBe(10);
    expect(layerById('big')!.linesContent!.elements[9].name).toBe('edit 9');
    expect(elapsed).toBeLessThan(3000);

    const saved = JSON.parse(JSON.stringify(layers.project.exportProject()));
    expect(layers.project.importProject(saved)).toBe(true);
    const els = layerById('big')!.linesContent!.elements;
    expect(els).toHaveLength(128);
    expect(els.reduce((n, e) => n + e.shape.points.length, 0)).toBe(8192);
  });
});
