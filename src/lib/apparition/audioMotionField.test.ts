import { beforeAll, describe, expect, it, vi } from 'vitest';
import { compileGraph } from './compiler';
import { PARTICLE_LOOKS } from './studio/particleTemplates';
import { GRAPH_TEMPLATES, inkGraph } from './studio/templates';

// Registered systems with a range of motion support.
const ink = compileGraph(inkGraph('forge-second-skin', { mask: 0.71 }));
const field = compileGraph(PARTICLE_LOOKS.glass());
// 'wall' draws only an apparition producer, which reads the raw bands.
const plainTemplate = GRAPH_TEMPLATES.find((t) => t.id === 'wall')!;
const plain = compileGraph(plainTemplate.make());

vi.mock('./api', () => ({
  listBundles: async () => ({
    root: '/systems',
    bundles: [
      { id: ink.bundle!.manifest.id, files: ink.files },
      { id: field.bundle!.manifest.id, files: field.files },
      { id: plain.bundle!.manifest.id, files: plain.files },
    ],
  }),
  readBundle: async () => ({ id: 'missing', error: 'ENOENT' }),
  validateInCore: async () => null,
}));

// The sync layer pulls in the settings store, which touches the page.
function installDomShim(): void {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => storage.clear(),
    key: () => null,
    length: 0,
  });
  const el = (): any => ({
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
    dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    appendChild: (c: any) => c, removeChild: (c: any) => c,
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [], getContext: () => null,
  });
  vi.stubGlobal('document', {
    documentElement: el(), body: el(), head: el(), createElement: () => el(),
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    addEventListener() {}, removeEventListener() {}, visibilityState: 'visible',
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
}

describe('Music motion on an Apparition particle field', () => {
  beforeAll(installDomShim);

  it('routes the built-in particle instruments on both layer types and honors Music motion off', async () => {
    const { REEL_IDS } = await import('../forge/particleForms');
    const { nativeGraphParamsForLayer } = await import('$lib/sync/native/graphs');
    const { createLayer, createDefaultGPULayerContent } = await import('../types');
    for (const shaderId of REEL_IDS) {
      for (const type of ['gpu', 'apparition'] as const) {
        const layer = createLayer('l1', 'Particles', type);
        layer.gpuLayerContent = { ...createDefaultGPULayerContent(), shaderId, params: {} };
        const producer = () => nativeGraphParamsForLayer(layer, 'forge').forge.producers[0];
        expect(producer()).toMatchObject({ kind: 'particleField', audioMotion: { active: true } });
        layer.gpuLayerContent.musicMotion = { on: false, amount: 1 };
        expect(producer().audioMotion).toBeUndefined();
      }
    }
  });

  it('routes ink scenes from both layer types with and without a driven voice', async () => {
    const { INK_IDS } = await import('../forge/inkIds');
    const { nativeGraphParamsForLayer } = await import('$lib/sync/native/graphs');
    const { createLayer, createDefaultGPULayerContent } = await import('../types');
    const { audioMotionFromDriven } = await import('../audio/audioMotion');
    for (const [scene, shaderId] of INK_IDS.entries()) {
      for (const type of ['gpu', 'apparition'] as const) {
        const layer = createLayer('l1', 'Ink', type);
        layer.gpuLayerContent = { ...createDefaultGPULayerContent(), shaderId, params: { cameraRoll: 90 }, musicMotion: { on: false, amount: 1 } };
        const plate = () => nativeGraphParamsForLayer(layer, 'forge').forge.inkPlate;
        expect(plate()).toMatchObject({ scene, cameraRoll: 90, energy: 0, hit: 0, tint: 0 });
        layer.gpuLayerContent.audioMotion = audioMotionFromDriven({ vxSwell: 0.9, vxPulse: 1 });
        expect(plate().energy).toBeGreaterThan(0);
        expect(plate().hit).toBeGreaterThan(0);
      }
    }
  });

  it('routes a saved Ink remix through the registry and native layer', async () => {
    const { refreshApparitionSystems, apparitionShaderId } = await import('./registry');
    const { isAudioMotionSpecter, layerMusicMotion, audioMotionFromDriven } = await import('$lib/audio/audioMotion');
    const { nativeGraphParamsForLayer } = await import('$lib/sync/native/graphs');
    const { createLayer, createDefaultGPULayerContent } = await import('../types');
    await refreshApparitionSystems();
    const shaderId = apparitionShaderId(ink.bundle!.manifest.id);
    expect(isAudioMotionSpecter(shaderId)).toBe(true);
    expect(layerMusicMotion({ shaderId })).toEqual({ on: true, amount: 0.85 });
    const layer = createLayer('skin', 'Remix', 'apparition');
    layer.gpuLayerContent = { ...createDefaultGPULayerContent(), shaderId, params: {},
      audioMotion: audioMotionFromDriven({ vxSwell: 0.9, vxPulse: 1 }) };
    const { inkPlate } = nativeGraphParamsForLayer(layer, 'forge').forge;
    expect(inkPlate.mask).toBe(0.71);
    expect(inkPlate.hit).toBeGreaterThan(0);
    expect(inkPlate.energy).toBeGreaterThan(0);
  });

  it('reaches the particle field producer end to end', async () => {
    const { refreshApparitionSystems, apparitionShaderId } = await import('./registry');
    const { isAudioMotionSpecter } = await import('$lib/audio/audioMotion');
    const { nativeGraphParamsForLayer } = await import('$lib/sync/native/graphs');
    await refreshApparitionSystems();
    const fieldId = apparitionShaderId(field.bundle!.manifest.id);
    const plainId = apparitionShaderId(plain.bundle!.manifest.id);

    // The layer panel offers Music motion only where something reads it.
    expect(isAudioMotionSpecter(fieldId)).toBe(true);
    expect(isAudioMotionSpecter(plainId)).toBe(false);

    const layer = (shaderId: string, on: boolean) => ({
      id: 'l1',
      type: 'gpu',
      gpuLayerContent: { shaderId, params: {}, musicMotion: { on, amount: 1 } },
    }) as any;
    const producer = (shaderId: string, on: boolean) =>
      ((nativeGraphParamsForLayer(layer(shaderId, on), 'forge') as any).forge.producers as Array<Record<string, any>>).find((p) => p.kind === 'particleField');

    expect(producer(fieldId, true)?.audioMotion).toMatchObject({ active: true });
    // Off: the field runs as authored.
    expect(producer(fieldId, false)?.audioMotion).toBeUndefined();
  });
});
