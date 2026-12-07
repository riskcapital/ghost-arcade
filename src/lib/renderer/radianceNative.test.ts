import { describe, expect, it } from 'vitest';
import { lightBounceJobFor, withRadiance } from './radianceNative';
import { DEFAULT_LIGHT_BOUNCE } from '$lib/utils/lightBounce';
import type { LightBounceConfig } from '$lib/types';

const graph = () => ({
  textures: [],
  buffers: [],
  render_passes: [
    { name: 'draw', target: 'texture', texture: 'lines:a:fresh' },
    { name: 'show', target: 'source_frame', source_id: 'lines:a', include_snapshot: false },
  ],
});
const bounce = (patch: Partial<LightBounceConfig> = {}): LightBounceConfig =>
  ({ ...DEFAULT_LIGHT_BOUNCE, enabled: true, emitters: ['a'], ...patch });
const scene = (patch: Partial<LightBounceConfig> = {}) => [
  { id: 'facade', type: 'media', lightBounce: bounce(patch) },
  { id: 'height', type: 'media' },
  { id: 'a', type: 'lines' },
  { id: 'b', type: 'lightpainting' },
  { id: 'glow', type: 'media' },
];
const options = { sourceId: 'lines:a', width: 1920, height: 1080 };

describe('lightBounceJobFor', () => {
  it('finds no job when off, for a non-emitter, or when the surface is gone', () => {
    expect(lightBounceJobFor(scene({ enabled: false }), 'a')).toBeNull();
    expect(lightBounceJobFor(scene(), 'b')).toBeNull();
    expect(lightBounceJobFor(scene({ surfaceLayerId: 'missing' }), 'a')).toBeNull();
  });

  it('gives the job to the first graph-drawn emitter and adds the rest to its light', () => {
    const layers = scene({ emitters: ['glow', 'b', 'a'] });
    expect(lightBounceJobFor(layers, 'a')).toBeNull();
    expect(lightBounceJobFor(layers, 'b')).toMatchObject({
      hostLayerId: 'facade', surfaceLayerId: 'facade', carrierId: 'b', extraEmitterIds: ['glow', 'a'],
    });
  });

  it('skips hidden emitters', () => {
    const layers = scene({ emitters: ['b', 'a'] }).map((l) => l.id === 'b' ? { ...l, visible: false } : l);
    expect(lightBounceJobFor(layers, 'a')?.carrierId).toBe('a');
  });
});

describe('withRadiance', () => {
  it('leaves a graph alone without a job', () => {
    expect(withRadiance(graph(), { ...options, job: null })).toEqual(graph());
  });

  it('draws the picture into a light texture and lights the surface into the frame', () => {
    const job = lightBounceJobFor(scene({ emitters: ['a', 'b'] }), 'a');
    const lit = withRadiance(graph(), { ...options, job }) as any;
    expect(lit.render_passes.map((pass: any) => [pass.target, pass.texture ?? pass.source_id, pass.blend])).toEqual([
      ['texture', 'lines:a:fresh', undefined],
      ['texture', 'radiance:lines:a:light', undefined],
      ['texture', 'radiance:lines:a:light', 'add'],
      ['source_frame', 'lines:a', 'replace'],
    ]);
    expect(lit.render_passes[3]).toMatchObject({ fragment_entry: 'fs_show', include_snapshot: false, bindings: [{ kind: 'graph-texture', texture: 'radiance:lines:a:light' }, { binding: 3 }] });
    expect(lit.render_passes[2].bindings[0].source_id).toBe('layer-frame:b');
    expect(lit.textures).toContainEqual({ id: 'radiance:lines:a:light', width: 1920, height: 1080, format: 'rgba16float' });
    expect(lit.radiance.intensity).toBeCloseTo(6.6);
    expect(lit.radiance).toMatchObject({
      emissive: 'radiance:lines:a:light', surface: 'layer-frame:facade', occluders: 'layer-frame:facade',
      output: 'lines:a', light_height: 40, depth: 24, falloff: 260, softness: 0.2, scale: 0.28,
    });
  });

  it('reads relief from the picked layer, or none', () => {
    const fromImage = withRadiance(graph(), { ...options, job: lightBounceJobFor(scene({ relief: 'image', reliefLayerId: 'height' }), 'a') }) as any;
    expect(fromImage.radiance.occluders).toBe('layer-frame:height');
    const flat = withRadiance(graph(), { ...options, job: lightBounceJobFor(scene({ relief: 'none' }), 'a') }) as any;
    expect(flat.radiance.depth).toBe(0);
    const picked = withRadiance(graph(), { ...options, job: lightBounceJobFor(scene({ surfaceLayerId: 'height', quality: 'fine' }), 'a') }) as any;
    expect(picked.radiance).toMatchObject({ surface: 'layer-frame:height', scale: 0.4 });
  });
  it('lights the mapped screen: a white wall, relief only from a picked height image', () => {
    const job = lightBounceJobFor(scene({ surfaceLayerId: 'screen', relief: 'luminance', lightHeight: 0 }), 'a');
    expect(job?.surfaceLayerId).toBe('screen');
    const lit = withRadiance(graph(), { ...options, job }) as any;
    expect(lit.textures).toContainEqual({ id: 'radiance:lines:a:wall', width: 4, height: 4, format: 'rgba8unorm' });
    const wall = lit.render_passes.find((p: any) => p.texture === 'radiance:lines:a:wall');
    expect(wall).toMatchObject({ clear: true, clear_color: [1, 1, 1, 1], blend: 'add' });
    expect(lit.render_passes.indexOf(wall)).toBeLessThan(lit.render_passes.findIndex((p: any) => p.target === 'source_frame'));
    expect(lit.radiance).toMatchObject({ surface: 'radiance:lines:a:wall', occluders: 'radiance:lines:a:wall', depth: 0, light_height: 1 });
    expect(lit.radiance.intensity).toBeCloseTo(1.1 * 6 * 0.18);
    const shaped = withRadiance(graph(), { ...options, job: lightBounceJobFor(scene({ surfaceLayerId: 'screen', relief: 'image', reliefLayerId: 'height' }), 'a') }) as any;
    expect(shaped.radiance).toMatchObject({ surface: 'radiance:lines:a:wall', occluders: 'layer-frame:height', depth: 24, light_height: 40 });
  });
});
