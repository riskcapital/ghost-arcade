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

  it('lists Planet once, with the Apparition Specters', () => {
    expect(specterGroup('planet')).toBe('apparition');
    expect(specterCatalog().filter((s) => s.id === 'planet')).toHaveLength(1);
    // A VJ clip or preset that names it still fires it.
    expect(specterClip({ shaderId: 'planet', lookId: 'ringworld' }).gpuLayerContent?.params?.planet).toBe('saturn');
  });
});
