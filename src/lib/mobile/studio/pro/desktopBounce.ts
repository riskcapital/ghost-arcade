/**
 * Light Bounce as the desktop has it for each light painting: read from its sync, where it lives
 * on whichever layer lists the light painting as a light (often the light painting itself).
 */
export type DeskBounce = { enabled: boolean; lightHeight: number; intensity: number; falloff: number; softness: number; depthRelief: boolean };

export const DESK_BOUNCE_DEFAULT: DeskBounce = { enabled: false, lightHeight: 40, intensity: 1.1, falloff: 260, softness: 0.2, depthRelief: false };

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function readBounces(layers: unknown[]): Record<string, DeskBounce> {
  const out: Record<string, DeskBounce> = {};
  const all = layers.filter((l): l is Record<string, any> => !!l && typeof l === 'object');
  const byId = new Map(all.map((l) => [l.id, l]));
  for (const host of all) {
    const b = host.lightBounce;
    if (!b || typeof b !== 'object' || !Array.isArray(b.emitters)) continue;
    const relief = typeof b.reliefLayerId === 'string' ? byId.get(b.reliefLayerId) : null;
    const look: DeskBounce = {
      enabled: b.enabled === true,
      lightHeight: num(b.lightHeight, DESK_BOUNCE_DEFAULT.lightHeight),
      intensity: num(b.intensity, DESK_BOUNCE_DEFAULT.intensity),
      falloff: num(b.falloff, DESK_BOUNCE_DEFAULT.falloff),
      softness: num(b.softness, DESK_BOUNCE_DEFAULT.softness),
      depthRelief: b.relief === 'layer' && typeof relief?.source?.src === 'string' && relief.source.src.endsWith('/depth'),
    };
    for (const id of b.emitters) if (typeof id === 'string' && byId.get(id)?.type === 'lightpainting' && !out[id]) out[id] = look;
  }
  return out;
}
