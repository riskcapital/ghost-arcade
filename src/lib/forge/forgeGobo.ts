import type { ParamControl } from '$lib/renderer/gpuShaderTypes';

/**
 * Live gobos: any layer's picture (a video, a shader, text, a webcam)
 * projected through one of a scene's spot lights, onto the 3D surfaces and
 * through the haze (core: ghost_forge/gobo.rs). Up to four per scene. The
 * pickers sit in each system's Lighting group until Apparition Stage brings
 * a stage light editor.
 */

/** Layers a gobo can show: anything that draws a picture. */
export const GOBO_LAYER_TYPES = ['media', 'gpu', 'text', 'svg', 'lines', 'light-painting', 'interactive', 'screen', 'model3d', 'splat', 'group'];

export const MAX_GOBOS = 4;

const key = (i: number) => `gobo${i}`;

/** One picker per spot (`spots`: their names, in the scene's light order). */
export function goboControls(spots: readonly string[]): ParamControl[] {
  const pickers: ParamControl[] = spots.slice(0, MAX_GOBOS).map((spot, i) => ({
    kind: 'layer', group: 'Lighting', key: key(i), label: `Gobo · ${spot}`, layerTypes: GOBO_LAYER_TYPES, none: 'None', default: '',
  }));
  return [
    ...pickers,
    { kind: 'slider', group: 'Lighting', key: 'goboStrength', label: 'Gobo strength', min: 0, max: 1, step: 0.01, default: 1,
      showWhenAny: spots.slice(0, MAX_GOBOS).map((_, i) => ({ [`${key(i)}@type`]: GOBO_LAYER_TYPES })) },
  ];
}

const pickedId = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The scene's lights with each picked gobo attached (`goboSource`). A scene
 *  without picks gets its lights back unchanged. */
export function withGobos<L extends Record<string, unknown>>(p: Record<string, unknown>, lights: L[]): L[] {
  const s = Number(p.goboStrength ?? 1);
  const strength = Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 1;
  return lights.map((light, i) => {
    const id = i < MAX_GOBOS ? pickedId(p[key(i)]) : null;
    return id ? { ...light, goboSource: `layer-frame:${id}`, goboAmount: strength } : light;
  });
}
