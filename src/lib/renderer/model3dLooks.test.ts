import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultModel3DContent, createLayer, type Layer, type Model3DContent } from '../types';
import { applyModel3dLook, model3dApparitionParams, model3dLitPreset, model3dLookValue, model3dUsesApparition } from './model3dApparition';

const content = (patch: Partial<Model3DContent> = {}): Model3DContent => ({
  ...createDefaultModel3DContent(), modelData: 'blob:model', ...patch,
});
const layer = (c: Model3DContent): Layer => ({ ...createLayer('m', 'Model', 'model3d'), model3dContent: c } as Layer);

describe('3D model looks: one Material picker, no renderer switch', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('material types and lit finishes are values of the same picker', () => {
    expect(model3dLookValue(content())).toBe('source');
    expect(model3dLookValue(content({ materialType: 'hologram' }))).toBe('hologram');
    expect(model3dLookValue(content({ materialType: 'hologram', apparitionFinish: 'own' }))).toBe('hologram');
    expect(model3dLookValue(content({ apparitionFinish: 'brass' }))).toBe('lit:brass');
  });

  it('picking a lit finish keeps the material type for later; picking a material type clears the finish', () => {
    const c = content({ materialType: 'lava' });
    const brass = { ...c, ...applyModel3dLook('lit:brass', c)! };
    expect(brass).toMatchObject({ materialType: 'lava', apparitionFinish: 'brass' });
    expect(model3dApparitionParams(layer(brass))).toMatchObject({ forge: { producers: [{ kind: 'model', material: { metallic: 1 } }] } });
    const toon = { ...brass, ...applyModel3dLook('toon', brass)! };
    expect(toon).toMatchObject({ materialType: 'toon', apparitionFinish: 'own' });
    expect(model3dLookValue(toon)).toBe('toon');
    expect(applyModel3dLook('lit:nope', c)).toBeNull();
  });

  it('every model is drawn lit unless an effect only simple shading draws is on', () => {
    expect(model3dUsesApparition(content())).toBe(true);
    expect(model3dUsesApparition(content({ wireframeMode: 'neon' }))).toBe(false);
    expect(model3dUsesApparition(content({ vertexDecoration: 'spheres' }))).toBe(false);
  });

  it('an older project saved with Apparition off keeps its simple shading and the material it showed', () => {
    // Its saved finish never drew: the picker shows the material type the picture had.
    const saved = content({ apparition: false, apparitionFinish: 'chrome', materialType: 'neon' });
    expect(model3dUsesApparition(saved)).toBe(false);
    expect(model3dLookValue(saved)).toBe('neon');
    // Picking a lit finish is the way back to lit shading.
    const lit = { ...saved, ...applyModel3dLook('lit:porcelain', saved)! };
    expect(lit).toMatchObject({ apparition: true, apparitionFinish: 'porcelain' });
    expect(model3dUsesApparition(lit)).toBe(true);
    // Picking a material type leaves the saved shading alone.
    expect(applyModel3dLook('standard', saved)).not.toHaveProperty('apparition');
  });

  it('an older project saved with Apparition on (the default) opens unchanged, finish and all', () => {
    const saved = content({ apparition: true, apparitionFinish: 'coat-metal', apparitionStage: true, apparitionHaze: 0.6 });
    expect(model3dUsesApparition(saved)).toBe(true);
    expect(model3dLookValue(saved)).toBe('lit:coat-metal');
    expect(model3dApparitionParams(layer(saved))).toEqual(model3dApparitionParams(layer({ ...saved, apparition: undefined })));
  });

  it('without the engine every model falls back to simple shading and lit finishes cannot be picked', () => {
    vi.stubEnv('VITE_APPARITION', '0');
    const saved = content({ apparitionFinish: 'glass', materialType: 'standard' });
    expect(model3dUsesApparition(saved)).toBe(false);
    expect(model3dLookValue(saved)).toBe('standard');
    expect(applyModel3dLook('lit:chrome', saved)).toBeNull();
    expect(applyModel3dLook('ice', saved)).toMatchObject({ materialType: 'ice' });
  });
});

