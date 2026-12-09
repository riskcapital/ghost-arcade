import { describe, expect, it } from 'vitest';
import { FORGE_MATTER_PRESETS, forgeMatterParams, forgeMatterParamSchema } from './forgeMatter';
import { getShaderDef, isNativeReadyGpuShaderId, NATIVE_READY_GPU_SHADER_CATALOG } from '$lib/renderer/gpuShaderCatalog';

describe('Glass & Liquid (forge-matter)', () => {
  it('is a native-only GPU layer in the native picker with its Matter controls', () => {
    const def = getShaderDef('forge-matter');
    expect(def?.nativeOnly).toBe(true);
    expect(isNativeReadyGpuShaderId('forge-matter')).toBe(true);
    expect(NATIVE_READY_GPU_SHADER_CATALOG.some((d) => d.id === 'forge-matter')).toBe(true);
    expect(def?.defaultParams).toMatchObject({ preset: 'morph-glass', material: 'auto', viscosity: 1, pour: 1, morphSpeed: 1, impulse: 0 });
    expect(forgeMatterParamSchema.filter((p) => p.kind === 'slider').map((p) => p.key)).toEqual(['viscosity', 'pour', 'morphSpeed', 'impulse', 'exposure']);
  });

  it('offers glass only, and still builds every preset (liquids for older projects) with one matter producer', () => {
    expect(FORGE_MATTER_PRESETS.map((p) => p.value)).toEqual(['morph-glass', 'gyroid-glass']);
    for (const value of [...FORGE_MATTER_PRESETS.map((p) => p.value), 'gold-pour' as const, 'viscous-ink' as const, 'gold-over-glass' as const]) {
      const { forge } = forgeMatterParams({ preset: value }) as any;
      expect(forge.lights.length).toBeGreaterThan(0);
      expect(forge.environment.sun).toHaveLength(4);
      const matter = forge.producers.filter((p: any) => p.kind === 'matter');
      expect(matter).toEqual([{ kind: 'matter', preset: value, material: 'auto', viscosity: 1, pour: 1, morphSpeed: 1, impulse: 0 }]);
    }
    // Metal reflects a dark studio, glass a dusk sky.
    expect((forgeMatterParams({ preset: 'gold-pour' }).forge as any).environment.kind).toBe('studio');
    expect((forgeMatterParams({ preset: 'gyroid-glass' }).forge as any).environment.kind).toBe('dusk');
  });

  it('clamps and falls back', () => {
    const { forge } = forgeMatterParams({ preset: 'nope', material: 'lava', viscosity: 99, pour: -1, impulse: '0.5', exposure: 2 }) as any;
    expect(forge.producers.at(-1)).toMatchObject({ preset: 'morph-glass', material: 'auto', viscosity: 4, pour: 0, impulse: 0.5 });
    expect(forge.optics.exposure).toBeCloseTo(2.6, 5);
  });
});
