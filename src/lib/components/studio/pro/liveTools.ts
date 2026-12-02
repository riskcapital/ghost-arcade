import { BRUSHES } from '../../../mobile/studio/pro/paint/brushes';

/** The brush settings for drawing live over the program (Play's Draw). */
export type LiveTools = { brushId: string; color: [number, number, number]; size: number; fingerDraws: boolean };

/** The brushes that read on a projector: Light, Shader and the bold inks. */
export const LIVE_BRUSHES = BRUSHES.filter((b) => b.group === 'Light' || b.group === 'Shader' || b.id === 'marker' || b.id === 'brushpen');

/** Bright colours that hold up on a projector. */
export const LIVE_SWATCHES: [number, number, number][] = [[1, 1, 1], [1, 0.36, 0.3], [1, 0.62, 0.18], [1, 0.9, 0.25], [0.3, 1, 0.55], [0.2, 0.85, 1], [0.35, 0.45, 1], [0.85, 0.35, 1]];

export function newLiveTools(): LiveTools {
  const neon = LIVE_BRUSHES.find((b) => b.id === 'neon') ?? LIVE_BRUSHES[0];
  return { brushId: neon.id, color: [0.2, 0.85, 1], size: neon.size, fingerDraws: false };
}
