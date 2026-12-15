import { describe, expect, it } from 'vitest';
import { surfaceParams, type SurfaceDefaults } from './forgeSurface';
import { millParams } from './moltingMill';

const own: SurfaceDefaults = { color: [140, 145, 149], metal: 1, rough: 0.145, glaze: 0.38 };

describe('surface finish on the kinetic scenes', () => {
  it('sends nothing while the finish is the scene’s own, so its own controls keep working', () => {
    expect(surfaceParams({}, own)).toEqual({});
    expect(surfaceParams({ surfaceColor: [140, 145, 149], surfaceMetal: 1, surfaceRough: 0.145, surfaceGlaze: 0.38 }, own)).toEqual({});
  });

  it('sends what changed, the color in linear light', () => {
    const out = surfaceParams({ surfaceColor: [255, 0, 128], surfaceRough: 0.9 }, own);
    expect(out.surfaceColor?.[0]).toBeCloseTo(1);
    expect(out.surfaceColor?.[1]).toBe(0);
    expect(out.surfaceColor?.[2]).toBeCloseTo(Math.pow(128 / 255, 2.2));
    expect(out).toMatchObject({ surfaceRough: 0.9 });
    expect(out).not.toHaveProperty('surfaceMetal');
  });
});

describe('Molting Mill strands and core', () => {
  const mill = (p: Record<string, unknown>) => millParams(p).forge.producers[1] as Record<string, unknown>;

  it('turns the foil or the tendrils fully off and stretches the strands', () => {
    expect(mill({ foil: 0, thickness: 0 })).toMatchObject({ foil: 0, thickness: 0 });
    expect(mill({ length: 3 })).toMatchObject({ length: 3 });
    expect(mill({ length: 0 })).toMatchObject({ length: 0.1 });
  });

  it('sizes the core and roots the strands on it, except on the original glass', () => {
    const p = millParams({ core: 'blobs', coreSize: 1.4 }).forge.producers;
    expect(p[0]).toMatchObject({ coreScale: 1.4 });
    expect(p[1]).toMatchObject({ coreScale: 1.4 });
    expect(millParams({ core: 'still', coreSize: 1.4 }).forge.producers[1]).toMatchObject({ coreScale: 1 });
  });
});
