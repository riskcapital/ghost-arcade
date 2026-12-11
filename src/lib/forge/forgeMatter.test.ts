import { describe, expect, it } from 'vitest';
import { FORGE_MATTER_PRESETS, forgeLayerBelow, forgeMatterParams, forgeMatterParamSchema, liveSwarmFields } from './forgeMatter';
import type { Layer } from '$lib/types';
import { getShaderDef, isNativeReadyGpuShaderId, NATIVE_READY_GPU_SHADER_CATALOG } from '$lib/renderer/gpuShaderCatalog';

describe('Glass & Liquid (forge-matter)', () => {
  it('is a native-only GPU layer in the native picker with its Matter controls', () => {
    const def = getShaderDef('forge-matter');
    expect(def?.nativeOnly).toBe(true);
    expect(isNativeReadyGpuShaderId('forge-matter')).toBe(true);
    expect(NATIVE_READY_GPU_SHADER_CATALOG.some((d) => d.id === 'forge-matter')).toBe(true);
    expect(def?.defaultParams).toMatchObject({ preset: 'morph-glass', material: 'auto', viscosity: 1, pour: 1, morphSpeed: 1, impulse: 0 });
    expect(forgeMatterParamSchema.filter((p) => p.kind === 'slider').map((p) => p.key)).toEqual([
      'size', 'deform', 'detail', 'drift', 'goo', 'twist', 'offsetX', 'offsetY', 'ior', 'dispersion', 'frost', 'tintAmount',
      'pourWidth', 'modelSize', 'modelX', 'modelHeight', 'modelZ', 'modelTurn', 'modelTilt', 'modelRoll', 'modelSpin',
      'logoDepth', 'logoBevel', 'amount', 'pourX', 'pourZ', 'clarity', 'viscosity', 'pour',
      'morphSpeed', 'impulse', 'dust', 'exposure',
    ]);
  });

  it('offers glass only, and still builds every preset (liquids for older projects) with one matter producer', () => {
    expect(FORGE_MATTER_PRESETS.map((p) => p.value)).toEqual(['morph-glass', 'gyroid-glass']);
    for (const value of [...FORGE_MATTER_PRESETS.map((p) => p.value), 'gold-pour' as const, 'viscous-ink' as const, 'gold-over-glass' as const]) {
      const { forge } = forgeMatterParams({ preset: value }) as any;
      const glass = value === 'morph-glass' || value === 'gyroid-glass';
      // Glass plays over the layer below or the light sphere: no studio lamps.
      if (!glass) expect(forge.lights.length).toBeGreaterThan(0);
      expect(forge.environment.sun).toHaveLength(4);
      const matter = forge.producers.filter((p: any) => p.kind === 'matter');
      expect(matter).toHaveLength(1);
      expect(matter[0]).toMatchObject({ kind: 'matter', preset: value, material: 'auto', viscosity: 1, pour: 1, morphSpeed: 1, impulse: 0 });
      // Both glass presets take the shape, glass and backdrop controls.
      expect('size' in matter[0]).toBe(glass);
    }
    // Metal reflects a dark studio, glass a dusk sky.
    expect((forgeMatterParams({ preset: 'gold-pour' }).forge as any).environment.kind).toBe('studio');
    expect((forgeMatterParams({ preset: 'gyroid-glass' }).forge as any).environment.kind).toBe('dusk');
    expect((forgeMatterParams({ preset: 'viscous-ink' }).forge as any).producers[0].kind).toBe('primitive');
  });

  it('clamps and falls back', () => {
    const { forge } = forgeMatterParams({ preset: 'nope', material: 'lava', viscosity: 99, pour: -1, impulse: '0.5', exposure: 2 }) as any;
    expect(forge.producers.at(-1)).toMatchObject({ preset: 'morph-glass', material: 'auto', viscosity: 4, pour: 0, impulse: 0.5 });
    expect(forge.optics.exposure).toBeCloseTo(2, 5);
  });

  it('puts the morphing glass over the layer below, with its shape controls', () => {
    const { forge } = forgeMatterParams({ preset: 'morph-glass', size: 9, deform: 0.8, tint: [255, 0, 0] }, 'video-1') as any;
    expect(forge.backdropSource).toBe('layer-frame:video-1');
    expect(forge.lights).toEqual([]);
    expect(forge.producers).toHaveLength(1);
    expect(forge.producers[0]).toMatchObject({ kind: 'matter', backdrop: 'layer', size: 3, deform: 0.8, tint: [1, 0, 0], tintAmount: 0 });
    // The light sphere, or nothing below: the sphere, still no room.
    for (const [params, below] of [[{ backdrop: 'space' }, 'video-1'], [{ backdrop: 'studio' }, 'video-1'], [{}, null]] as const) {
      const space = forgeMatterParams(params, below).forge as any;
      expect(space.backdropSource).toBeUndefined();
      expect(space.producers).toHaveLength(1);
      expect(space.producers[0].backdrop).toBe('space');
      expect(space.lights).toEqual([]);
    }
  });

  it('puts the gyroid glass over the layer below too, with the same controls', () => {
    const { forge } = forgeMatterParams({ preset: 'gyroid-glass', size: 1.4, twist: 2 }, 'video-1') as any;
    expect(forge.backdropSource).toBe('layer-frame:video-1');
    expect(forge.lights).toEqual([]);
    expect(forge.producers).toHaveLength(1);
    expect(forge.producers[0]).toMatchObject({ kind: 'matter', preset: 'gyroid-glass', backdrop: 'layer', size: 1.4, twist: 2 });
    const sphere = forgeMatterParams({ preset: 'gyroid-glass', backdrop: 'space' }, 'video-1').forge as any;
    expect(sphere.backdropSource).toBeUndefined();
    expect(sphere.producers[0].backdrop).toBe('space');
    // The shape and glass controls show for both glass presets.
    const size = forgeMatterParamSchema.find((p) => p.key === 'size')!;
    expect(size.showWhen).toEqual({ preset: ['morph-glass', 'gyroid-glass'] });
  });

  it('finds the next visible layer under a layer', () => {
    const l = (id: string, extra: Partial<Layer> = {}) => ({ id, type: 'media', visible: true, ...extra }) as Layer;
    const stack = [l('top'), l('glass'), l('hidden', { visible: false }), l('mask', { type: 'mask' } as Partial<Layer>), l('video')];
    expect(forgeLayerBelow('glass', stack)).toBe('video');
    expect(forgeLayerBelow('video', stack)).toBeNull();
    expect(forgeLayerBelow('glass', undefined)).toBeNull();
  });

  it('pours the ink over a picked 3D model layer', () => {
    const statue = { id: 'statue', type: 'model3d', visible: true, model3dContent: { modelData: 'blob:x' } } as unknown as Layer;
    const { forge } = forgeMatterParams({ preset: 'viscous-ink', pourOver: 'statue', modelSize: 1, modelSpin: 0.5 }, null, [statue]) as any;
    const model = forge.producers.find((p: any) => p.kind === 'model');
    expect(model).toMatchObject({ sourceId: 'gpu:statue:model3d', scale: [0.3, 0.3, 0.3], spin: 0.5 });
    expect(forge.producers.at(-1)).toMatchObject({ kind: 'matter', preset: 'viscous-ink', collider: 'gpu:statue:model3d' });
    // Missing, not a model, or the glass: the preset's own form.
    for (const [params, layers] of [[{ preset: 'viscous-ink', pourOver: 'gone' }, [statue]], [{ preset: 'morph-glass', pourOver: 'statue' }, [statue]]] as const) {
      const f = forgeMatterParams(params, null, layers).forge as any;
      expect(f.producers.some((p: any) => p.kind === 'model')).toBe(false);
      expect(f.producers.at(-1).collider).toBeUndefined();
    }
  });

  it('pours over a flat layer as a bevelled slab built from its frame', () => {
    const pourOver = forgeMatterParamSchema.find((p) => p.key === 'pourOver') as any;
    expect(pourOver.layerTypes).toEqual(['model3d', 'svg', 'text', 'media']);
    for (const type of ['text', 'svg', 'media']) {
      const mark = { id: 'mark', type, visible: false } as unknown as Layer;
      const { forge } = forgeMatterParams({ preset: 'viscous-ink', pourOver: 'mark', logoDepth: 9, logoBevel: 0.02, modelHeight: 0.2, modelTurn: 90 }, null, [mark]) as any;
      expect(forge.logoSource).toBe('layer-frame:mark');
      expect(forge.producers.some((p: any) => p.kind === 'model')).toBe(false);
      const matter = forge.producers.at(-1);
      expect(matter).toMatchObject({ collider: 'logo:mark', logo: { size: 1.2, depth: 0.6, bevel: 0.02 } });
      expect(matter.logo.height).toBeCloseTo(1.0);
      expect(matter.logo.turn).toBeCloseTo(Math.PI / 2);
    }
  });

  it('fills a model (held still) or a flat shape', () => {
    const statue = { id: 'statue', type: 'model3d', visible: true, model3dContent: { modelData: 'blob:x' } } as unknown as Layer;
    const filled = forgeMatterParams({ preset: 'viscous-ink', pourOver: 'statue', pourMode: 'fill', modelSpin: 0.8 }, null, [statue]).forge as any;
    expect(filled.producers.at(-1).fill).toBe(true);
    expect(filled.producers.find((p: any) => p.kind === 'model').spin).toBe(0);
    const poured = forgeMatterParams({ preset: 'viscous-ink', pourOver: 'statue', modelSpin: 0.8 }, null, [statue]).forge as any;
    expect(poured.producers.at(-1).fill).toBeUndefined();
    expect(poured.producers.find((p: any) => p.kind === 'model').spin).toBe(0.8);
    const mark = { id: 'mark', type: 'text', visible: false } as unknown as Layer;
    const logo = forgeMatterParams({ preset: 'viscous-ink', pourOver: 'mark', pourMode: 'fill', walls: 'hidden', liquidStyle: 'water', modelX: 0.3 }, null, [mark]).forge as any;
    expect(logo.producers.at(-1)).toMatchObject({ fill: true, walls: 'hidden', style: 'water', logo: { x: 0.3, z: 0 } });
  });

  it('shows each control only where it applies', () => {
    const shown = (key: string) => forgeMatterParamSchema.find((p) => p.key === key)!.showWhen as Record<string, unknown>;
    // Logo controls for a flat layer, model controls for a model.
    expect(shown('logoDepth')['pourOver@type']).toEqual(['svg', 'text', 'media']);
    expect(shown('modelLook')['pourOver@type']).toBe('model3d');
    expect(shown('modelTilt')['pourOver@type']).toBe('model3d');
    expect(shown('walls').pourMode).toBe('fill');
    expect(shown('pourX').pourMode).toBe('over');
  });

  it('never shows the layer it pours over as the picture behind', () => {
    const mark = { id: 'mark', type: 'text', visible: false } as unknown as Layer;
    const over = forgeMatterParams({ preset: 'viscous-ink', pourOver: 'mark' }, 'mark', [mark]).forge as any;
    expect(over.backdropSource).toBeUndefined();
    expect(over.producers.at(-1).backdrop).toBe('black');
    const other = forgeMatterParams({ preset: 'viscous-ink', pourOver: 'mark' }, 'clip', [mark]).forge as any;
    expect(other.backdropSource).toBe('layer-frame:clip');
    expect(other.producers.at(-1).backdrop).toBe('layer');
  });

  it('adds millions of grains of dust that a linked iPad conducts', () => {
    expect((forgeMatterParams({}) as any).forge.producers.some((p: any) => p.kind === 'particles')).toBe(false);
    const finger = (x: number, y: number, force: number) => ({ x, y, z: 0, vx: 0, vy: 0, force, color: null });
    const live = (tool: string, shake = 0) => ({ emitters: [finger(0, 0, 1), finger(1, 1, 0), finger(0, 0, 0), finger(0, 0, 0), finger(0, 0, 0)], wind: null, tool, shake }) as any;
    const { forge } = forgeMatterParams({ dust: 2.5 }, null, null, live('vortex', 0.9)) as any;
    const dust = forge.producers.at(-1);
    expect(dust).toMatchObject({ kind: 'particles', count: 2_500_000, swirl: true, shake: 0.9 });
    expect(dust.forces).toHaveLength(4);
    expect(dust.forces[1].position).toEqual([2.2, 2, 0.2]);
    expect(forge.producers.find((p: any) => p.kind === 'matter').forces).toHaveLength(4);
    expect((forgeMatterParams({ dust: 99 }) as any).forge.producers.at(-1).count).toBe(4_000_000);
    // Push pushes; Pour leaves the dust alone but a shake still bursts it.
    expect((liveSwarmFields(live('sculpt')).forces as any[])[0].strength).toBeLessThan(0);
    expect(liveSwarmFields(live('pour', 1))).toEqual({ shake: 1 });
    expect(liveSwarmFields(null)).toEqual({});
  });
});
