/**
 * Signal bus routes through the real override path: the project's routes,
 * the bus at show time, and what the frame sync (NativeRendererSync
 * applyTimelineOverrides) and the WLED sender (lineLedOverrides +
 * applyLedControllerOverrides) then send. Nothing is written to the project
 * per frame. Routes are saved with the project and undo like any edit.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The Kinect answers its depth-track poll with a body reaching out.
let reach = 0.2;
vi.mock('$lib/bridge', async (original) => {
  const actual = await original<typeof import('$lib/bridge')>();
  return {
    ...actual,
    invoke: async (command: string, ...rest: unknown[]) => {
      if (command === 'native_renderer_depth_track') {
        return {
          present: true, body: { x: 0.5, y: 0.5, z: 0.5 }, top: { x: 0.5, y: 0.1 }, width: 0.4, motion: 0.1,
          hands: { left: { x: 0.3, y: 0.5, z: 0.5, reach: 0.1 }, right: { x: 0.7, y: 0.5, z: 0.5, reach }, spread: 0.5 },
        };
      }
      return (actual.invoke as (...a: unknown[]) => unknown)(command, ...rest);
    },
  };
});

let layers: typeof import('../stores/layers');
let types: typeof import('../types');
let live: typeof import('../audio/liveParams');
let runtime: typeof import('./signalBusRuntime');
let sources: typeof import('./signalBusSources');
let cv: typeof import('./signalBusCv');
let lines: typeof import('../timeline/lines/lineRuntime');
let ledParams: typeof import('../timeline/lines/stageLedParams');
let historyModule: typeof import('../stores/history');
let hooks: typeof import('../stores/historyHooks');
let keyframes: typeof import('../stores/keyframeTimeline');
let settingsModule: typeof import('../stores/settings');
let patchMod: typeof import('../videosynth/patch');
let sync: any;
let stopBus: () => void;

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
  const el = (): any => ({
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
    dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    appendChild: (c: any) => c, removeChild: (c: any) => c,
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [], getContext: () => null,
  });
  (globalThis as any).document = {
    documentElement: el(), body: el(), head: el(), createElement: () => el(),
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    addEventListener() {}, removeEventListener() {}, visibilityState: 'visible',
  };
  (globalThis as any).window = globalThis;
  (globalThis as any).dispatchEvent = () => true;
  (globalThis as any).CustomEvent ??= class extends Event {
    detail: unknown;
    constructor(name: string, options: any) { super(name); this.detail = options?.detail; }
  };
  (globalThis as any).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
}

beforeAll(async () => {
  installDomShim();
  // Frames run only when a test steps the bus itself.
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  layers = await import('../stores/layers');
  types = await import('../types');
  live = await import('../audio/liveParams');
  runtime = await import('./signalBusRuntime');
  sources = await import('./signalBusSources');
  cv = await import('./signalBusCv');
  lines = await import('../timeline/lines/lineRuntime');
  ledParams = await import('../timeline/lines/stageLedParams');
  historyModule = await import('../stores/history');
  hooks = await import('../stores/historyHooks');
  keyframes = await import('../stores/keyframeTimeline');
  settingsModule = await import('../stores/settings');
  patchMod = await import('../videosynth/patch');
  const { NativeRendererSync } = await import('../sync/nativeRendererSync');
  sync = new NativeRendererSync();
  stopBus = runtime.installSignalBus();
});

afterAll(() => stopBus?.());

// ── A stage ─────────────────────────────────────────────────────────────

const corners = () => ({ topLeft: { x: 0.25, y: 0.75 }, topRight: { x: 0.75, y: 0.75 }, bottomLeft: { x: 0.25, y: 0.25 }, bottomRight: { x: 0.75, y: 0.25 } });

function stage() {
  const title = types.createLayer('title', 'Title', 'text') as any;
  Object.assign(title, { visible: true, corners: corners(), textContent: types.createTextLayer ? (types.createTextLayer('Hello', 'Title') as any).textContent : { text: 'Hello', fontSize: 120 } });
  const piece = types.createLayer('piece', 'Piece', 'media') as any;
  Object.assign(piece, {
    visible: true, corners: corners(),
    source: { id: 'img', type: 'image', src: 'piece.png', name: 'piece.png' },
    edgeEffects: { enabled: true, effects: [{ ...types.createDefaultEdgeEffect(), id: 'outline', stroke: { type: 'snake', color: [0, 1, 0.5, 1], width: 3, length: 0.3, speed: 1, snakeCount: 1 } }] },
  });
  const synth = types.createLayer('synth', 'Analog Synth', 'media') as any;
  Object.assign(synth, {
    visible: true, corners: corners(),
    source: { id: 'synth-src', type: 'effect', name: 'Analog Synth', src: 'plugin://analog-synth', effectSource: { effectType: 'videosynth', ...patchMod.VIDEOSYNTH_DEFAULTS, vsFeedback: 0.4 } },
  });
  const shader = types.createLayer('shader', 'Shader', 'media') as any;
  Object.assign(shader, {
    visible: true, corners: corners(),
    source: {
      id: 'shader-src', type: 'shader', name: 'Shader', src: '',
      shaderCode: '/*{"INPUTS":[{"NAME":"glow","TYPE":"float","MIN":0,"MAX":2,"DEFAULT":0.5}]}*/ void main(){ gl_FragColor = vec4(1.0); }',
      shaderInputs: [{ NAME: 'glow', TYPE: 'float', MIN: 0, MAX: 2, DEFAULT: 0.5 }],
      shaderValues: { glow: 0.5 },
    },
  });
  return {
    version: '2.1.12',
    project: {
      id: 'bus', name: 'Bus', width: 1920, height: 1080,
      layers: [title, piece, synth, shader],
      wledControllers: [{ id: 'strip', name: 'Strip', ipAddr: '10.0.0.9', enabled: true, brightness: 0.8, gamma: 2.2, ledCount: 60 }],
    },
  };
}

