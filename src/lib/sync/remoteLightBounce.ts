/**
 * Light Bounce from a linked iPad (`lightpainting_bounce`): its Touch Stage
 * turns real light and soft shadows on for the light-painting layer it draws
 * on, and sets how the light falls. The layer that already hosts bounce for
 * that light painting takes the change; with none, the light painting hosts
 * it on the projector's wall. Relief 'depth' reads the iPad's LiDAR depth feed.
 */
import type { LightBounceConfig } from '$lib/types';
import { SCREEN_SURFACE } from '$lib/utils/lightBounce';

export type RemoteBounce = Partial<Pick<LightBounceConfig, 'enabled' | 'lightHeight' | 'intensity' | 'falloff' | 'softness'>> & {
  relief?: 'depth' | 'none';
};

const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : undefined);

/** What the iPad asked for, checked and clamped like a saved config; null when nothing is usable. */
export function readRemoteBounce(raw: unknown): RemoteBounce | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const out: RemoteBounce = {};
  if (typeof v.enabled === 'boolean') out.enabled = v.enabled;
  const set = (key: 'lightHeight' | 'intensity' | 'falloff' | 'softness', min: number, max: number) => { const n = num(v[key], min, max); if (n !== undefined) out[key] = n; };
  set('lightHeight', 0, 400);
  set('intensity', 0, 8);
  set('falloff', 0, 4000);
  set('softness', 0.02, 1);
  if (v.relief === 'depth' || v.relief === 'none') out.relief = v.relief;
  return Object.keys(out).length ? out : null;
}

type LayerLike = { id: string; type: string; lightBounce?: LightBounceConfig | null };

/** The layer whose Light Bounce lists this light painting as a light, or null. */
export function bounceHostFor(layers: readonly LayerLike[], layerId: string): string | null {
  return layers.find((l) => l.lightBounce?.emitters.includes(layerId))?.id ?? null;
}

/**
 * The host to change and the patch for it. `depthLayerId`: the layer showing the iPad's depth
 * feed (needed only for relief 'depth'). Null: nothing to do (bounce off on a layer with none).
 */
export function planRemoteBounce(layers: readonly LayerLike[], layerId: string, ask: RemoteBounce, depthLayerId: string | null): { host: string; patch: Partial<LightBounceConfig> } | null {
  const { relief, ...rest } = ask;
  const patch: Partial<LightBounceConfig> = { ...rest };
  let host = bounceHostFor(layers, layerId);
  if (!host) {
    if (!ask.enabled) return null;
    host = layerId;
    Object.assign(patch, { emitters: [layerId], surfaceLayerId: SCREEN_SURFACE, relief: 'none', reliefLayerId: null }, rest);
  }
  if (relief === 'depth' && depthLayerId) Object.assign(patch, { relief: 'layer', reliefLayerId: depthLayerId });
  else if (relief === 'none') Object.assign(patch, { relief: 'none', reliefLayerId: null });
  return { host, patch };
}
