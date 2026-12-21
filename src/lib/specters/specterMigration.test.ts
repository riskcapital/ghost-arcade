import { describe, expect, it } from 'vitest';
import { migrateGpuSpecterLayer } from './specterMigration';
import { specterClip, specterGroup, specterCatalog } from './specters';

describe('GPU shaders that became Specters', () => {
  it('moves an old Planet GPU layer onto Apparition 3D once, and nothing else', () => {
    const old = { id: 'a', type: 'gpu', gpuLayerContent: { shaderId: 'planet', params: { planet: 'saturn' } } };
    const moved = migrateGpuSpecterLayer(old);
    expect(moved).toMatchObject({ id: 'a', type: 'apparition', gpuLayerContent: { shaderId: 'planet', params: { planet: 'saturn' }, specterVersion: 1 } });
    expect(old.type).toBe('gpu');
    expect(migrateGpuSpecterLayer(moved)).toBe(moved);
    const smoke = { id: 'b', type: 'gpu', gpuLayerContent: { shaderId: 'smoke-riders', params: {} } };
    expect(migrateGpuSpecterLayer(smoke)).toBe(smoke);
    const media = { id: 'c', type: 'media', gpuLayerContent: null };
    expect(migrateGpuSpecterLayer(media)).toBe(media);
  });

  it('moves an old Volumetric Nodes GPU layer the same way', () => {
    const old = { id: 'n', type: 'gpu', gpuLayerContent: { shaderId: 'volumetric-balls', params: { layout: 'lattice', marchSteps: 96 } } };
    const moved = migrateGpuSpecterLayer(old);
    expect(moved).toMatchObject({ type: 'apparition', gpuLayerContent: { shaderId: 'volumetric-balls', params: { layout: 'lattice', marchSteps: 96 }, specterVersion: 1 } });
    expect(migrateGpuSpecterLayer(moved)).toBe(moved);
    expect(specterGroup('volumetric-balls')).toBe('apparition');
    expect(specterCatalog().filter((s) => s.id === 'volumetric-balls')).toHaveLength(1);
    expect(specterClip({ shaderId: 'volumetric-balls', lookId: 'neural-bloom' }).gpuLayerContent?.params?.lanternShare).toBe(0.45);
  });

  it('moves old Particle Field, Gravity Wells and Ink Cloud GPU layers the same way', () => {
    for (const [id, params, look, key, value] of [
      ['particle-field', { mode: 'swarm', particleCount: 9000 }, 'spiral-galaxy', 'galaxyArms', 3],
      ['gravity-wells', { gravityWells: 2, burstDecay: 6 }, 'event-horizon', 'gravityWells', 1],
      ['ink-cloud', { emitterCount: 6, vortexEnabled: true }, 'sumi', 'buoyancy', -0.16],
      ['smoke-3d', { emitterCount: 2, gridSize: '64' }, 'incense', 'spawnY', -0.75],
      ['flythrough', { topology: 'points', slabCount: 7 }, 'warp-drive', 'flySpeed', 2.6],
    ] as const) {
      const old = { id: 'f', type: 'gpu', gpuLayerContent: { shaderId: id, params } };
      const moved = migrateGpuSpecterLayer(old);
      expect(moved).toMatchObject({ type: 'apparition', gpuLayerContent: { shaderId: id, params, specterVersion: 1 } });
      expect(migrateGpuSpecterLayer(moved)).toBe(moved);
      expect(specterGroup(id)).toBe('apparition');
      expect(specterCatalog().filter((s) => s.id === id)).toHaveLength(1);
      expect((specterClip({ shaderId: id, lookId: look }).gpuLayerContent?.params as Record<string, unknown>)?.[key]).toBe(value);
    }
  });

  it('lists Planet once, with the Apparition Specters', () => {
    expect(specterGroup('planet')).toBe('apparition');
    expect(specterCatalog().filter((s) => s.id === 'planet')).toHaveLength(1);
    // A VJ clip or preset that names it still fires it.
    expect(specterClip({ shaderId: 'planet', lookId: 'ringworld' }).gpuLayerContent?.params?.planet).toBe('saturn');
  });
});
