/**
 * A pattern on a Light Paint layer (patterns/): each stroke's lit stretch,
 * direction and brightness go into its record in place of the layer's own
 * draw animation, and a move's look swaps the brush type, colour and size.
 */
import type { LightPaintingBrush, LightPaintingBrushType } from '$lib/types';
import type { PatternLineState } from '../patterns/patternEval';
import { LIGHT_PAINTING_BRUSH_TYPES } from '../lightpainting/brushTypes';

const BRUSHES = new Set<string>(LIGHT_PAINTING_BRUSH_TYPES.map((b) => b.type));

/** The brush a stroke draws with under a pattern state (its move's look, if any). */
export function patternBrush(brush: LightPaintingBrush, pat: PatternLineState | null): LightPaintingBrush {
  const look = pat?.look as unknown as { type?: string; color?: number[]; width?: number } | null | undefined;
  if (!look) return brush;
  const next = { ...brush };
  if (look.type && BRUSHES.has(look.type)) next.type = look.type as LightPaintingBrushType;
  if (Array.isArray(look.color)) {
    next.color = [0, 1, 2].map((i) => Math.round(Math.max(0, Math.min(1, look.color![i] ?? 1)) * 255)) as [number, number, number];
  }
  if (Number.isFinite(look.width) && look.width! > 0) next.size = look.width!;
  return next;
}

/**
 * Write a stroke's pattern state into its record at `e` (float index):
 * no trail, drawn up to `to` from `from` (e6.z carries from, +2 reversed),
 * brightness times the state's.
 */
export function packPatternStroke(data: Float32Array, e: number, pat: PatternLineState): void {
  data[e + 20] = 0;
  data[e + 24] = Math.max(0, Math.min(1, pat.to));
  data[e + 26] = Math.max(0, Math.min(0.999, pat.from)) + (pat.reverse ? 2 : 0);
  data[e + 16] = data[e + 16] * Math.max(0, Math.min(1, pat.opacity));
}
