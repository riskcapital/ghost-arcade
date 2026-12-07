import { describe, expect, it } from 'vitest';
import { filterShaders, shaderBlurb, shaderCategories, shaderMeta, shaderThumbUrl } from './gpuShaderBrowser';
import { NATIVE_READY_GPU_SHADER_CATALOG } from '$lib/renderer/gpuShaderCatalog';
import fs from 'fs';

const shaders = [
  { id: 'planet', label: 'Planet', category: 'Generative', description: 'A planet. With clouds.' },
  { id: 'flythrough', label: 'Flythrough', category: 'Source-driven', description: 'Tunnel of the source.', needsSource: true },
  { id: 'smoke-3d', label: '3D Smoke', category: 'Generative', description: 'Volumetric smoke.' },
  { id: 'depth-fx', label: 'Depth FX (Kinect)', category: 'Depth camera', description: 'Kinect looks.' },
];

describe('GPU shader browser', () => {
  it('lists categories once, in catalog order', () => {
    expect(shaderCategories(shaders)).toEqual(['Generative', 'Source-driven', 'Depth camera']);
  });

  it('filters by tab, search and stars', () => {
    const all = { category: 'all', query: '', starredOnly: false, starred: [] };
    expect(filterShaders(shaders, { ...all, category: 'Generative' }).map((s) => s.id)).toEqual(['planet', 'smoke-3d']);
    expect(filterShaders(shaders, { ...all, query: 'SMOKE' }).map((s) => s.id)).toEqual(['smoke-3d']);
    expect(filterShaders(shaders, { ...all, query: 'tunnel' }).map((s) => s.id)).toEqual(['flythrough']);
    expect(filterShaders(shaders, { ...all, starredOnly: true, starred: ['planet'] }).map((s) => s.id)).toEqual(['planet']);
  });

  it('says what a shader needs, and trims the blurb to a sentence', () => {
    expect(shaderMeta(shaders[0])).toBe('Generative');
    expect(shaderMeta(shaders[1])).toBe('Needs a source layer');
    expect(shaderMeta(shaders[3])).toBe('Needs a depth camera');
    expect(shaderMeta({ ...shaders[0], needsSource: true })).toBe('Generative');
    expect(shaderBlurb(shaders[0])).toBe('A planet.');
  });

  it('finds rendered pictures by file name', () => {
    expect(shaderThumbUrl('planet', new Set(['planet.jpg']))).toBe('./gpu-shader-thumbs/planet.jpg');
    expect(shaderThumbUrl('flythrough', new Set(['planet.jpg']))).toBeNull();
  });

  it('has a picture for every shader but the depth-camera ones', () => {
    const baked = new Set<string>(JSON.parse(fs.readFileSync('public/gpu-shader-thumbs/index.json', 'utf8')));
    const missing = NATIVE_READY_GPU_SHADER_CATALOG
      .filter((s) => !/kinect|depth/i.test(`${s.id} ${s.category}`))
      .filter((s) => !shaderThumbUrl(s.id, baked))
      .map((s) => s.id);
    expect(missing, 'run scripts/build-gpu-shader-thumbs.mjs').toEqual([]);
  });
});
