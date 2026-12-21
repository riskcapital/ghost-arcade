// The rename to Apparition changed words only: saved shader ids, the native
// graph kind and the scene key must still resolve exactly as before.
import { describe, expect, it } from 'vitest';
import { APPARITION_CATEGORY, APPARITION_SHADER_IDS, UPGRADED_SPECTER_IDS, isApparitionShaderId } from './apparition';
import {
  GPU_SHADER_CATALOG,
  NATIVE_READY_GPU_SHADER_CATALOG,
  getShaderDef,
  isNativeReadyGpuShaderId,
} from '$lib/renderer/gpuShaderCatalog';
import { filterShaders, shaderCategories, shaderMeta } from '$lib/components/gpu/gpuShaderBrowser';

describe('Apparition 3D in the shader browser', () => {
  it('still resolves every saved forge-* shader id', () => {
    for (const id of APPARITION_SHADER_IDS) {
      const def = getShaderDef(id);
      expect(def, id).toBeDefined();
      expect(def!.category).toBe(APPARITION_CATEGORY);
      expect(def!.nativeOnly).toBe(true);
      expect(isNativeReadyGpuShaderId(id)).toBe(true);
      expect(isNativeReadyGpuShaderId(id.toUpperCase())).toBe(true);
      expect(isApparitionShaderId(` ${id} `)).toBe(true);
    }
  });

  // The engine's own systems, plus the GPU shader instruments rebuilt as
  // Specters on it (Planet first): those keep their old shader id so saved
  // projects open, but they are Apparition Specters now, listed only here.
  const SPECTER_TAB = [...APPARITION_SHADER_IDS, ...UPGRADED_SPECTER_IDS];
  it('lists exactly the engine systems and the rebuilt Specters under their own tab', () => {
    const apparition = GPU_SHADER_CATALOG.filter((s) => s.category === APPARITION_CATEGORY).map((s) => s.id);
    expect(new Set(apparition)).toEqual(new Set(SPECTER_TAB));
    expect(shaderCategories(NATIVE_READY_GPU_SHADER_CATALOG)).toContain(APPARITION_CATEGORY);
    const tab = filterShaders(NATIVE_READY_GPU_SHADER_CATALOG, { category: APPARITION_CATEGORY, query: '', starredOnly: false, starred: [] });
    expect(tab.map((s) => s.id).sort()).toEqual([...SPECTER_TAB].sort());
    expect(shaderMeta(getShaderDef('forge-mill')!)).toBe(APPARITION_CATEGORY);
    // Searching the brand finds the systems.
    expect(filterShaders(NATIVE_READY_GPU_SHADER_CATALOG, { category: 'all', query: 'apparition', starredOnly: false, starred: [] }).length)
      .toBe(SPECTER_TAB.length);
  });

  it('keeps no user-facing "Forge" in the systems\' names and descriptions', () => {
    for (const id of APPARITION_SHADER_IDS) {
      const def = getShaderDef(id)!;
      expect(`${def.label} ${def.description}`).not.toMatch(/\bForge\b/);
    }
    expect(isApparitionShaderId('planet')).toBe(false);
    expect(isApparitionShaderId(undefined)).toBe(false);
  });
});

