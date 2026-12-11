/**
 * What the Apple Pencil's double-tap and squeeze do in Paint, following Settings → Apple Pencil
 * (as drawing apps do): Switch to eraser, Switch to previous tool, Show colour palette, Show ink
 * attributes (the brush settings), Show contextual palette (a palette at the Pencil's tip).
 */
import { brushById } from './brushes';
import type { PencilGesture } from '../proNative';

export type PaintPencilMove =
  | { kind: 'brush'; id: string }
  | { kind: 'tray'; tray: 'color' | 'brush-settings' }
  | { kind: 'palette'; x?: number; y?: number };

export const isEraser = (id: string) => brushById(id).blend === 'erase';

/**
 * `brush`: the brush in hand; `previous`: the one before it (null when none); `lastPaint` and
 * `lastEraser`: the last painting and erasing brushes used, so the eraser switch goes back and forth.
 */
export function paintPencil(g: PencilGesture, s: { brush: string; previous: string | null; lastPaint: string; lastEraser: string }): PaintPencilMove | null {
  switch (g.action) {
    case 'switchEraser':
      return { kind: 'brush', id: isEraser(s.brush) ? s.lastPaint : s.lastEraser };
    case 'switchPrevious':
      if (s.previous && s.previous !== s.brush) return { kind: 'brush', id: s.previous };
      return { kind: 'brush', id: isEraser(s.brush) ? s.lastPaint : s.lastEraser };
    case 'showColorPalette':
      return { kind: 'tray', tray: 'color' };
    case 'showInkAttributes':
      return { kind: 'tray', tray: 'brush-settings' };
    case 'showContextualPalette':
      return { kind: 'palette', ...(g.x !== undefined && g.y !== undefined ? { x: g.x, y: g.y } : {}) };
    default:
      return null;
  }
}

/** The palette's top-left so it sits beside the tip (right and below, flipped near an edge), inside `area`. */
export function palettePlace(at: { x: number; y: number } | null, size: { w: number; h: number }, area: { w: number; h: number }, gap = 18): { x: number; y: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  if (!at) return { x: clamp(area.w - size.w - 12, 8, area.w), y: 12 };
  const x = at.x + gap + size.w <= area.w - 8 ? at.x + gap : at.x - gap - size.w;
  const y = at.y + gap + size.h <= area.h - 8 ? at.y + gap : at.y - gap - size.h;
  return { x: clamp(x, 8, Math.max(8, area.w - size.w - 8)), y: clamp(y, 8, Math.max(8, area.h - size.h - 8)) };
}
