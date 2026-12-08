/**
 * A copied Lines layer is its own: its lines get new ids.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';

let layers: typeof import('../stores/layers');
let copy: typeof import('./layerCopy');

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
  layers = await import('../stores/layers');
  copy = await import('./layerCopy');
});

describe('copying a Lines layer', () => {
  it('gives the copy its own line ids, and edits to it leave the original alone', () => {
    const p = layers.project;
    const id = p.addLayer('L', 'lines')!;
    p.addLineElement(id, { type: 'pointClick', points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }] } as any);
    copy.duplicateLayerOwnLines(id);
    const state = get(p);
    const original = state.layers.find((l) => l.id === id)!;
    const made = state.layers.find((l) => l.id === state.selectedLayerId)!;
    expect(made.id).not.toBe(id);
    const [a] = original.linesContent!.elements;
    const [b] = made.linesContent!.elements;
    expect(b.id).not.toBe(a.id);
    expect(made.linesContent!.selectedElementId).toBe(b.id);
    expect(made.corners).toEqual(original.corners);
    p.updateElementShape(made.id, b.id, { points: [{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }] } as any);
    expect(get(p).layers.find((l) => l.id === id)!.linesContent!.elements[0].shape.points).toEqual([{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }]);
  });

  it('leaves other layers as they are', () => {
    const layer = { type: 'color', linesContent: undefined } as any;
    expect(copy.withOwnLineIds(layer)).toBe(layer);
  });
});
