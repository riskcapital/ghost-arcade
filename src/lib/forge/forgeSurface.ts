/**
 * Chrono Orrery's surface finish on the other kinetic Forge scenes: a color,
 * Metallic, Roughness and Glaze for each scene's main material, plus softer
 * looks (glazed ceramic, chalk, celadon). A value left at the scene's own is
 * not sent, so the core keeps that finish (layer.rs `Finish`).
 */
import type { ParamControl } from '$lib/renderer/gpuShaderTypes';

export type SurfaceDefaults = { color: [number, number, number]; metal: number; rough: number; glaze: number };

const KEYS = ['surfaceColor', 'surfaceMetal', 'surfaceRough', 'surfaceGlaze'] as const;

/** The Surface group, starting from the scene's own finish. */
export function surfaceControls(d: SurfaceDefaults, colorLabel = 'Color'): ParamControl[] {
  return [
    { kind: 'color', group: 'Surface', key: 'surfaceColor', label: colorLabel, default: d.color },
    { kind: 'slider', group: 'Surface', key: 'surfaceMetal', label: 'Metallic', min: 0, max: 1, step: 0.01, default: d.metal },
    { kind: 'slider', group: 'Surface', key: 'surfaceRough', label: 'Roughness', min: 0.04, max: 0.96, step: 0.01, default: d.rough },
    { kind: 'slider', group: 'Surface', key: 'surfaceGlaze', label: 'Glaze', min: 0, max: 1, step: 0.01, default: d.glaze },
  ];
}

const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** The finish values that differ from the scene's own, for its producer
 *  (color in linear light). Values left at the defaults are not sent, so the
 *  scene's own controls (Flora's Silver, its Roughness) keep working. */
export type SurfaceParams = { surfaceColor?: number[]; surfaceMetal?: number; surfaceRough?: number; surfaceGlaze?: number };

export function surfaceParams(p: Record<string, unknown>, d: SurfaceDefaults): SurfaceParams {
  const out: SurfaceParams = {};
  const c = p.surfaceColor;
  if (Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every(finite)
    && c.slice(0, 3).some((x, i) => Math.abs((x as number) - d.color[i]) > 0.5)) {
    out.surfaceColor = c.slice(0, 3).map((x) => Math.pow(Math.min(255, Math.max(0, x as number)) / 255, 2.2));
  }
  const own = { surfaceMetal: d.metal, surfaceRough: d.rough, surfaceGlaze: d.glaze };
  for (const key of KEYS.slice(1)) {
    const v = p[key];
    if (finite(v) && Math.abs((v as number) - own[key as keyof typeof own]) > 1e-4) out[key as keyof typeof own] = v as number;
  }
  return out;
}

/** Softer finishes from the Orrery's palette, as one-click looks. */
export function softLooks(skip: string[] = []) {
  return [
    { id: 'soft-celadon', label: 'Celadon', params: { surfaceColor: [168, 204, 186], surfaceMetal: 0, surfaceRough: 0.3, surfaceGlaze: 0.9 } },
    { id: 'soft-porcelain', label: 'Porcelain', params: { surfaceColor: [241, 233, 219], surfaceMetal: 0, surfaceRough: 0.22, surfaceGlaze: 0.8 } },
    { id: 'soft-chalk', label: 'Chalk', params: { surfaceColor: [232, 172, 160], surfaceMetal: 0, surfaceRough: 0.94, surfaceGlaze: 0 } },
    { id: 'soft-tide', label: 'Tidal Pool', params: { surfaceColor: [73, 199, 187], surfaceMetal: 0, surfaceRough: 0.105, surfaceGlaze: 0.94 } },
  ].filter((look) => !skip.includes(look.label));
}
