import { describe, expect, it } from 'vitest';
import type { Layer } from '$lib/types';
import { layerBackgroundOpacity, nativeCompositorBackgroundOpacity, specterParamsAtBackgroundOpacity, withForgeBackgroundOpacity } from './backgroundOpacity';
import { model3dApparitionBackground } from '$lib/renderer/model3dApparition';
import { splatForgeBackground } from '$lib/splat/splatForge';

const gpu = (bgOpacity?: number) => ({ type: 'gpu', gpuLayerContent: { shaderId: 'x', params: {}, bgOpacity } }) as unknown as Layer;

describe('Background opacity on the native core', () => {
  it('reads a GPU layer’s Background opacity, 1 for anything else', () => {
    expect(layerBackgroundOpacity(gpu(0.3))).toBe(0.3);
    expect(layerBackgroundOpacity(gpu())).toBe(1);
    expect(layerBackgroundOpacity(gpu(-2))).toBe(0);
    expect(layerBackgroundOpacity({ type: 'media' } as Layer)).toBe(1);
  });

  it('keys in the compositor except where the scene fades its own background', () => {
    expect(nativeCompositorBackgroundOpacity(gpu(0.4), 'strands')).toBe(0.4);
    expect(nativeCompositorBackgroundOpacity(gpu(0.4), undefined)).toBe(0.4);
    expect(nativeCompositorBackgroundOpacity(gpu(0.4), 'forge')).toBe(1);
  });

  it('keys an illustrated (ink) Specter in the compositor: its plate skips the scene optics', () => {
    const ink = { type: 'gpu', gpuLayerContent: { shaderId: 'forge-black-rain', params: {}, bgOpacity: 0.25 } } as unknown as Layer;
    expect(nativeCompositorBackgroundOpacity(ink, 'forge')).toBe(0.25);
  });

  it('leaves a scene as it is at full opacity', () => {
    const scene = { forge: { optics: { bloom: 0.1 } } };
    expect(withForgeBackgroundOpacity(scene, 1)).toBe(scene);
  });

  it('fades a scene’s own sky to see-through', () => {
    const scene = { forge: { optics: { bloom: 0.1 }, producers: [] } };
    const out = withForgeBackgroundOpacity(scene, 0.5);
    expect(out.forge.optics).toEqual({ bloom: 0.1, background: { fill: 0.5, color: [0, 0, 0], glow: 2.5 } });
    expect(scene.forge.optics).toEqual({ bloom: 0.1 });
  });

  it('scales a keyed background’s Fill and keeps its colour', () => {
    const scene = { forge: { optics: { background: { fill: 0.8, color: [0.2, 0.3, 0.4], glow: 2.5 } } } };
    const out = withForgeBackgroundOpacity(scene, 0.5);
    expect(out.forge.optics.background).toEqual({ fill: 0.4, color: [0.2, 0.3, 0.4], glow: 2.5 });
  });

  it('turns a flat background colour into the fill colour', () => {
    const scene = { forge: { optics: { exposure: 2, background: [0.25, 0, 0.5] } } };
    const out = withForgeBackgroundOpacity(scene, 0) as unknown as { forge: { optics: { background: { fill: number; color: number[] } } } };
    expect(out.forge.optics.background.fill).toBe(0);
    expect(out.forge.optics.background.color[0]).toBeCloseTo(Math.pow(0.5, 1 / 2.2), 5);
    expect(out.forge.optics.background.color[2]).toBeCloseTo(1, 5);
  });

  it('leaves a cut-out scene as it is', () => {
    const scene = { forge: { optics: { cutout: true } } };
    expect(withForgeBackgroundOpacity(scene, 0)).toBe(scene);
  });

  it('lets a goo Specter drop its stage at 0', () => {
    const params = { goo_background: 'stage', speed: 2 };
    expect(specterParamsAtBackgroundOpacity(params, 0.2)).toBe(params);
    expect(specterParamsAtBackgroundOpacity(params, 0)).toEqual({ goo_background: 'transparent', speed: 2 });
  });

  it('gives a 3D model in Apparition its Background, BG colour and BG opacity', () => {
    expect(model3dApparitionBackground({ backgroundMode: 'transparent' }, false)).toEqual({ cutout: true });
    expect(model3dApparitionBackground({ backgroundMode: 'transparent' }, true)).toEqual({ cutout: false });
    expect(model3dApparitionBackground({ backgroundMode: 'color', backgroundColor: [255, 0, 51], backgroundOpacity: 0.5 }, false))
      .toEqual({ background: { fill: 0.5, color: [1, 0, 0.2], glow: 2.5 } });
    expect(model3dApparitionBackground({ backgroundMode: 'environment', backgroundOpacity: 1 }, false)).toEqual({});
    expect(model3dApparitionBackground({ backgroundMode: 'environment', backgroundOpacity: 0.2 }, false))
      .toEqual({ background: { fill: 0.2, color: [0, 0, 0], glow: 2.5 } });
  });

  it('gives a splat in Apparition its Background and BG colour', () => {
    expect(splatForgeBackground({})).toEqual({ fill: 0, color: [0, 0, 0], glow: 2.5 });
    expect(splatForgeBackground({ backgroundOpacity: 0.7, backgroundColor: '#ff0033' })).toEqual({ fill: 0.7, color: [1, 0, 0.2], glow: 2.5 });
  });
});
