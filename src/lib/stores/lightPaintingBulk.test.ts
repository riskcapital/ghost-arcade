/**
 * A whole painting from a paired iPad ("Send to desktop"): every stroke and the playback settings
 * land in ONE undo step, on the chosen Light Painting layer or a new one made in that same step.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import type { LightPaintingStroke } from '../types';

let layers: typeof import('./layers');
let lp: typeof import('../sync/remoteLightPainting');
let steps = 0;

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
    getContext: () => null,
  });
  (globalThis as any).document = {
    documentElement: makeEl(), body: makeEl(), head: makeEl(),
    createElement: () => makeEl(),
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    addEventListener() {}, removeEventListener() {},
    visibilityState: 'visible',
  };
  (globalThis as any).window = globalThis;
  (globalThis as any).dispatchEvent = () => true;
  (globalThis as any).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as any).cancelAnimationFrame = (id: number) => clearTimeout(id as never);
}

beforeAll(async () => {
  installDomShim();
  layers = await import('./layers');
  lp = await import('../sync/remoteLightPainting');
  layers.setHistoryCallback(() => { steps++; });
});

const pts = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i / n, y: 0.5, pressure: 0.6, timestamp: i * 16 }));
let n = 0;
const batch = (...ids: string[]): LightPaintingStroke[] =>
  lp.remoteStrokeBatch(ids.map((strokeId) => ({ strokeId, brush: { size: 6 }, points: pts(1200) })), () => `gen-${++n}`);

const layerOf = (id: string) => get(layers.project).layers.find((l) => l.id === id)!;

beforeEach(() => {
  layers.flushPendingHistorySnapshot();
  steps = 0;
});

describe('addLightPaintingStrokes', () => {
  it('adds every stroke and the playback settings in one step', () => {
    layers.project.addLightPaintingLayer('Paint');
    const id = get(layers.project).selectedLayerId!;
    steps = 0;
    const got = layers.project.addLightPaintingStrokes(id, batch('a', 'b', 'c'), lp.sanitizeRemotePlayback({ sequenceMode: 'random', staggerStrokes: false, staggerDelay: 50, loopMode: 'once' }));
    expect(got).toBe(id);
    expect(steps).toBe(1);
    const content = layerOf(id).lightPaintingContent!;
    expect(content.strokes.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(content.strokes.every((s) => s.points.length <= 800)).toBe(true);
    expect(content).toMatchObject({ sequenceMode: 'random', staggerStrokes: false, staggerDelay: 50, loopMode: 'once', isRecording: false });
  });

  it('replaces a stroke it already has in place, and leaves playback alone when none is sent', () => {
    layers.project.addLightPaintingLayer('Paint');
    const id = get(layers.project).selectedLayerId!;
    layers.project.addLightPaintingStrokes(id, batch('a', 'b'));
    const before = layerOf(id).lightPaintingContent!;
    const again = lp.remoteStrokeBatch([{ strokeId: 'a', brush: { size: 30 }, points: pts(4) }], () => 'x');
    layers.project.addLightPaintingStrokes(id, [...again, ...batch('c')]);
    const after = layerOf(id).lightPaintingContent!;
    expect(after.strokes.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(after.strokes[0].brush.size).toBe(30);
    expect(after.loopMode).toBe(before.loopMode);
    expect(after.sequenceMode).toBe(before.sequenceMode);
  });

  it("makes a Light Painting layer for 'new' in the same step and returns its id", () => {
    const count = get(layers.project).layers.length;
    steps = 0;
    const id = layers.project.addLightPaintingStrokes('new', batch('a', 'b'), { loopMode: 'pingpong' });
    expect(id).toBeTruthy();
    expect(steps).toBe(1);
    const project = get(layers.project);
    expect(project.layers).toHaveLength(count + 1);
    expect(project.selectedLayerId).toBe(id);
    const layer = layerOf(id!);
    expect(layer.type).toBe('lightpainting');
    expect(layer.lightPaintingContent!.strokes.map((s) => s.id)).toEqual(['a', 'b']);
    expect(layer.lightPaintingContent!.loopMode).toBe('pingpong');
  });

  it('adds nothing to a layer that is not a Light Painting layer, or is not there', () => {
    layers.project.addColorLayer();
    const colorId = get(layers.project).selectedLayerId!;
    steps = 0;
    const before = get(layers.project);
    expect(layers.project.addLightPaintingStrokes('missing', batch('a'))).toBeNull();
    if (colorId) expect(layers.project.addLightPaintingStrokes(colorId, batch('a'))).toBeNull();
    expect(get(layers.project)).toBe(before);
    expect(steps).toBe(0);
  });

  it('one undo takes the whole painting away', () => {
    // The history callback is a stub here; check that the store recorded exactly one step for a
    // large painting, which is what Undo walks back.
    layers.project.addLightPaintingLayer('Paint');
    const id = get(layers.project).selectedLayerId!;
    steps = 0;
    layers.project.addLightPaintingStrokes(id, batch(...Array.from({ length: 200 }, (_, i) => `s${i}`)));
    expect(steps).toBe(1);
    expect(layerOf(id).lightPaintingContent!.strokes).toHaveLength(200);
  });
});
