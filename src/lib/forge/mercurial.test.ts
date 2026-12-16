import { describe, expect, it } from 'vitest';
import { mercurialDef, mercurialParams } from './mercurial';
import { getShaderDef, isNativeReadyGpuShaderId } from '$lib/renderer/gpuShaderCatalog';

describe('Mercurial Apparition world', () => {
  it('registers in the Apparition 3D native catalog without user-facing Forge wording', () => {
    expect(getShaderDef('forge-mercurial')).toBe(mercurialDef);
    expect(isNativeReadyGpuShaderId('forge-mercurial')).toBe(true);
    expect(`${mercurialDef.label} ${mercurialDef.description}`).not.toMatch(/\bForge\b/);
  });

  it('decouples travel speed from life speed and forwards species, flight mode, and optics', () => {
    const { forge } = mercurialParams({
      species: 'pilgrim',
      travelSpeed: 0,
      lifeSpeed: 1.8,
      flightMode: 'recall',
      recallSlot: '2',
      renderScale: '0.75',
      finish: 'mercury',
      finishAmount: 1,
    });
    expect(forge.producers[0]).toMatchObject({
      kind: 'mercurial',
      species: 'pilgrim',
      travelSpeed: 0,
      lifeSpeed: 1.8,
      flightMode: 'recall',
      recallSlot: 2,
    });
    expect(forge.optics).toMatchObject({ taa: true, renderScale: 0.75 });
    expect(forge.finish).toMatchObject({ coatMetal: 1, microPattern: 'liquid' });
  });
});

it('builds a lit pelagic volume and can drop both auxiliary passes', () => {
  const { forge } = mercurialParams();
  expect(forge.producers.map((p: any) => p.kind)).toEqual(['mercurial', 'particles', 'splat']);
  expect(forge.lights.every((l: any) => l.angle > 0.5)).toBe(true);
  expect(mercurialParams({ grains: 0, spores: 0, smokeEnabled: true }).forge).toMatchObject({
    producers: [{ kind: 'mercurial' }], smoke: { density: 0.75 },
  });
});
