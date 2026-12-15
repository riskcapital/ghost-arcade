import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

/**
 * SVG layer params take audio / LFO / BPM modulation and Auto the way splat
 * params do: worked out as live `svg:<field>` values over the stored ones,
 * which the frame sync puts on through applyParamOverrides.
 */
vi.hoisted(() => {
  const storage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => storage.clear(), key: () => null, length: 0,
  };
  const makeEl = (): any => ({
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
    dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    appendChild: (c: any) => c, removeChild: (c: any) => c,
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [], getContext: () => null,
    load() {}, play: () => Promise.resolve(), pause() {},
  });
  (globalThis as any).document = {
    documentElement: makeEl(), body: makeEl(), head: makeEl(), createElement: () => makeEl(),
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
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as any).cancelAnimationFrame = (id: number) => clearTimeout(id as never);
});

const visual = vi.hoisted(() => ({ bass: 0, level: 0, kick: 0, beatPhase: 0 }));
vi.mock('./visualAudio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./visualAudio')>();
  return {
    ...actual,
    getVisualAudioSnapshot: () => ({ ...actual.getVisualAudioSnapshot(), ...visual, bands: { ...actual.getVisualAudioSnapshot().bands, bass: visual.bass } }),
  };
});

import type { ParamModulation } from './modulation';

const mod = (patch: Partial<ParamModulation> = {}): ParamModulation =>
  // Raw feel: these check the value maths frame by frame; the Silky follower
// (modSmoothing.ts) is checked on its own below and in modSmoothing.test.ts.
  ({ source: 'bass', amount: 1, speed: 1, invert: false, bpmSync: false, feel: 'raw', ...patch });

let layers: typeof import('../stores/layers');
let m: typeof import('./modulation');
let live: typeof import('./liveParams');
let auto: typeof import('./autoEngine');
let types: typeof import('../types');
let overrides: typeof import('../keyframes/applyParamOverrides');

let now = 10000;
let nextFrame = 0;
const frames = new Map<number, FrameRequestCallback>();
/** Auto frames 16 ms apart from `from` (a longer gap reads as a stall). */
function autoFrames(from: number, count: number) {
  for (let i = 0; i < count; i++) auto.stepAutoForTest(from + i * 16);
}
async function tick() {
  await new Promise<void>(resolve => queueMicrotask(resolve));
  now += 16;
  const callbacks = [...frames.values()];
  frames.clear();
  callbacks.forEach(callback => callback(now));
}
const stored = () => get(layers.project).layers[0].svgContent!;
const depth = () => live.liveLayerValue('svg-1', 'svg:extrudeDepth') ?? stored().extrudeDepth;

beforeAll(async () => {
  layers = await import('../stores/layers');
  m = await import('./modulation');
  live = await import('./liveParams');
  auto = await import('./autoEngine');
  types = await import('../types');
  overrides = await import('../keyframes/applyParamOverrides');
});

beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  m.modulationStore.clearAll(); m.modulationEngine.stop();
  const svg = { ...types.createLayer('svg-1', 'Logo', 'svg') };
  svg.svgContent = { ...svg.svgContent!, svgSource: '<svg viewBox="0 0 10 10"><rect width="8" height="8"/></svg>', extrudeDepth: 30 };
  const splat = { ...types.createLayer('splat-1', 'Cloud', 'splat') };
  expect(layers.project.importProject({ version: '2.1.12', project: { id: 'svg-mod', name: 'SVG', width: 1920, height: 1080, layers: [svg, splat] } } as any)).toBe(true);
  m.registerSvgParamRange(0, 'extrudeDepth', 0, 120);
  Object.assign(visual, { bass: 0, level: 0, kick: 0, beatPhase: 0 });
});

