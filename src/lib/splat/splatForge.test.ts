import { describe, expect, it } from 'vitest';
import { createLayer, type SplatContent } from '../types';
import { discoverKeyframeableParams } from '../keyframes/paramDiscovery';
import { SPLAT_FORGE_DEFAULTS, SPLAT_FORGE_PARAMS, liveShatterBrush, splatForgeParams, splatForgeValue } from './splatForge';
import { SPLAT_AUTOMATABLE_PARAM_MAP } from './splatParamSchema';
import { splatForgeLayerPath } from '../sync/native/media';

const content = (extra: Partial<SplatContent> = {}): SplatContent =>
  ({ ...createLayer('s', 'S', 'splat').splatContent!, filePath: '/scans/bust.ply', ...extra });

const scene = (c: SplatContent) => splatForgeParams(c, '/scans/bust.ply').forge as any;

describe('splat Forge mode', () => {
  it('defaults to the approved stills: stage, key + rim + two beams, the look and framing', () => {
    const forge = scene(content());
    expect(forge.lights).toHaveLength(4);
    expect(forge.producers.map((p: any) => p.kind)).toEqual(['primitive', 'primitive', 'primitive', 'splat']);
    const splat = forge.producers[3];
    expect(splat).toMatchObject({ path: '/scans/bust.ply', relight: 1, roughness: 0.38, specular: 0.6, subsurface: 0.45, bakedGain: 0.9, shardSize: 0.06, bar: 2, impulse: 0, spin: 0 });
    expect(splat.position[1]).toBeCloseTo(1.68);
    expect(splat.scale[0]).toBeCloseTo(1.55);
    // Distance 5 / FOV 60 (the splat defaults) = the stills' 4.3 m at 50 mm.
    expect(forge.camera.focalLength).toBeCloseTo(50, 5);
    expect(forge.camera.focusDistance).toBeCloseTo(4.3, 5);
    expect(forge.fog.density).toBeCloseTo(0.028);
    expect(forge.optics.exposure).toBeCloseTo(1.1);
  });

  it('follows the layer: transform, orbit, density, stage and beams', () => {
    const forge = scene(content({
      positionX: 0.5, rotationY: 90, scaleUniform: 2, cameraOrbitY: 90, pointDensity: 0.25, sourcePointCount: 800_000,
      autoRotate: true, autoRotateSpeed: 45, forgeStage: false, forgeBeams: 0, forgeImpulse: 0.7, forgeShardSpin: 5,
    }));
    expect(forge.lights).toHaveLength(2);
    expect(forge.producers).toHaveLength(1);
    const splat = forge.producers[0];
    expect(splat.position[0]).toBeCloseTo(0.5);
    expect(splat.rotationY).toBeCloseTo(Math.PI / 2);
    expect(splat.scale[0]).toBeCloseTo(3.1);
    expect(splat.maxSplats).toBe(200_000);
    expect(splat.spin).toBeCloseTo(Math.PI / 4);
    // Shard tumble has its own key: `spin` is the turntable.
    expect(splat.shardSpin).toBe(5);
    expect(splat.impulse).toBe(0.7);
    expect(forge.camera.position[0]).toBeCloseTo(4.3, 4);
  });

  it('every Forge control is a numeric splat param with its default as fallback', () => {
    for (const param of SPLAT_FORGE_PARAMS) {
      expect(SPLAT_AUTOMATABLE_PARAM_MAP.get(param.key)).toBe(param);
      expect(param.fallback).toBe(SPLAT_FORGE_DEFAULTS[param.key as keyof typeof SPLAT_FORGE_DEFAULTS]);
      expect(param.fallback!).toBeGreaterThanOrEqual(param.min);
      expect(param.fallback!).toBeLessThanOrEqual(param.max);
    }
    expect(splatForgeValue(content(), 'forgeRelight')).toBe(1);
    expect(splatForgeValue(content({ forgeRelight: 0.25 }), 'forgeRelight')).toBe(0.25);
  });

  it('offers its controls to the Layer panel, keyframes and the bus only in Forge mode', () => {
    const layer = createLayer('s', 'S', 'splat');
    expect(discoverKeyframeableParams(layer).some((p) => p.key.startsWith('splat:forge'))).toBe(false);
    layer.splatContent = { ...layer.splatContent!, forgeMode: true };
    const forge = discoverKeyframeableParams(layer).filter((p) => p.group === 'Splat · Apparition');
    expect(forge.map((p) => p.key)).toContain('splat:forgeImpulse');
    expect(forge.find((p) => p.key === 'splat:forgeRelight')?.defaultValue).toBe(1);
  });

  it('hands the core the file’s own path, never a blob', () => {
    expect(splatForgeLayerPath({ filePath: 'ghost-asset://localhost/Users/me/a%20b.ply' })).toBe('/Users/me/a b.ply');
    expect(splatForgeLayerPath({ filePath: 'blob:abc', _assetRef: { originalPath: '/Users/me/scan.splat' } as any })).toBe('/Users/me/scan.splat');
    expect(splatForgeLayerPath({ filePath: 'blob:abc' })).toBeNull();
    expect(splatForgeLayerPath({ filePath: 'https://example.com/a.ply' })).toBeNull();
  });

  it('turns a Pencil touch with the shatter tool into a brush on the subject', () => {
    const live = (tool: string, x: number, y: number, force: number) => ({ emitters: [{ x, y, z: 0, vx: 0, vy: 0, force, color: null }], wind: null, tool }) as any;
    const eye: [number, number, number] = [0, 1.62, 4.3];
    const centre = liveShatterBrush(live('shatter', 0, 0, 1), eye, [0, 1.62, 0], 60)!;
    expect(centre.brush.slice(0, 3).map((v) => +v.toFixed(5))).toEqual([0, 1.62, 0]);
    expect(centre.brush[3]).toBeCloseTo(0.4);
    // Right and up on the screen are right and up on the subject's plane.
    const corner = liveShatterBrush(live('shatter', 1, 1, 0.2), eye, [0, 1.62, 0], 60)!;
    expect(corner.brush[0]).toBeGreaterThan(2);
    expect(corner.brush[1]).toBeGreaterThan(3);
    expect(corner.brushAmount).toBeLessThan(centre.brushAmount);
    expect(liveShatterBrush(live('spotlight', 0, 0, 1), eye, [0, 1.62, 0], 60)).toBeNull();
    const params = splatForgeParams({ forgeMode: true } as any, '/scans/bust.ply', live('shatter', 0, 0, 1)) as any;
    expect(params.forge.producers.at(-1).brush).toHaveLength(4);
    expect((splatForgeParams({ forgeMode: true } as any, '/scans/bust.ply') as any).forge.producers.at(-1).brush).toBeUndefined();
  });
});
