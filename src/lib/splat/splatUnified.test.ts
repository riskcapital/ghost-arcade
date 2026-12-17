import { describe, expect, it, vi } from 'vitest';
import { createLayer, type SplatContent } from '../types';
import { migrateSplatForgeMode, splatClassicOnlyReason, splatForgeParams, splatUses3D, splatUsesForge } from './splatForge';

const content = (extra: Record<string, unknown> = {}): SplatContent =>
  ({ ...createLayer('s', 'S', 'splat').splatContent!, filePath: '/scans/bust.ply', ...extra }) as SplatContent;
const splatOf = (c: SplatContent) => (splatForgeParams(c, '/scans/bust.ply').forge as any).producers.at(-1);

/**
 * One Splat layer, no Apparition switch: the 3D system draws it when one of
 * its 3D options is on, the point renderer otherwise; a saved switch opens
 * as the same picture.
 */
describe('unified splat layer', () => {
  it('a new layer is the point renderer; any 3D option hands it to Apparition', () => {
    expect(splatUses3D(content())).toBe(false);
    expect(splatUsesForge(content())).toBe(false);
    for (const on of [{ forgeRelight: 0.3 }, { forgeStage: true }, { forgeHaze: 0.02 }, { forgeFx: 'dust' }, { forgeImpulse: 0.5 }, { forgeAperture: 2.8 }]) {
      expect(splatUsesForge(content(on)), JSON.stringify(on)).toBe(true);
    }
  });

  it('a point-renderer-only effect keeps the point renderer', () => {
    expect(splatClassicOnlyReason(content({ colorEffectType: 'rainbow' }))).toBe('Color effects');
    expect(splatUsesForge(content({ forgeRelight: 1, colorEffectType: 'rainbow' }))).toBe(false);
  });

  it('without Apparition in the build, the point renderer draws everything', async () => {
    vi.stubEnv('VITE_APPARITION', '0');
    expect(splatUsesForge(content({ forgeRelight: 1 }))).toBe(false);
    vi.unstubAllEnvs();
    expect(splatUsesForge(content({ forgeRelight: 1 }))).toBe(true);
  });

  it('migrates the retired switch to the same picture', () => {
    const on = migrateSplatForgeMode(content({ forgeMode: true, forgeRelight: 0.4 }));
    expect('forgeMode' in on).toBe(false);
    expect(on).toMatchObject({ forgeRelight: 0.4, forgeStage: true, forgeHaze: 0.028, forgeAperture: 2.4 });
    expect(splatUsesForge(on)).toBe(true);
    // The scene the core gets is the one the switch made.
    expect(splatForgeParams(on, '/x.ply')).toEqual(splatForgeParams(content({ forgeMode: true, forgeRelight: 0.4 }), '/x.ply'));
    // Switched off: its leftover 3D settings stay off.
    const off = migrateSplatForgeMode(content({ forgeMode: false, forgeRelight: 0.4, forgeStage: true }));
    expect('forgeMode' in off).toBe(false);
    expect(splatUsesForge(off)).toBe(false);
    // Never saved with it: unchanged.
    const plain = content({ forgeRelight: 0.2 });
    expect(migrateSplatForgeMode(plain)).toBe(plain);
  });

  it('sends the point style and the point graph sprite size', () => {
    for (const style of ['points', 'gaussians', 'spheres', 'billboards', 'cubes']) {
      expect(splatOf(content({ renderMode: style })).style).toBe(style);
    }
    const s = splatOf(content({ pointSize: 4, sizeAttenuation: false }));
    expect(s.pointPx).toBe(12);
    expect(s.attenuate).toBe(false);
    expect(s.graphScale).toBeCloseTo(4 / 1.55);
  });

  it('without the stage the background stays see-through', () => {
    const off = (splatForgeParams(content(), '/x.ply').forge as any).optics;
    expect(off.cutout).toBeUndefined();
    expect(off.background.fill).toBe(0);
    // The BG colour at the layer's Background opacity still works without the stage.
    expect((splatForgeParams(content({ backgroundOpacity: 0.5 } as any), '/x.ply').forge as any).optics.background.fill).toBe(0.5);
    const staged = (splatForgeParams(content({ forgeStage: true }), '/x.ply').forge as any).optics;
    expect(staged.cutout).toBeUndefined();
    expect(staged.background).toBeUndefined();
  });
});