const project = () => layers.project;
const layerById = (id: string) => get(layers.project).layers.find((l) => l.id === id)!;
/** What the frame sync sends for these layers this frame. */
const sent = (...ids: string[]) => sync.applyTimelineOverrides(ids.map(layerById)) as any[];
const span = (l: any) => l.corners.topRight.x - l.corners.topLeft.x;

async function open(payload = stage()) {
  expect(project().importProject(payload as any)).toBe(true);
  await Promise.resolve();
  await Promise.resolve();
}

let kick = 0;
beforeEach(async () => {
  live.resetLiveValuesForTest();
  kick = 0;
  // The Audio Lab's control outputs, as musicRuntime hands them to the bus.
  cv.setCvReader((jack) => (jack === 'cv:drum.kick' ? kick : 0));
  await open();
});
afterEach(() => {
  cv.setCvReader(null);
  vi.useRealTimers();
  hooks.cancelPendingHistorySnapshot();
});

describe('signal bus through the override path', () => {
  it('(a) an Audio Lab kick drives a text layer’s scale, a line’s speed and a WLED strip’s brightness', () => {
    const stored = structuredClone(get(layers.project));
    project().addSignalRoute({ id: 'kick-scale', source: 'cv:drum.kick', targetPath: 'transform:scale', layerId: 'title', mode: 'add', amount: 0.125, attackMs: 0, releaseMs: 150, curve: 'linear' });
    project().addSignalRoute({ id: 'kick-lines', source: 'cv:drum.kick', targetPath: 'edge:outline:stroke.speed', layerId: 'piece', mode: 'env', amount: 1, attackMs: 0, releaseMs: 150, curve: 'linear' });
    project().addSignalRoute({ id: 'kick-leds', source: 'cv:drum.kick', targetPath: 'led:strip:brightness', mode: 'trig', amount: 1, attackMs: 0, releaseMs: 200, curve: 'linear' });

    let publishes = 0;
    const stop = project().subscribe(() => { publishes += 1; });
    publishes = 0;

    // At rest: the text at its own size, the line at the bottom of its range, the strip dark.
    runtime.stepSignalBus(1 / 60, 0);
    let [title, piece] = sent('title', 'piece');
    expect(span(title)).toBeCloseTo(0.5, 5);
    expect(piece.edgeEffects.effects[0].stroke.speed).toBeCloseTo(0.1, 5);
    const controller = get(layers.project).wledControllers![0]!;
    expect(ledParams.applyLedControllerOverrides(controller, lines.lineLedOverrides()).brightness).toBe(0);

    // The kick hits.
    kick = 1;
    runtime.stepSignalBus(1 / 60, 0);
    [title, piece] = sent('title', 'piece');
    expect(span(title)).toBeCloseTo(0.5 * 1.5, 5);
    expect(piece.edgeEffects.effects[0].stroke.speed).toBeCloseTo(3, 5);
    expect(ledParams.applyLedControllerOverrides(controller, lines.lineLedOverrides()).brightness).toBe(1);

    // It dies away: each over its own release.
    kick = 0;
    for (let i = 0; i < 12; i++) runtime.stepSignalBus(1 / 60, 0);
    [title, piece] = sent('title', 'piece');
    expect(span(title)).toBeCloseTo(0.5 * (1 + 0.5 * Math.exp(-0.2 / 0.15)), 3);
    expect(piece.edgeEffects.effects[0].stroke.speed).toBeCloseTo(0.1 + 2.9 * Math.exp(-0.2 / 0.15), 2);
    expect(ledParams.applyLedControllerOverrides(controller, lines.lineLedOverrides()).brightness).toBeCloseTo(Math.exp(-1), 2);

    // Nothing written to the project per frame; the stored values are as they were.
    expect(publishes).toBe(0);
    stop();
    const now = get(layers.project);
    expect(now.layers).toEqual(stored.layers);
    expect(now.wledControllers).toEqual(stored.wledControllers);

    // A Timeline line on the same LED key wins over the bus.
    lines.publishLineFrame({ layers: new Map(), stage: null, leds: { 'led:strip:brightness': 0.33 } } as any);
    expect(ledParams.applyLedControllerOverrides(controller, lines.lineLedOverrides()).brightness).toBe(0.33);
    lines.clearLineFrame();
  });

  it('(b) a Kinect body signal (right hand reach) drives the Analog Synth’s feedback', async () => {
    reach = 0.2;
    project().addSignalRoute({ id: 'reach', source: 'sensor:kinect.hand.right.reach', targetPath: 'vsynth:vsFeedback', layerId: 'synth', mode: 'env', amount: 1, attackMs: 0, releaseMs: 0, curve: 'linear' });
    // The route keeps the Kinect polled; wait for a reading.
    await vi.waitFor(() => expect(Number.isNaN(sourcesValue())).toBe(false), { timeout: 2000 });
    runtime.stepSignalBus(1 / 60, 0);
    expect(sent('synth')[0].source.effectSource.vsFeedback).toBeCloseTo(0.2, 5);
    reach = 0.9;
    await vi.waitFor(() => expect(sourcesValue()).toBeCloseTo(0.9, 5), { timeout: 2000 });
    runtime.stepSignalBus(1 / 60, 0);
    expect(sent('synth')[0].source.effectSource.vsFeedback).toBeCloseTo(0.9, 5);
    expect((layerById('synth').source as any).effectSource.vsFeedback).toBe(0.4);
    project().removeSignalRoute('reach');
  });

  it('(c) the pencil stub drives a shader param', () => {
    project().addSignalRoute({ id: 'pen', source: 'pencil:pressure', targetPath: 'shader:glow', layerId: 'shader', mode: 'env', amount: 1, attackMs: 0, releaseMs: 0, curve: 'exp' });
    sources.setPencilSignal('pressure', 1);
    runtime.stepSignalBus(1 / 60, 0);
    expect(sent('shader')[0].source.shaderValues.glow).toBeCloseTo(2, 5);
    sources.setPencilSignal('pressure', 0.5);
    runtime.stepSignalBus(1 / 60, 0);
    const exp = (Math.exp(1.5) - 1) / (Math.exp(3) - 1);
    expect(sent('shader')[0].source.shaderValues.glow).toBeCloseTo(2 * exp, 4);
    // Pencil up: the last value holds.
    sources.setPencilSignal('pressure', NaN);
    runtime.stepSignalBus(1 / 60, 0);
    expect(sent('shader')[0].source.shaderValues.glow).toBeCloseTo(2 * exp, 4);
    // An off route hands the param back to its stored value.
    project().updateSignalRoute('pen', { enabled: false });
    runtime.stepSignalBus(1 / 60, 0);
    expect(sent('shader')[0].source.shaderValues.glow).toBe(0.5);
    expect(live.hasLiveValues()).toBe(false);
  });

  it('(d) a kick shatters a Forge splat: the bus drives its impulse into the core’s scene', async () => {
    const payload = stage() as any;
    const scan = types.createLayer('scan', 'Scan', 'splat') as any;
    Object.assign(scan, { visible: true, corners: corners() });
    scan.splatContent = { ...scan.splatContent, filePath: '/scans/bust.ply', forgeMode: true };
    payload.project.layers.push(scan);
    await open(payload);
    const { isBusTarget } = await import('./signalBusTargets');
    const { nativeGraphParamsForLayer } = await import('../sync/native/graphs');
    expect(isBusTarget({ scope: 'layer', layerId: 'scan', key: 'splat:forgeImpulse' }, get(layers.project))).toBe(true);
    expect(isBusTarget({ scope: 'layer', layerId: 'scan', key: 'splat:forgeRelight' }, get(layers.project))).toBe(true);
    project().addSignalRoute({ id: 'kick-shatter', source: 'cv:drum.kick', targetPath: 'splat:forgeImpulse', layerId: 'scan', mode: 'env', amount: 1, attackMs: 0, releaseMs: 120, curve: 'linear' });
    const splatOf = (layer: any) => (nativeGraphParamsForLayer(layer, 'forge') as any).forge.producers.at(-1);

    runtime.stepSignalBus(1 / 60, 0);
    expect(splatOf(sent('scan')[0]).impulse).toBeCloseTo(0, 5);
    kick = 1;
    runtime.stepSignalBus(1 / 60, 0);
    const [hit] = sent('scan');
    expect(hit.splatContent.forgeImpulse).toBeCloseTo(1, 5);
    expect(splatOf(hit)).toMatchObject({ kind: 'splat', path: '/scans/bust.ply', impulse: 1 });
    kick = 0;
    for (let i = 0; i < 30; i++) runtime.stepSignalBus(1 / 60, 0);
    expect(splatOf(sent('scan')[0]).impulse).toBeLessThan(0.05);
    // Stored value untouched.
    expect(layerById('scan').splatContent!.forgeImpulse).toBeUndefined();
    // Only the file's own path goes to the core: a blob keeps the point graph.
    expect(nativeGraphParamsForLayer({ ...hit, splatContent: { ...hit.splatContent, filePath: 'blob:x' } }, 'forge')).toEqual({});
  });

  it('(e) a kick drives Glass & Liquid’s impulse into the core’s Forge scene', async () => {
    const payload = stage() as any;
    const matter = types.createLayer('matter', 'Glass & Liquid', 'gpu') as any;
    Object.assign(matter, { visible: true, corners: corners(), gpuLayerContent: { shaderId: 'forge-matter', params: { preset: 'gold-pour', impulse: 0, pour: 1 } } });
    payload.project.layers.push(matter);
    await open(payload);
    const { isBusTarget } = await import('./signalBusTargets');
    const { nativeGraphOutputSource, nativeGraphParamsForLayer } = await import('../sync/native/graphs');
    expect(nativeGraphOutputSource(layerById('matter'), 'forge').id).toBe('gpu:matter:forge');
    expect(isBusTarget({ scope: 'layer', layerId: 'matter', key: 'gpu:impulse' }, get(layers.project))).toBe(true);
    expect(isBusTarget({ scope: 'layer', layerId: 'matter', key: 'gpu:morphSpeed' }, get(layers.project))).toBe(true);
    project().addSignalRoute({ id: 'kick-splash', source: 'cv:drum.kick', targetPath: 'gpu:impulse', layerId: 'matter', mode: 'env', amount: 1, attackMs: 0, releaseMs: 120, curve: 'linear' });
    const matterOf = (layer: any) => (nativeGraphParamsForLayer(layer, 'forge') as any).forge.producers.at(-1);

    runtime.stepSignalBus(1 / 60, 0);
    expect(matterOf(sent('matter')[0]).impulse).toBeCloseTo(0, 5);
    kick = 1;
    runtime.stepSignalBus(1 / 60, 0);
    const [hit] = sent('matter');
    expect(hit.gpuLayerContent.params.impulse).toBeCloseTo(1, 5);
    expect(matterOf(hit)).toMatchObject({ kind: 'matter', preset: 'gold-pour', impulse: 1 });
    kick = 0;
    for (let i = 0; i < 30; i++) runtime.stepSignalBus(1 / 60, 0);
    expect(matterOf(sent('matter')[0]).impulse).toBeLessThan(0.05);
    // Stored value untouched.
    expect(layerById('matter').gpuLayerContent!.params.impulse).toBe(0);
  });

  it('tempo LFOs follow the launch clock’s beat', () => {
    project().addSignalRoute({ id: 'lfo', source: 'lfo:saw/4', targetPath: 'layer:opacity', layerId: 'shader', mode: 'env', amount: 1, attackMs: 0, releaseMs: 0, curve: 'linear' });
    runtime.stepSignalBus(1 / 60, 1);
    expect(sent('shader')[0].opacity).toBeCloseTo(0.25, 5);
    runtime.stepSignalBus(1 / 60, 3);
    expect(sent('shader')[0].opacity).toBeCloseTo(0.75, 5);
  });
});

