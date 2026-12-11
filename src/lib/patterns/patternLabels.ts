/** What the pattern editor shows: move targets, direction arrows, lengths. Pure. */
import type { LineElement } from '../lines/types';
import type { PatternTarget } from './patternModel';

/** The bottom drawer id of the pattern editor. */
export const PATTERN_DRAWER_ID = 'line-patterns';

export function targetLabel(target: PatternTarget, elements: readonly LineElement[]): string {
  if (target.kind === 'group') return `Group ${target.id}`;
  return elements.find((e) => e.id === target.id)?.name ?? 'Missing line';
}

/** ↓ ↑ → ← for a line's forward direction (from its first point to its last; Lines points are y up). */
export function lineArrow(el: LineElement | undefined, reverse: boolean): string {
  const pts = el?.shape?.points ?? [];
  if (pts.length < 2) return reverse ? '←' : '→';
  let dx = pts[pts.length - 1].x - pts[0].x;
  let dy = pts[pts.length - 1].y - pts[0].y;
  if (reverse) { dx = -dx; dy = -dy; }
  if (Math.abs(dy) >= Math.abs(dx)) return dy > 0 ? '↑' : '↓';
  return dx > 0 ? '→' : '←';
}

/** Lines left to right by their centres (for Mirror). */
export function linesLeftToRight(elements: readonly LineElement[]): string[] {
  const cx = (e: LineElement) => {
    const pts = e.shape?.points ?? [];
    return pts.reduce((s, p) => s + p.x, 0) / Math.max(1, pts.length) + (e.position?.x ?? 0);
  };
  return [...elements].sort((a, b) => cx(a) - cx(b)).map((e) => e.id);
}

/** "2 bars", "1.5 beats". */
export function formatBeats(beats: number): string {
  if (beats >= 4 && beats % 4 === 0) return `${beats / 4} bar${beats === 4 ? '' : 's'}`;
  return `${+beats.toFixed(2)} beat${beats === 1 ? '' : 's'}`;
}
