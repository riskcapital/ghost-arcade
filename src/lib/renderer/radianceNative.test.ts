import { describe, expect, it } from 'vitest';
import { DEFAULT_RADIANCE_SETTINGS, withRadiance } from './radianceNative';

const graph = () => ({
  textures: [],
  buffers: [],
  render_passes: [
    { name: 'draw', target: 'texture', texture: 'lines:a:fresh' },
    { name: 'show', target: 'source_frame', source_id: 'lines:a', include_snapshot: false },
  ],
});
const on = { ...DEFAULT_RADIANCE_SETTINGS, enabled: true, emitterLayerIds: ['a'], surfaceLayerId: 'facade' };
const options = { layerId: 'a', sourceId: 'lines:a', width: 1920, height: 1080 };

describe('withRadiance', () => {
  it('leaves a graph alone when radiance is off or the layer does not emit', () => {
    expect(withRadiance(graph(), { ...options, settings: DEFAULT_RADIANCE_SETTINGS })).toEqual(graph());
    expect(withRadiance(graph(), { ...options, layerId: 'b', settings: on })).toEqual(graph());
    expect(withRadiance(graph(), { ...options, settings: { ...on, surfaceLayerId: 'a' } })).toEqual(graph());
  });

  it('draws the picture into a light texture and lights the surface layer into the frame', () => {
    const lit = withRadiance(graph(), { ...options, settings: on }) as any;
    expect(lit.render_passes.map((pass: any) => [pass.target, pass.texture ?? pass.source_id])).toEqual([
      ['texture', 'lines:a:fresh'],
      ['texture', 'radiance:lines:a:light'],
      ['source_frame', 'lines:a'],
    ]);
    expect(lit.render_passes[1].source_id).toBeUndefined();
    expect(lit.textures).toContainEqual({ id: 'radiance:lines:a:light', width: 1920, height: 1080, format: 'rgba16float' });
    expect(lit.radiance).toMatchObject({
      emissive: 'radiance:lines:a:light',
      surface: 'layer-frame:facade',
      occluders: 'layer-frame:facade',
      output: 'lines:a',
      light_height: 40,
    });
  });

  it('takes height from its own layer when one is set', () => {
    const lit = withRadiance(graph(), { ...options, settings: { ...on, heightLayerId: 'depth' } }) as any;
    expect(lit.radiance.occluders).toBe('layer-frame:depth');
  });
});