function sourcesValue(): number {
  const bus = runtime.currentSignalBus();
  const at = bus?.sourceIds.indexOf('sensor:kinect.hand.right.reach') ?? -1;
  return at < 0 ? NaN : bus!.readers[at]!();
}

// ── Saved with the project, with undo ──────────────────────────────────

type Captured = { project: any; keyframes: unknown; output: any };
function capture(): Captured {
  return { project: get(layers.project), keyframes: keyframes.keyframeTimeline.exportAll(), output: settingsModule.settings.captureOutputHistory() };
}
function commit(c: unknown) {
  const s = c as Captured;
  historyModule.history.record(s.project, s.keyframes, s.output);
}
function resetHistory() {
  hooks.cancelPendingHistorySnapshot();
  const s = capture();
  historyModule.history.init(s.project, s.keyframes, s.output);
}
function apply(step: import('../stores/history').HistorySnapshot | null) {
  if (!step) return false;
  layers.project.set(step.project);
  return true;
}
const undo = () => { hooks.flushPendingHistorySnapshot(); return apply(historyModule.history.undo(get(layers.project))); };
const redo = () => { hooks.flushPendingHistorySnapshot(); return apply(historyModule.history.redo(get(layers.project))); };
const routes = () => get(layers.project).signalRoutes ?? [];

