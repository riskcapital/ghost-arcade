import { describe, expect, it } from 'vitest';
import { withAudioMotion, audioMotionFromDriven, AUDIO_MOTION_SPECTERS } from '../audio/audioMotion';
import { mercurialDef, mercurialParams, mercurialLooks } from './mercurial';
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

it('starts in forward flight with a new sector every 44 metres and adjustable optics', () => {
  const world = mercurialParams().forge.producers[0];
  expect(world).toMatchObject({ flightMode: 'spline', loopPeriod: 0, water: 1 });
  expect(world.travelSpeed).toBeGreaterThan(0);
  expect(mercurialParams({ crystals: 0, water: 0, fusion: 0, glassShare: 1, mirrors: 500 }).forge.producers[0])
    .toMatchObject({ crystals: 0, water: 0, fusion: 0, glassShare: 1, mirrors: 128 });
});

it('ships two linked looks per world and clamps performance controls', () => {
  const looks = mercurialLooks.slice(0, 4).map(look => mercurialParams(look.params).forge.producers[0]);
  expect(looks.map(s => s.space)).toEqual([false, false, true, true]);
  expect(new Set(looks.map(s => s.hue)).size).toBe(4);
  expect(looks.every(s => s.nodes > 0 && s.audioDrive > 0)).toBe(true);
  const { forge } = mercurialParams({ hue: 180, nodes: 9000, reach: -5, shadow: 0, release: 0, audioDrive: 0 });
  expect(forge.producers[0]).toMatchObject({ hue: 0.5, nodes: 1536, reach: 0.2, release: 0.08, audioDrive: 0 });
  expect(forge.lights.every((l: any) => !l.shadow)).toBe(true);
});

it('routes a Music Motion voice to the world without modifying its shared auxiliary passes', () => {
  expect(AUDIO_MOTION_SPECTERS.has(mercurialDef.id)).toBe(true);
  const base = mercurialParams();
  const { forge } = withAudioMotion(base, audioMotionFromDriven({ vxPulse: 0.75, vxSwell: 0.4 }));
  expect(forge.producers[0].audioMotion).toMatchObject({ active: true, pulse: 0.75, swell: 0.4 });
  expect(forge.producers[1]).toBe(base.forge.producers[1]);
  expect(base.forge.producers[0].audioMotion).toBeUndefined();
});

it('keeps the garden opt-in and allows plant-only scenes and uniform sizing', () => {
  const original = mercurialParams({ plants: 33 }).forge.producers[0];
  expect(original.plants).toBe(0);
  const scene = mercurialParams({ garden: true, medusae: 0, plants: 999, plantHeight: 1.8,
    plantGlow: 0.7, scaleVariety: 0, headVariety: 0, tendrilFlow: 0 }).forge.producers[0];
  expect(scene).toMatchObject({ plants: 64, medusae: 0, plantHeight: 1.8, plantGlow: 0.7,
    scaleVariety: 0, headVariety: 0, tendrilFlow: 0 });
});

it('switches between a rooted garden and a free-floating alien swarm', () => {
  const preset = (id: string) => mercurialParams(mercurialLooks.find(look => look.id === id)!.params).forge.producers[0];
  expect(preset('mercurial-garden')).toMatchObject({ plants: 62, space: false });
  const alien = preset('mercurial-xeno');
  expect(alien).toMatchObject({ space: true, plants: 0 });
  expect(Math.min(alien.crystals, alien.medusae, alien.rays)).toBeGreaterThan(0);
});
