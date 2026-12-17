import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultModel3DContent, createLayer, type Layer, type Model3DContent } from '../types';
import { applyModel3dLook, model3dApparitionParams, model3dLookValue, model3dUsesApparition } from './model3dApparition';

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