describe('signal routes in the project', () => {
  beforeEach(() => {
    hooks.setHistoryCallback(() => commit(capture()), {
      capture, commit,
      amend: () => { const s = capture(); historyModule.history.amend(s.project, s.keyframes, s.output); },
      amendTo: (c: unknown) => { const s = c as Captured; historyModule.history.amend(s.project, s.keyframes, s.output, { live: true }); },
    });
    resetHistory();
  });

  it('survive save and load; an older project without them loads unchanged', async () => {
    project().addSignalRoute({ id: 'r1', source: 'data:weather.windSpeed', targetPath: 'shader:glow', layerId: 'shader', mode: 'add', amount: -0.5, attackMs: 200, releaseMs: 2000, curve: 'log' });
    const saved = JSON.parse(JSON.stringify(project().exportProject()));
    expect(saved.project.signalRoutes).toHaveLength(1);
    await open({ version: '2.1.12', project: saved.project });
    expect(routes()).toEqual([{ id: 'r1', source: 'data:weather.windSpeed', targetPath: 'shader:glow', layerId: 'shader', mode: 'add', amount: -0.5, attackMs: 200, releaseMs: 2000, curve: 'log' }]);
    await open();
    expect(get(layers.project).signalRoutes).toBeUndefined();
    expect((project().exportProject() as any).project.signalRoutes).toBeUndefined();
  });

  it('guards saved routes on load', async () => {
    const payload = stage() as any;
    payload.project.signalRoutes = [{ id: 'ok', source: 'audio:bass', targetPath: 'layer:opacity', layerId: 'title', amount: 3 }, { id: 'bad' }, 'junk'];
    await open(payload);
    expect(routes()).toEqual([{ id: 'ok', source: 'audio:bass', targetPath: 'layer:opacity', layerId: 'title', mode: 'env', amount: 1, attackMs: 5, releaseMs: 120, curve: 'linear' }]);
  });

  it('add and remove are one undo step each; a knob drag folds into one', () => {
    vi.useFakeTimers();
    const before = get(historyModule.history).past.length;
    project().addSignalRoute({ id: 'r', source: 'audio:bass', targetPath: 'layer:opacity', layerId: 'title', mode: 'env', amount: 1, attackMs: 5, releaseMs: 120, curve: 'linear' });
    for (const amount of [0.9, 0.7, 0.5]) project().updateSignalRoute('r', { amount }, true);
    hooks.flushPendingHistorySnapshot();
    project().removeSignalRoute('r');
    expect(get(historyModule.history).past.length).toBe(before + 3);
    expect(undo()).toBe(true);
    expect(routes()[0]?.amount).toBe(0.5);
    expect(undo()).toBe(true);
    expect(routes()[0]?.amount).toBe(1);
    expect(undo()).toBe(true);
    expect(routes()).toEqual([]);
    expect(redo()).toBe(true);
    expect(redo()).toBe(true);
    expect(routes()[0]?.amount).toBe(0.5);
  });

  it('the bus follows undo: a route undone stops driving', () => {
    project().addSignalRoute({ id: 'u', source: 'pencil:x', targetPath: 'shader:glow', layerId: 'shader', mode: 'env', amount: 1, attackMs: 0, releaseMs: 0, curve: 'linear' });
    sources.setPencilSignal('x', 1);
    runtime.stepSignalBus(1 / 60, 0);
    expect(sent('shader')[0].source.shaderValues.glow).toBe(2);
    expect(undo()).toBe(true);
    expect(runtime.stepSignalBus(1 / 60, 0)).toBe(false);
    expect(sent('shader')[0].source.shaderValues.glow).toBe(0.5);
  });
});

