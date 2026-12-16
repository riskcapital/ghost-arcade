// Light Bounce config: defaults, which layers can emit or receive light,
// and the guard a saved config passes through on load. Pure, so the
// project store can use it without the renderer.

import { hasShaderContent } from '$lib/types';
import type { LightBounceConfig, LightBounceRelief } from '$lib/types';

export const DEFAULT_LIGHT_BOUNCE: LightBounceConfig = {
  enabled: false,
  emitters: [],
  surfaceLayerId: null,
  relief: 'luminance',
  reliefLayerId: null,
  lightHeight: 40,
  intensity: 1.1,
  falloff: 260,
  depth: 24,
  softness: 0.2,
  quality: 'balanced',
};

/** Emitter types a native graph draws: only these can carry the cascades. */
export const GRAPH_EMITTER_TYPES = new Set(['lines', 'lightpainting', 'text', 'svg']);

/** A layer that can light a surface: drawn light, or a shader. */
export function canEmitLight(layer: { type: string; source?: { type?: string } | null }): boolean {
  if (GRAPH_EMITTER_TYPES.has(layer.type) || layer.type === 'adv-lightpaint' || hasShaderContent(layer.type)) return true;
  return layer.type === 'media' && (layer.source?.type === 'shader' || layer.source?.type === 'isf');
}

/** An image or video layer: a surface light can fall on. */
export function isLightBounceSurface(layer: { type: string; source?: { type?: string } | null }): boolean {
  return layer.type === 'media' && (layer.source?.type === 'image' || layer.source?.type === 'video');
}

/** `surfaceLayerId` for light on the mapped screen itself: the real wall the
 *  projector hits. The wall brings its own colour, so the surface is white
 *  and the output is only the light and its shadows. */
export const SCREEN_SURFACE = 'screen';

export const QUALITY_SCALE: Record<LightBounceConfig['quality'], number> = { fast: 0.2, balanced: 0.28, fine: 0.4 };
const RELIEFS: LightBounceRelief[] = ['image', 'layer', 'luminance', 'none'];

const num = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const id = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** A saved lightBounce, made safe (or null when absent or malformed). */
export function importLightBounce(value: unknown): LightBounceConfig | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const d = DEFAULT_LIGHT_BOUNCE;
  return {
    enabled: v.enabled === true,
    emitters: Array.isArray(v.emitters) ? [...new Set(v.emitters.filter((e): e is string => typeof e === 'string' && !!e))] : [],
    surfaceLayerId: id(v.surfaceLayerId),
    relief: RELIEFS.includes(v.relief as LightBounceRelief) ? (v.relief as LightBounceRelief) : d.relief,
    reliefLayerId: id(v.reliefLayerId),
    lightHeight: num(v.lightHeight, d.lightHeight, 0, 400),
    intensity: num(v.intensity, d.intensity, 0, 8),
    falloff: num(v.falloff, d.falloff, 0, 4000),
    depth: num(v.depth, d.depth, 0, 200),
    softness: num(v.softness, d.softness, 0.02, 1),
    quality: v.quality === 'fast' || v.quality === 'fine' ? v.quality : 'balanced',
  };
}