afterEach(() => {
  m.modulationStore.clearAll(); m.modulationEngine.stop();
  auto.resetAutoForTest();
  frames.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('SVG param modulation', () => {
  it('stores under its own key, mapping-only', () => {
    expect(m.modKeySvg(0, 'extrudeDepth')).toBe('map:0:svg:extrudeDepth');
    m.modulationStore.setSvgParamModulation(0, 'extrudeDepth', mod());
    expect(m.modulationStore.getSvgParamModulation(0, 'extrudeDepth')).toMatchObject({ source: 'bass', target: 'mapping' });
    m.modulationStore.setSvgParamModulation(0, 'extrudeDepth', mod({ source: 'manual' }));
    expect(m.modulationStore.getSvgParamModulation(0, 'extrudeDepth')).toBeUndefined();
  });

  it('drives the live value from audio, around the stored one, and leaves the stored value alone', async () => {
    m.modulationStore.setSvgParamModulation(0, 'extrudeDepth', mod());
    visual.bass = 1;
    await tick();
    // base 30 + (1 − 0.5) × 1 × 120 = 90
    expect(depth()).toBe(90);
    expect(stored().extrudeDepth).toBe(30);
    // A legacy (range-less) modulation swings around the stored value.
    visual.bass = 0.5;
    await tick();
    expect(depth()).toBe(60);
    // Back to Manual: the stored value shows again.
    m.modulationStore.setSvgParamModulation(0, 'extrudeDepth', mod({ source: 'manual' }));
    await tick();
    await tick();
    expect(depth()).toBe(30);
    expect(stored().extrudeDepth).toBe(30);
  });

  it('keeps a range-mode modulation inside Min..Max of the registered range', async () => {
    m.modulationStore.setSvgParamModulation(0, 'extrudeDepth', mod({ rangeMin: 0.25, rangeMax: 0.5 }));
    visual.bass = 1;
    await tick();
    expect(depth()).toBeCloseTo(60);
    visual.bass = 0;
    await tick();
    expect(depth()).toBeCloseTo(30);
  });

  it('reaches the frame as an svg: override on a copy of the layer', async () => {
    m.modulationStore.setSvgParamModulation(0, 'extrudeDepth', mod());
    visual.bass = 1;
    await tick();
    const layer = get(layers.project).layers[0];
    const values = live.liveValuesForRenderedLayer(layer)!;
    expect(values['svg:extrudeDepth']).toBe(90);
    const next = { ...layer };
    overrides.applyParamOverrides(next, values);
    expect(next.svgContent!.extrudeDepth).toBe(90);
    expect(layer.svgContent!.extrudeDepth).toBe(30);
  });
});

describe('SVG and splat Auto', () => {
  it('plays an SVG param Auto as a live value inside its sweep', () => {
    layers.project.setSvgParamAuto('svg-1', 'rotateY', { ...auto.defaultAutoFor(-90, 90), speedHz: 0.5 });
    expect(stored().paramAuto?.rotateY).toBeTruthy();
    autoFrames(1000, 20);
    const value = live.liveLayerValue('svg-1', 'svg:rotateY');
    expect(value).toBeTypeOf('number');
    expect(value!).toBeGreaterThan(-90);
    expect(value!).toBeLessThanOrEqual(90);
    expect(stored().rotateY ?? 0).toBe(0);
    // Clearing it drops the sidecar.
    layers.project.setSvgParamAuto('svg-1', 'rotateY', null);
    expect(stored().paramAuto).toBeUndefined();
  });

  it('plays a splat param Auto too (stored on splatContent.paramAuto)', () => {
    layers.project.setSplatParamAuto('splat-1', 'pointSize', { ...auto.defaultAutoFor(1, 10), speedHz: 0.5 });
    autoFrames(1000, 20);
    const value = live.liveLayerValue('splat-1', 'splat:pointSize');
    expect(value).toBeTypeOf('number');
    expect(value!).toBeGreaterThan(1);
  });

  it('a paused SVG Auto keeps the value it stopped on as the stored value', () => {
    const sweep = { ...auto.defaultAutoFor(0, 120), speedHz: 0.5 };
    layers.project.setSvgParamAuto('svg-1', 'extrudeDepth', sweep);
    autoFrames(1000, 20);
    const playing = live.liveLayerValue('svg-1', 'svg:extrudeDepth')!;
    expect(playing).toBeGreaterThan(0);
    layers.project.setSvgParamAuto('svg-1', 'extrudeDepth', { ...sweep, playing: false });
    auto.stepAutoForTest(1000 + 20 * 16);
    expect(stored().extrudeDepth).toBeCloseTo(playing, 0);
  });
});