describe('lit models follow the Lighting preset', () => {
  const params = (preset: string, time = 0, patch: Partial<Model3DContent> = {}) =>
    model3dApparitionParams(layer(content({ lightingPreset: preset as Model3DContent['lightingPreset'], ...patch })), { time }) as {
      forge: { lights: Array<{ color: number[]; intensity: number; position: number[] }>; ambient: { sky: number[]; strips: number }; optics: { exposure: number; ssr: number }; fog: { density: number };
        producers: Array<{ kind: string; look?: { aux: number[] }; material?: { emissive?: number[] } }> };
    };

  it('Studio keeps the lit picture models had before presets were read', () => {
    const f = params('studio').forge;
    expect(f.lights).toHaveLength(3);
    expect(f.lights[0]).toMatchObject({ intensity: 900, angle: 0.32, innerAngle: 0.16, color: [1, 1, 1] });
    expect(f.lights[1].intensity).toBeCloseTo(420 * 0.35);
    expect(f.ambient.strips).toBe(1);
    expect(f.optics.exposure).toBe(1);
    expect(model3dLitPreset('studio', 12)).toEqual(model3dLitPreset(undefined, 0));
  });

  it('each preset has its own balance and colour', () => {
    const studio = params('studio').forge;
    const dramatic = params('dramatic').forge;
    expect(dramatic.lights[0].intensity).toBeGreaterThan(studio.lights[0].intensity);
    expect(dramatic.ambient.sky[0]).toBeLessThan(studio.ambient.sky[0]);
    const sunrise = params('sunrise').forge.lights[0].color;
    expect(sunrise[0]).toBeGreaterThan(sunrise[2] * 2);
    const moon = params('moonlight').forge.lights[0].color;
    expect(moon[2]).toBeGreaterThan(moon[0] * 2);
  });

  it('Neon and Disco move on the show clock, the same at the same time', () => {
    expect(params('neon', 1).forge.lights[0].color).not.toEqual(params('neon', 3).forge.lights[0].color);
    const a = params('disco', 2.5).forge;
    expect(a.lights).toHaveLength(6);
    expect(a.lights[3].position).not.toEqual(params('disco', 3.5).forge.lights[3].position);
    expect(params('disco', 2.5)).toEqual(params('disco', 2.5));
  });

  it('Unlit draws the surface by its own colour: no lights, no room, no reflections', () => {
    const f = params('none').forge;
    expect(f.lights).toHaveLength(0);
    expect(f.ambient.strips).toBe(0);
    expect(f.optics.ssr).toBe(0);
    expect(f.producers.at(-1)!.look!.aux[3]).toBe(1);
    // A finish without its own look glows its albedo.
    const brass = params('none', 0, { apparitionFinish: 'brass' }).forge.producers.at(-1)!;
    expect(brass.material!.emissive![0]).toBeGreaterThan(0.5);
  });

  it('Unlit keeps a video projection visible: the white screen is not made to glow', () => {
    const c = { ...createDefaultModel3DContent(), apparitionFinish: 'projection', apparitionProjectionLayerId: 'video-1', lightingPreset: 'none' } as Model3DContent;
    const scene = model3dApparitionParams(layer(c)) as { forge: { producers: Array<{ kind: string; material?: { emissive?: number[] } }>; lights: Array<{ goboSource?: string }> } };
    const model = scene.forge.producers.find((p) => p.kind === 'model')!;
    expect(Math.max(...(model.material?.emissive ?? [0, 0, 0]))).toBeLessThan(0.5);
    expect(scene.forge.lights.some((l) => l.goboSource === 'layer-frame:video-1')).toBe(true);
  });

  it('shows the classic material controls while a lit look is paused (the classic graph draws it)', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/lib/components/Model3DPanel.svelte', 'utf8')).toContain('{#if !litFinish || litPaused}');
  });
});
