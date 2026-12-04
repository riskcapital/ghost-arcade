/**
 * An SVG can be a VJ clip: it renders as an SVG layer on its deck row, its
 * panel edits reach the saved grid, and it survives a project save.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';

let layers: typeof import('./layers');
let launcher: typeof import('./vjClipLauncher');
let types: typeof import('../types');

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
});

afterAll(async () => {
  (await import('./keyframeTimeline')).keyframeTimeline.stop();
});

const LOGO = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#0af"/></svg>';
const svgClip = (id: string) => ({
  id, type: 'svg' as const, name: id, src: 'svg-layer',
  svgContent: { ...types.createDefaultSVGContent(), svgSource: LOGO, extrudeDepth: 30 },
});

beforeEach(() => {
  expect(layers.project.importProject({ version: '2.1.12', project: { id: 'svg-vj', name: 'SVG VJ', width: 1920, height: 1080, layers: [] } } as any)).toBe(true);
  launcher.vjClipLauncher.reset();
});

describe('SVG VJ clips', () => {
  it('render as an SVG layer carrying the clip artwork', () => {
    launcher.vjClipLauncher.setClip(0, 0, svgClip('logo'));
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    const state = get(launcher.vjClipLauncher);
    const active = state.layerStates[0];
    const layer = launcher.buildVJClipLayer(
      { layerIndex: 0, clip: active.activeClip!, opacity: 1, blendMode: 'normal', effects: [], bank: null },
      state, { isPlaying: false, opacityOverrides: {}, bankBOpacityOverrides: {} } as any,
    );
    expect(layer.type).toBe('svg');
    expect(layer.svgContent?.svgSource).toBe(LOGO);
    expect(layer.svgContent?.extrudeDepth).toBe(30);
    expect(layer.textContent).toBeNull();
  });

  it('take panel and controller edits into the playing clip and its grid cell, on either deck', () => {
    launcher.vjClipLauncher.setClip(0, 1, svgClip('a'));
    launcher.vjClipLauncher.setClip(0, 1, svgClip('b'), 'B');
    launcher.vjClipLauncher.triggerClipNow(0, 1);
    launcher.vjClipLauncher.triggerClipNow(0, 1, 'B');
    launcher.vjClipLauncher.updateActiveClipSVGContent(0, { renderMode: 'extrude', rotateY: 40 });
    launcher.vjClipLauncher.updateActiveClipSVGContent(0, { extrudeDepth: 90 }, 'B');
    const state = get(launcher.vjClipLauncher);
    expect(state.layerStates[0].activeClip!.svgContent).toMatchObject({ renderMode: 'extrude', rotateY: 40, svgSource: LOGO });
    expect(state.clipGrid[0][1]!.svgContent).toMatchObject({ renderMode: 'extrude', rotateY: 40 });
    expect(state.bankBClipGrid[0][1]!.svgContent!.extrudeDepth).toBe(90);
  });

  it('leave a clip of another kind alone', () => {
    launcher.vjClipLauncher.setClip(0, 0, { id: 't', type: 'text', name: 't', src: 'text-layer' } as any);
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    launcher.vjClipLauncher.updateActiveClipSVGContent(0, { rotateY: 40 });
    expect(get(launcher.vjClipLauncher).layerStates[0].activeClip!.svgContent).toBeUndefined();
  });

  it('survive a project save and reopen', () => {
    launcher.vjClipLauncher.setClip(0, 0, svgClip('saved'));
    launcher.vjClipLauncher.triggerClipNow(0, 0);
    launcher.vjClipLauncher.updateActiveClipSVGContent(0, { materialPreset: 'chrome', bevelSize: 4 });
    const saved = JSON.parse(JSON.stringify(layers.project.exportProject()));
    launcher.vjClipLauncher.reset();
    expect(layers.project.importProject(saved)).toBe(true);
    const cell = get(launcher.vjClipLauncher).clipGrid[0][0]!;
    expect(cell.type).toBe('svg');
    expect(cell.svgContent).toMatchObject({ svgSource: LOGO, materialPreset: 'chrome', bevelSize: 4, extrudeDepth: 30 });
  });
});
