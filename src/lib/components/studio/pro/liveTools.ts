import { BRUSHES, brushById, normalizeTune, type BrushTune } from '../../../mobile/studio/pro/paint/brushes';
import { SEQUENCE_ORDERS, type SequenceOrder } from '../../../mobile/studio/pro/paint/sequence';

/** The brush settings for drawing live over the program (Play's Draw). */
/** How live strokes play: 'stay' keeps each stroke as drawn (the brush's own motion); the others make each
 * stroke draw on and set the painting's draw mode (all at once, or one after another in an order). */
export type LiveMode = 'stay' | 'together' | SequenceOrder;
export type LiveTools = { brushId: string; color: [number, number, number]; size: number; fingerDraws: boolean; mode: LiveMode };

export const LIVE_MODES: { id: LiveMode; label: string }[] = [
  { id: 'stay', label: 'Stays drawn' }, { id: 'together', label: 'Redraw: all at once' },
  ...SEQUENCE_ORDERS.map((o) => ({ id: o.id as LiveMode, label: `Redraw: ${o.label.toLowerCase()}` })),
];

/** The brushes that read on a projector: Light, Shader and the bold inks. */
export const LIVE_BRUSHES = BRUSHES.filter((b) => b.group === 'Light' || b.group === 'Shader' || b.id === 'marker' || b.id === 'brushpen');

/** Bright colours that hold up on a projector. */
export const LIVE_SWATCHES: [number, number, number][] = [[1, 1, 1], [1, 0.36, 0.3], [1, 0.62, 0.18], [1, 0.9, 0.25], [0.3, 1, 0.55], [0.2, 0.85, 1], [0.35, 0.45, 1], [0.85, 0.35, 1]];

export function newLiveTools(): LiveTools {
  const neon = LIVE_BRUSHES.find((b) => b.id === 'neon') ?? LIVE_BRUSHES[0];
  return { brushId: neon.id, color: [0.2, 0.85, 1], size: neon.size, fingerDraws: false, mode: 'stay' };
}

/** The painter's own settings for a brush, as Paint keeps them on this iPad (so live strokes match Paint's). */
export function savedBrushTune(brushId: string): BrushTune | undefined {
  try { return normalizeTune(JSON.parse(localStorage.getItem('ga-pro-brush-tunes-v1') ?? '{}')?.[brushId], brushById(brushId)); } catch { return undefined; }
}
