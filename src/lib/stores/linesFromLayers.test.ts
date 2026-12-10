/**
 * Lines from edges: the multi-select button and the layer right-click make a
 * new Lines layer that traces the picked layers' edges and follows them.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';

let layers: typeof import('./layers');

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
});

describe('addLinesFromLayers', () => {
  it('makes one Lines layer with a linked line per edge of each picked layer', () => {
    const p = layers.project;
    p.addColorLayer('A');
    const a = get(p).selectedLayerId!;
    p.addColorLayer('B');
    const b = get(p).selectedLayerId!;
    const before = get(p).layers.length;

    expect(p.addLinesFromLayers([a, b], 'edges')).toBe(8);
    const state = get(p);
    expect(state.layers.length).toBe(before + 1);
    const lines = state.layers.find((l) => l.id === state.selectedLayerId)!;
    expect(lines.type).toBe('lines');
    const els = lines.linesContent!.elements;
    expect(els).toHaveLength(8);
    expect(new Set(els.map((e) => e.link?.layerId))).toEqual(new Set([a, b]));
    expect(els.map((e) => e.zIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(get(layers.selectedLayerIds)).toEqual([lines.id]);
  });

  it('makes one closed outline per layer, and skips Lines layers', () => {
    const p = layers.project;
    const ids = get(p).layers.map((l) => l.id);
    const linesIds = get(p).layers.filter((l) => l.type === 'lines').map((l) => l.id);
    const colour = get(p).layers.filter((l) => l.type === 'color').map((l) => l.id);
    expect(p.addLinesFromLayers(ids, 'outline')).toBe(colour.length);
    const state = get(p);
    const made = state.layers.find((l) => l.id === state.selectedLayerId)!;
    expect(linesIds).not.toContain(made.id);
    expect(made.linesContent!.elements.every((e) => e.link?.edge === 'outline')).toBe(true);
  });

  it('adds nothing when no picked layer has edges', () => {
    const p = layers.project;
    const linesIds = get(p).layers.filter((l) => l.type === 'lines').map((l) => l.id);
    const count = get(p).layers.length;
    expect(p.addLinesFromLayers(linesIds)).toBe(0);
    expect(get(p).layers.length).toBe(count);
  });

  it('adds to an existing Lines layer after its own lines, without a new layer', () => {
    const p = layers.project;
    const colour = get(p).layers.filter((l) => l.type === 'color').map((l) => l.id);
    const target = get(p).layers.find((l) => l.type === 'lines')!;
    const had = target.linesContent!.elements.length;
    const count = get(p).layers.length;
    expect(p.addLinesFromLayers([colour[0]], 'edges', target.id)).toBe(4);
    const state = get(p);
    expect(state.layers.length).toBe(count);
    expect(state.selectedLayerId).toBe(target.id);
    const els = state.layers.find((l) => l.id === target.id)!.linesContent!.elements;
    expect(els).toHaveLength(had + 4);
    expect(els.slice(had).map((e) => e.zIndex)).toEqual([had, had + 1, had + 2, had + 3]);
  });

  it('changes nothing when the target is not a Lines layer', () => {
    const p = layers.project;
    const colour = get(p).layers.filter((l) => l.type === 'color').map((l) => l.id);
    const before = get(p);
    expect(p.addLinesFromLayers(colour, 'edges', colour[0])).toBe(0);
    expect(get(p)).toBe(before);
  });

  it('a copied group\'s Lines follow the copied layers, not the originals', () => {
    const p = layers.project;
    p.addColorLayer('Face');
    const face = get(p).selectedLayerId!;
    p.addLinesFromLayers([face], 'edges');
    const lines = get(p).selectedLayerId!;
    p.createGroupFromIds([face, lines]);
    const group = get(p).layers.find((l) => l.type === 'group' && l.id !== face)!.id;
    p.duplicateLayer(group);
    const state = get(p);
    const copyGroup = state.selectedLayerId!;
    const kids = state.layers.filter((l) => l.parentGroupId === copyGroup);
    const copyFace = kids.find((l) => l.type === 'color')!;
    const copyLines = kids.find((l) => l.type === 'lines')!;
    expect(copyLines.linesContent!.elements.every((e) => e.link?.layerId === copyFace.id)).toBe(true);
    const original = state.layers.find((l) => l.id === lines)!;
    expect(original.linesContent!.elements.every((e) => e.link?.layerId === face)).toBe(true);
  });
});

describe('new groups', () => {
  it('a group of Screens plays the VJ Mix; a group of other layers keeps its own content', () => {
    const p = layers.project;
    p.addScreenLayer('Left');
    const left = get(p).selectedLayerId!;
    p.addScreenLayer('Right');
    const right = get(p).selectedLayerId!;
    p.createGroupFromIds([left, right]);
    const screens = get(p).layers.find((l) => l.id === get(p).selectedLayerId)!;
    expect(screens.type).toBe('group');
    expect(screens.vjLayerIndex).toBe(-1);

    p.addColorLayer('Shape');
    const shape = get(p).selectedLayerId!;
    p.createGroupFromIds([shape]);
    const shapes = get(p).layers.find((l) => l.id === get(p).selectedLayerId)!;
    expect(shapes.type).toBe('group');
    expect(shapes.vjLayerIndex).toBeUndefined();
  });
});

