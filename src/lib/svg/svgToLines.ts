/**
 * An SVG's outlines as Lines layer elements, so a logo can be traced, drawn
 * on and animated with the Lines tools (draw-on, stagger, glow, motion).
 *
 * Each closed or open outline becomes one point-click line in the Lines
 * layer's space (0..1, y up), fitted with the same margin the SVG layer
 * uses. An import keeps up to 128 outlines and 8,192 points (what the SVG
 * layer itself draws): the longest outlines are kept, and they are
 * simplified (finest first) to fit.
 */
import { SVG_MAX_POINTS, parseSvgNativeContours, withoutBackground, type SvgNativeContour } from '../renderer/svgNative';
import { createLineElement, type LineElement } from '../lines/types';
import { fitToPointBudget } from './svgPath';

const FIT = 0.78;
/* The import keeps its own budget, below the layer's own limit, so a traced
   logo stays light enough to play in real time. */
export const SVG_IMPORT_MAX_LINES = 128;
const LINES_MAX_POINTS = SVG_MAX_POINTS;

function perimeter(c: SvgNativeContour): number {
  let n = 0;
  for (let i = 1; i < c.points.length; i++) n += Math.hypot(c.points[i].x - c.points[i - 1].x, c.points[i].y - c.points[i - 1].y);
  return n;
}

/** `aspect` is the Lines layer's width / height (the output's, for a full-frame layer). */
export function svgToLineElements(svgSource: string, aspect = 16 / 9): { elements: LineElement[]; dropped: number } {
  const all = withoutBackground(parseSvgNativeContours(svgSource)).filter((c) => c.points.length >= 2);
  if (!all.length) return { elements: [], dropped: 0 };
  const kept = [...all].sort((a, b) => perimeter(b) - perimeter(a)).slice(0, SVG_IMPORT_MAX_LINES);
  const dropped = all.length - kept.length;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of kept) for (const p of c.points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const bw = Math.max(maxX - minX, 1e-6), bh = Math.max(maxY - minY, 1e-6);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  /* Fit inside the layer (width `aspect`, height 1) keeping the artwork's shape. */
  const s = FIT * Math.min(aspect / bw, 1 / bh);
  const fitted = fitToPointBudget(kept.map((c) => ({ ...c, points: c.points.map((p) => ({ ...p })) })), LINES_MAX_POINTS, Math.max(bw, bh));
  const elements = fitted.map((c, i) => {
    const points = c.points.map((p) => ({ x: 0.5 + ((p.x - cx) * s) / aspect, y: 0.5 - (p.y - cy) * s }));
    /* A closed outline repeats its first point at the end; the line closes itself. */
    if (c.closed && points.length > 3) {
      const a = points[0], b = points[points.length - 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) points.pop();
    }
    const el = createLineElement({ type: 'pointClick', points, closed: c.closed, cornerStyle: 'sharp' });
    el.name = `Outline ${i + 1}`;
    el.zIndex = i;
    const paint = c.stroke ?? c.fill;
    if (paint && paint[3] > 0) {
      /* Dark authored colours would vanish on black: keep the hue, lift it to full brightness. */
      const m = Math.max(paint[0], paint[1], paint[2]);
      el.stroke = { ...el.stroke, color: m > 0.05 ? [paint[0] / m, paint[1] / m, paint[2] / m, 1] : [1, 1, 1, 1] } as LineElement['stroke'];
    }
    return el;
  });
  return { elements, dropped };
}
