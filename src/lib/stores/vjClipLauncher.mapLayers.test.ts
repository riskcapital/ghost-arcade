/**
 * A Mapping layer dragged onto a clip slot becomes a clip that plays the
 * layer's own kind (Lines, Light Painting, Interactive, Color) on either
 * deck, so the native core runs the same graph the layer runs. A Forge
 * world clip holds its slot but feeds nothing until the Forge exists.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';

let layers: typeof import('./layers');
let launcher: typeof import('./vjClipLauncher');
let types: typeof import('../types');
let fromLayer: typeof import('../vj/clipFromLayer');
let linesTypes: typeof import('../lines/types');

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
  launcher = await import('./vjClipLauncher');
  types = await import('../types');
  fromLayer = await import('../vj/clipFromLayer');
  linesTypes = await import('../lines/types');
});

afterAll(async () => {
  (await import('./keyframeTimeline')).keyframeTimeline.stop();
});

beforeEach(() => {
  expect(layers.project.importProject({ version: '2.1.12', project: { id: 'map-vj', name: 'SVG VJ', width: 1920, height: 1080, layers: [] } } as any)).toBe(true);
  launcher.vjClipLauncher.reset();
});

const SEQ = { isPlaying: false, opacityOverrides: {}, bankBOpacityOverrides: {} } as any;

function mapLayers() {
  const lines = types.createLayer('map-lines', 'Traced logo', 'lines');
  lines.linesContent = { ...linesTypes.createDefaultLinesContent(), elements: [{ id: 'e1', points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }] } as any] };
  const lp = types.createLayer('map-lp', 'Light trail', 'lightpainting');
  const color = types.createLayer('map-color', 'Wash', 'color');
  color.colorContent = { hue: 200, saturation: 80, lightness: 40, alpha: 1 };
  const interactive = types.createLayer('map-int', 'Particles world', 'interactive');
  interactive.source = { id: 'int-src', type: 'effect', src: 'plugin://performer-world', name: 'Interactive Studio',
    effectSource: { effectType: 'performer-world', interactiveScene: { version: 1, surfaces: [] } as any } } as any;
  const screen = types.createLayer('map-screen', 'Screen', 'screen');
  return { lines, lp, color, interactive, screen };
}

function layerFor(clip: any, bank: 'A' | 'B' | null = null) {
  return launcher.buildVJClipLayer(
    { layerIndex: 0, clip, opacity: 1, blendMode: 'normal', effects: [], bank },
    get(launcher.vjClipLauncher), SEQ,
  );
}

describe('clips made from Mapping layers', () => {
  it('copy each layer kind into a clip of that kind', () => {
    const m = mapLayers();
    const lines = fromLayer.clipFromMappingLayer(m.lines)!;
    expect(lines).toMatchObject({ type: 'lines', name: 'Traced logo', sourceLayerId: 'map-lines' });
    expect(lines.linesContent!.elements).toHaveLength(1);
    expect(lines.linesContent).not.toBe(m.lines.linesContent);
    expect(fromLayer.clipFromMappingLayer(m.lp)).toMatchObject({ type: 'lightpainting', sourceLayerId: 'map-lp' });
    expect(fromLayer.clipFromMappingLayer(m.color)!.colorContent).toEqual({ hue: 200, saturation: 80, lightness: 40, alpha: 1 });
    expect(fromLayer.clipFromMappingLayer(m.interactive)!.effectSource!.effectType).toBe('performer-world');
    expect(fromLayer.clipFromMappingLayer(m.screen)).toBeNull();
  });

  it('render as the layer kind they came from, with its content', () => {
    const m = mapLayers();
    const lines = layerFor(fromLayer.clipFromMappingLayer(m.lines));
    expect(lines.type).toBe('lines');
    expect(lines.linesContent!.elements).toHaveLength(1);
    const lp = layerFor(fromLayer.clipFromMappingLayer(m.lp));
    expect(lp.type).toBe('lightpainting');
    expect(lp.lightPaintingContent).toEqual(m.lp.lightPaintingContent);
    const color = layerFor(fromLayer.clipFromMappingLayer(m.color));
    expect(color.type).toBe('color');
    expect(color.colorContent!.hue).toBe(200);
    const interactive = layerFor(fromLayer.clipFromMappingLayer(m.interactive));
    expect(interactive.type).toBe('interactive');
    expect(interactive.source!.type).toBe('effect');
    expect(interactive.source!.effectSource!.effectType).toBe('performer-world');
    // Nothing of another kind leaks onto them.
    expect(lines.lightPaintingContent).toBeNull();
    expect(lp.linesContent).toBeNull();
    expect(color.textContent).toBeNull();
  });

  it('play on deck A and deck B as their own bank layers', () => {
    const m = mapLayers();
    launcher.vjClipLauncher.setCrossfaderEnabled(true);
    launcher.vjClipLauncher.setClip(0, 0, fromLayer.clipFromMappingLayer(m.lines)!);
    launcher.vjClipLauncher.setClip(0, 0, fromLayer.clipFromMappingLayer(m.lp)!, 'B');
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    launcher.vjClipLauncher.triggerClipNow(0, 0, 'B');
    const active = get(launcher.activeVJLayers);
    const a = active.find((x) => x.bank === 'A')!;
    const b = active.find((x) => x.bank === 'B')!;
    expect(layerFor(a.clip, 'A')).toMatchObject({ id: 'vj-layer-0-A', type: 'lines', bank: 'A' });
    expect(layerFor(b.clip, 'B')).toMatchObject({ id: 'vj-layer-0-B', type: 'lightpainting', bank: 'B' });
  });

  it('a Forge world clip holds its slot but feeds no deck', () => {
    launcher.vjClipLauncher.setClip(0, 0, { id: 'gw', type: 'ghworld', name: 'Forge world', src: '', forgeWorld: { id: 'w1' } });
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    expect(get(launcher.vjClipLauncher).clipGrid[0][0]!.type).toBe('ghworld');
    expect(get(launcher.activeVJLayers).some((x) => x.clip.type === 'ghworld')).toBe(false);
  });

  it('a Forge world clip naming a Glass & Liquid preset plays it as a GPU layer', () => {
    launcher.vjClipLauncher.setClip(0, 0, { id: 'gw2', type: 'ghworld', name: 'Gold', src: '', forgeWorld: { id: 'forge-matter:gold-pour' } });
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    const played = get(launcher.activeVJLayers).find((x) => x.clip.id === 'gw2')!;
    expect(played.clip.type).toBe('gpu');
    expect(played.clip.gpuLayerContent).toMatchObject({ shaderId: 'forge-matter', params: { preset: 'gold-pour', impulse: 0 } });
    // One copy per clip: the deck sees the same object frame to frame.
    expect(get(launcher.activeVJLayers).find((x) => x.clip.id === 'gw2')!.clip).toBe(played.clip);
    // The grid keeps the world clip as saved.
    expect(get(launcher.vjClipLauncher).clipGrid[0][0]!.type).toBe('ghworld');
  });

  it('survive a project save and reopen with their content', () => {
    const m = mapLayers();
    launcher.vjClipLauncher.setClip(0, 0, fromLayer.clipFromMappingLayer(m.lines)!);
    launcher.vjClipLauncher.setClip(0, 1, fromLayer.clipFromMappingLayer(m.interactive)!);
    const saved = JSON.parse(JSON.stringify(layers.project.exportProject()));
    launcher.vjClipLauncher.reset();
    expect(layers.project.importProject(saved)).toBe(true);
    const grid = get(launcher.vjClipLauncher).clipGrid[0];
    expect(grid[0]).toMatchObject({ type: 'lines', sourceLayerId: 'map-lines' });
    expect(grid[0]!.linesContent!.elements).toHaveLength(1);
    expect(grid[1]!.effectSource!.effectType).toBe('performer-world');
  });
});
