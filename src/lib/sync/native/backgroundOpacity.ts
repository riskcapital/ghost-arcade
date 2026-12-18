/**
 * Background opacity on the native core.
 *
 * A GPU layer's Background opacity (`gpuLayerContent.bgOpacity`, 0..1)
 * fades the layer's own background so the layers below show through while
 * its content stays as it is.
 *
 * - Scenes drawn by Apparition (the forge route: Specters, Glass, the
 *   orrery family) know their background from depth, so the scene keys it
 *   itself: what it drew stays opaque, glow over empty space fades by its
 *   brightness and the background colour goes under it at this opacity
 *   (`optics.background`, ghost_forge/optics.rs `keyed`). The illustrated
 *   (ink) Specters press their plate without the optics, so the compositor
 *   keys them instead.
 * - Every other GPU layer is keyed by the compositor
 *   (`upsert_layer.background_opacity`, heartbeat.wgsl `layer_content`):
 *   its dark background is keyed out by brightness.
 */
import type { Layer } from '$lib/types';
import { hasShaderContent } from '$lib/types';
import { isInk } from '$lib/forge/inkIds';

const clamp01 = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
};

/** The Background opacity a GPU layer asks for; 1 for every other layer. */
export function layerBackgroundOpacity(layer: Pick<Layer, 'type' | 'gpuLayerContent'>): number {
  if (!hasShaderContent(layer.type) || !layer.gpuLayerContent) return 1;
  return clamp01(layer.gpuLayerContent.bgOpacity, 1);
}

/** What the compositor keys: the layer's Background opacity, or 1 (no key)
 *  for a scene that fades its own background (the forge route). */
export function nativeCompositorBackgroundOpacity(
  layer: Pick<Layer, 'type' | 'gpuLayerContent'>,
  routeKind: string | null | undefined,
): number {
  // An illustrated (ink) Specter draws its plate past the scene's optics, so
  // the compositor keys its background like any other GPU layer.
  if (routeKind === 'forge' && !isInk(String(layer.gpuLayerContent?.shaderId ?? '').toLowerCase())) return 1;
  return layerBackgroundOpacity(layer);
}

/** Glow over empty space: how quickly it turns opaque by its brightness
 *  (the particle Specters' own keyed background uses the same). */
const KEY_GLOW = 2.5;

/**
 * A forge scene with its background at `opacity`. Below 1 the scene keys its
 * background: a scene that already keys one (a particle field's Fill) keeps
 * its colour at Fill x opacity; a flat background colour becomes the fill
 * colour; the scene's own sky fades to see-through. A scene already cut out
 * is left as it is. Returns a new object; `params` is not changed.
 */
export function withForgeBackgroundOpacity<T>(params: T, opacity: number): T {
  const b = clamp01(opacity, 1);
  const forge = (params as { forge?: Record<string, unknown> } | null)?.forge;
  if (!(b < 1) || !forge || typeof forge !== 'object') return params;
  const optics: Record<string, unknown> = { ...((forge.optics as Record<string, unknown> | undefined) ?? {}) };
  if (optics.cutout === true) return params;
  const bg = optics.background;
  if (bg && typeof bg === 'object' && !Array.isArray(bg)) {
    const keyed = bg as Record<string, unknown>;
    optics.background = { ...keyed, fill: clamp01(keyed.fill, 0) * b };
  } else {
    // A flat background colour (linear, before exposure) as the fill, in
    // display space like the keyed background's colour.
    const exposure = Number(optics.exposure);
    const gain = Number.isFinite(exposure) && exposure > 0 ? exposure : 1;
    const color = Array.isArray(bg) && bg.length >= 3
      ? [0, 1, 2].map((i) => Math.pow(Math.max(0, Math.min(1, (Number(bg[i]) || 0) * gain)), 1 / 2.2))
      : [0, 0, 0];
    optics.background = { fill: b, color, glow: KEY_GLOW };
  }
  return { ...(params as object), forge: { ...forge, optics } } as T;
}

/**
 * A Specter's own params at Background opacity `opacity`. At 0 a goo's
 * stage or studio sweep (geometry, which the key keeps) gives way to its
 * Transparent background, so nothing of the backdrop is left; above 0 the
 * floor stays and the empty space around it fades.
 */
export function specterParamsAtBackgroundOpacity(
  params: Record<string, unknown> | undefined,
  opacity: number,
): Record<string, unknown> | undefined {
  if (clamp01(opacity, 1) > 0) return params;
  return { ...(params ?? {}), goo_background: 'transparent' };
}