describe('the shared Finish controls', async () => {
  const { apparitionFinish, apparitionOptics } = await import('./apparitionLook');
  const { millDef, millParams } = await import('./moltingMill');
  const { loomDef, loomParams } = await import('./cathedralLoom');

  it('makes the new finishes reversible and keeps transmitted light independent of coverage', () => {
    for (const finish of ['velvet', 'porcelain', 'wax', 'opal', 'wet-rock', 'mercury']) {
      expect(apparitionFinish({ finish, finishAmount: 0 })).toBeUndefined();
      const coat = apparitionFinish({ finish, finishAmount: 1, coatingColor: [255, 0, 0] });
      expect(coat).toMatchObject({ coverage: 1, coatTint: [expect.any(Number), 0, 0] });
    }
    expect(apparitionFinish({ finish: 'wet-rock', finishAmount: 1 })).toMatchObject({ coatGlaze: 0.94, microPattern: 'stone' });
    expect(apparitionFinish({ finish: 'mercury', finishAmount: 1 })).toMatchObject({ coatMetal: 1, microPattern: 'liquid' });
    expect(apparitionFinish({ finish: 'wax', lightReach: 1 })?.attenuation).toBe(3.5);
    expect(apparitionFinish({ finish: 'wax', lightReach: 0 })?.attenuation).toBe(14);
  });

  it('keeps a saved project\'s surfaces and turns on TAA and reflections', () => {
    // A layer saved before these controls existed has none of their keys.
    expect(apparitionOptics({})).toEqual({ taa: true, ssr: 1, caustics: 'off', causticStrength: 1 });
    expect(apparitionFinish({})).toBeUndefined();
    const scene = loomParams({ speed: 1 }).forge;
    expect(scene.optics).toMatchObject({ taa: true, ssr: 1 });
    // Molting Mill keeps its look: TAA and reflections stay off until asked for.
    expect(millParams({}).forge.optics).toMatchObject({ taa: false, ssr: 0 });
    expect(millParams({ taa: true }).forge.optics).toMatchObject({ taa: true });
    expect((millDef.paramSchema.find((c) => c.key === 'taa') as { default?: unknown } | undefined)?.default).toBe(false);
    expect('finish' in scene && scene.finish).toBeFalsy();
  });

  it('turns each finish into the engine\'s material keys', () => {
    expect(apparitionFinish({ finish: 'brushed', finishAmount: 1 })).toMatchObject({ anisotropy: 0.75, microPattern: 'brushed' });
    expect(apparitionFinish({ finish: 'iridescent', finishAmount: 0.5 })).toMatchObject({ iridescence: 0.5 });
    expect(apparitionFinish({ finish: 'hammered', finishAmount: 9 })).toMatchObject({ microStrength: 1 });
    expect(apparitionOptics({ taa: false, reflections: -3, caustics: 'auto' })).toMatchObject({ taa: false, ssr: 0, caustics: 'auto' });
    expect(apparitionOptics({ taa: false, renderScale: '0.67' })).toMatchObject({ taa: true, renderScale: 0.67 });
    expect(loomParams({ finish: 'turned' }).forge.finish).toMatchObject({ anisotropyRotation: 90 });
  });

  it('offers the controls on the kinetic systems', () => {
    for (const def of [millDef, loomDef]) {
      expect(def.paramSchema.map((c) => c.key)).toEqual(expect.arrayContaining(['taa', 'reflections', 'finish', 'finishAmount']));
    }
  });
});

describe('live gobos', async () => {
  const { goboControls, withGobos, MAX_GOBOS } = await import('./forgeGobo');
  const { loomDef, loomParams } = await import('./cathedralLoom');

  it('leaves a scene without gobos exactly as saved', () => {
    const lights = [{ position: [0, 1, 0] }, { position: [1, 1, 0] }];
    expect(withGobos({}, lights)).toEqual(lights);
    expect(loomParams({}).forge.lights.some((l: Record<string, unknown>) => 'goboSource' in l)).toBe(false);
  });

  it('projects each picked layer through its spot, up to four', () => {
    const lights = Array.from({ length: 6 }, (_, i) => ({ i }));
    const p: Record<string, unknown> = { goboStrength: 0.4 };
    for (let i = 0; i < 6; i++) p[`gobo${i}`] = `layer-${i}`;
    const out = withGobos(p, lights) as Record<string, unknown>[];
    expect(out.filter((l) => l.goboSource).length).toBe(MAX_GOBOS);
    expect(out[0]).toMatchObject({ goboSource: 'layer-frame:layer-0', goboAmount: 0.4 });
    expect(loomParams({ gobo1: 'video' }).forge.lights[1]).toMatchObject({ goboSource: 'layer-frame:video', goboAmount: 1 });
  });

  it('offers a picker per spot in the Lighting group', () => {
    const controls = goboControls(['Lamp', 'Cool key', 'Warm key']);
    expect(controls.filter((c) => c.kind === 'layer').map((c) => c.label)).toEqual(['Gobo · Lamp', 'Gobo · Cool key', 'Gobo · Warm key']);
    expect(loomDef.paramSchema.some((c) => c.key === 'gobo0' && c.group === 'Lighting')).toBe(true);
  });
});