// ── The UI's paths: a slider's right-click, the menu, the patch matrix ──

describe('signal bus UI paths', () => {
  let ui: typeof import('./signalBusUi');
  let targets: typeof import('./signalBusTargets');
  beforeAll(async () => {
    ui = await import('./signalBusUi');
    targets = await import('./signalBusTargets');
  });
  beforeEach(() => {
    hooks.setHistoryCallback(() => commit(capture()), {
      capture, commit,
      amend: () => { const s = capture(); historyModule.history.amend(s.project, s.keyframes, s.output); },
      amendTo: (c: unknown) => { const s = c as Captured; historyModule.history.amend(s.project, s.keyframes, s.output, { live: true }); },
    });
    resetHistory();
  });

  /** A slider as the panels draw it: only its attributes matter here (the slider carries them itself). */
  const slider = (attrs: Record<string, string>) => {
    const el: any = { getAttribute: (n: string) => attrs[n] ?? null };
    el.closest = () => (Object.keys(attrs).length ? el : null);
    return el as Element;
  };
  const selected = (id: string) => ({ ...get(layers.project), selectedLayerId: id });
  const at = (attrs: Record<string, string>, id: string) => ui.sliderBusTarget(slider(attrs), selected(id), null);

  it('reads the bus target the way the Timeline ◆ reads a control', () => {
    expect(at({ 'data-midi-path': 'map:layer:opacity' }, 'piece')).toEqual({ scope: 'layer', layerId: 'piece', key: 'layer:opacity' });
    expect(at({ 'data-line-key': 'layer:opacity' }, 'piece')).toEqual({ scope: 'layer', layerId: 'piece', key: 'layer:opacity' });
    expect(at({ 'data-midi-path': 'map:shader:glow' }, 'shader')).toEqual({ scope: 'layer', layerId: 'shader', key: 'shader:glow' });
    expect(at({ 'data-midi-path': 'map:edge:outline:stroke.speed' }, 'piece')).toEqual({ scope: 'layer', layerId: 'piece', key: 'edge:outline:stroke.speed' });
    expect(at({ 'data-line-key': 'vsynth:vsFeedback' }, 'synth')).toEqual({ scope: 'layer', layerId: 'synth', key: 'vsynth:vsFeedback' });
    // Not a parameter the bus drives: transport, a shader input the layer lacks, a VJ path, nothing.
    expect(at({ 'data-midi-path': 'map:media:play' }, 'piece')).toBeNull();
    expect(at({ 'data-midi-path': 'map:shader:nope' }, 'shader')).toBeNull();
    expect(at({ 'data-midi-path': 'vj:0:opacity' }, 'piece')).toBeNull();
    expect(at({}, 'piece')).toBeNull();
    // While a Timeline block is being edited its media's own controls belong to the block, not the bus.
    expect(ui.sliderBusTarget(slider({ 'data-midi-path': 'map:shader:glow' }), selected('shader'), 'clip-1')).toBeNull();
    expect(ui.sliderBusTarget(slider({ 'data-line-key': 'look:intensity', 'data-line-scope': 'look', 'data-line-target': 'l1' }), selected('piece'), null)).toBeNull();
  });

  it('a layer effect param and a Stage FX param', () => {
    const p = structuredClone(get(layers.project)) as any;
    p.layers.find((l: any) => l.id === 'piece').effects = [{ id: 'fx1', type: 'cubeLut', enabled: true, opacity: 1, params: { lutStrength: 0.3 } }];
    p.mappingComposition = { ...(p.mappingComposition ?? {}), enabled: true, effects: [{ id: 'sfx', type: 'cubeLut', enabled: true, opacity: 1, params: { lutStrength: 0.2 } }], stageEffects: [], activeStageEffectId: null };
    p.selectedLayerId = 'piece';
    expect(ui.sliderBusTarget(slider({ 'data-midi-path': 'map:effect:fx1:lutStrength' }), p, null)).toEqual({ scope: 'layer', layerId: 'piece', key: 'fx:fx1:lutStrength' });
    expect(ui.sliderBusTarget(slider({ 'data-midi-path': 'map:stage-effect:sfx:lutStrength' }), p, null)).toEqual({ scope: 'stage', layerId: '', key: 'stage:fx:sfx:lutStrength' });
    // Mix is not something live composition values set.
    expect(ui.sliderBusTarget(slider({ 'data-midi-path': 'map:stage-effect:sfx:opacity' }), p, null)).toBeNull();
  });

  it('the menu’s patch drives the slider’s parameter on output; undo takes it off', () => {
    const target = at({ 'data-midi-path': 'map:layer:opacity' }, 'piece')!;
    // What the menu does on a pick.
    const route = makeRoute('cv:drum.kick', target);
    project().addSignalRoute(route);
    expect(routes().map(targets.routeTargetId)).toEqual([targets.busTargetId(target)]);

    kick = 0;
    runtime.stepSignalBus(1 / 60, 0);
    expect(sent('piece')[0].opacity).toBeCloseTo(0, 5);
    kick = 1;
    for (let i = 0; i < 6; i++) runtime.stepSignalBus(1 / 60, 0);
    expect(sent('piece')[0].opacity).toBeGreaterThan(0.9);
    // The stored opacity never moved.
    expect(layerById('piece').opacity ?? 1).toBe(1);

    // The marks find the slider's target in the running patch under the same id.
    const bus = runtime.currentSignalBus()!;
    expect(bus.targets.map(targets.busTargetId)).toEqual([targets.busTargetId(target)]);

    expect(undo()).toBe(true);
    expect(routes()).toEqual([]);
    expect(runtime.stepSignalBus(1 / 60, 0)).toBe(false);
    expect(sent('piece')[0].opacity ?? 1).toBe(1);
  });

  it('the patch matrix’s edits: a drag is one undo step, a mode pick another, saved with the project', async () => {
    vi.useFakeTimers();
    const target = { scope: 'led' as const, layerId: '', key: 'led:strip:brightness' };
    const route = makeRoute('lfo:sine/4', target);
    project().addSignalRoute(route);
    for (const amount of [0.8, 0.4, -0.2]) project().updateSignalRoute(route.id, { amount }, true);
    hooks.flushPendingHistorySnapshot();
    project().updateSignalRoute(route.id, { mode: 'trig', curve: 'exp' });
    expect(routes()[0]).toMatchObject({ amount: -0.2, mode: 'trig', curve: 'exp' });
    expect(undo()).toBe(true);
    expect(routes()[0]).toMatchObject({ amount: -0.2, mode: 'env', curve: 'linear' });
    expect(undo()).toBe(true);
    expect(routes()[0]?.amount).toBe(1);
    expect(redo()).toBe(true);
    expect(redo()).toBe(true);
    const saved = JSON.parse(JSON.stringify(project().exportProject()));
    await open({ version: '2.1.12', project: saved.project });
    expect(routes()).toEqual([{ ...route, amount: -0.2, mode: 'trig', curve: 'exp' }]);
  });

  it('names targets and signals for the menu and the matrix', () => {
    const p = get(layers.project);
    expect(targets.busTargetLabel({ scope: 'layer', layerId: 'piece', key: 'layer:opacity' }, p)).toEqual({ owner: 'Piece', name: 'Opacity' });
    expect(targets.busTargetLabel({ scope: 'led', layerId: '', key: 'led:strip:brightness' }, p)).toEqual({ owner: 'LEDs · Strip', name: 'Brightness' });
    const catalog = targets.signalCatalog();
    expect(catalog.map((g) => g.prefix).slice(0, 2)).toEqual(['audio', 'cv']);
    expect(targets.signalLabel('audio:bass', catalog)).toEqual({ group: 'Audio', name: 'Bass' });
    expect(targets.signalLabel('lfo:sine/4', catalog)).toEqual({ group: 'Tempo LFOs', name: 'Sine · 4 beats' });
    // A signal this build does not offer keeps its id.
    expect(targets.signalLabel('pencil:nib', catalog)).toEqual({ group: 'Pencil', name: 'nib' });
    const found = targets.filterSignalCatalog(catalog, 'sine 4');
    expect(found.flatMap((g) => g.items.map((i) => i.id))).toEqual(['lfo:sine/4']);
    expect(targets.filterSignalCatalog(catalog, 'zzz')).toEqual([]);
  });
});

function makeRoute(source: string, target: import('./signalBusTargets').BusTarget) {
  return {
    id: `ui-${source}`, source: source as never, targetPath: target.key,
    ...(target.scope === 'layer' ? { layerId: target.layerId } : {}),
    mode: 'env' as const, amount: 1, attackMs: 0, releaseMs: 120, curve: 'linear' as const,
  };
}
