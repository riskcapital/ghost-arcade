import { beforeAll, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { hasShaderContent, createLayer } from '$lib/types';
import { isApparition3DShaderId, layerTypeForShader } from '$lib/renderer/gpuShaderCatalog';

// The project store reads storage and the document when it loads.
let stores: typeof import('$lib/stores/layers');
let mapping: typeof import('$lib/specters/specterMapping');
let clips: typeof import('$lib/vj/clipFromLayer');
beforeAll(async () => {
  const storage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k), clear: () => storage.clear(), key: () => null, length: 0,
  };
  const el = (): any => ({
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }, dataset: {},
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null, appendChild: (c: any) => c, removeChild: (c: any) => c,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getContext: () => null,
  });
  (globalThis as any).document = {
    documentElement: el(), body: el(), head: el(), createElement: () => el(), querySelector: () => null,
    querySelectorAll: () => [], getElementById: () => null, addEventListener() {}, removeEventListener() {}, visibilityState: 'visible',
  };
  (globalThis as any).window = globalThis;
  (globalThis as any).dispatchEvent = () => true;
  (globalThis as any).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  stores = await import('$lib/stores/layers');
  mapping = await import('$lib/specters/specterMapping');
  clips = await import('$lib/vj/clipFromLayer');
});

describe('Apparition 3D is its own layer kind', () => {
  it('sorts Forge Specters, Stages and Studio systems onto Apparition 3D, everything else onto GPU Shader', () => {
    // Planet, Volumetric Nodes, Particle Field, Gravity Wells, Ink Cloud, 3D Smoke and Flythrough are Specters now (rebuilt on Apparition), under their old ids.
    for (const id of ['forge-mill', 'forge-loom', 'forge-orrery', 'forge-bloom', 'forge-tectonic', 'forge-matter', 'apparition-stage', 'apparition:petal-drift-a1b2', 'planet', 'volumetric-balls', 'particle-field', 'gravity-wells', 'ink-cloud', 'smoke-3d', 'flythrough'])
      expect(layerTypeForShader(id)).toBe('apparition');
    for (const id of ['fluid-riders', 'depth-fx', 'pixel-particles'])
      expect(layerTypeForShader(id)).toBe('gpu');
    expect(isApparition3DShaderId(undefined)).toBe(false);
  });

  it('keeps both kinds on the shared shader content path', () => {
    expect(hasShaderContent('gpu')).toBe(true);
    expect(hasShaderContent('apparition')).toBe(true);
    expect(hasShaderContent('media')).toBe(false);
    expect(createLayer('a', 'A', 'apparition').gpuLayerContent).toBeTruthy();
  });

  it('adds each kind as its own layer and never swaps a 3D Specter onto a GPU Shader layer', () => {
    const { project } = stores;
    const { putSpecterOnLayer } = mapping;
    const gpu = project.addGPULayer('Smoke', 'smoke-riders')!;
    const app = project.addApparitionLayer('Mill', 'forge-mill')!;
    const layers = () => get(project).layers;
    expect(layers().find((l) => l.id === gpu)?.type).toBe('gpu');
    expect(layers().find((l) => l.id === app)?.type).toBe('apparition');
    expect(putSpecterOnLayer(gpu, { shaderId: 'forge-loom', name: 'Cathedral Loom' })).toBe(false);
    expect(layers().find((l) => l.id === gpu)?.gpuLayerContent?.shaderId).toBe('smoke-riders');
    // Planet is a Specter now: it gets an Apparition 3D layer, and a new GPU Shader layer starts on a GPU instrument.
    const planet = project.addApparitionLayer('Planet', 'planet');
    expect(layers().find((l) => l.id === planet)?.type).toBe('apparition');
    const plain = project.addGPULayer();
    expect(layers().find((l) => l.id === plain)?.gpuLayerContent?.shaderId).toBe('smoke-riders');
    expect(putSpecterOnLayer(app, { shaderId: 'forge-loom', name: 'Cathedral Loom' })).toBe(true);
    expect(layers().find((l) => l.id === app)?.gpuLayerContent?.shaderId).toBe('forge-loom');
    // A VJ clip made from it carries the same content.
    expect(clips.clipFromMappingLayer(layers().find((l) => l.id === app)!)?.gpuLayerContent?.shaderId).toBe('forge-loom');
  });
});
