/**
 * Hold the Pencil still at the end of a stroke and a rough line becomes straight, a rough loop a
 * clean ellipse. Pure: samples in, samples out (or null when the stroke is neither).
 */
import type { PaintSample } from './paintDoc';

export type QuickShape = { kind: 'line' | 'ellipse'; samples: PaintSample[] };

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);

/** Straight line or ellipse from a stroke, in painting px (width × height), or null. */
export function quickShape(samples: readonly PaintSample[], width: number, height: number): QuickShape | null {
  if (samples.length < 6) return null;
  const pts = samples.map((s) => ({ x: s.x * width, y: s.y * height }));
  const a = pts[0], b = pts[pts.length - 1];
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  if (length < 12) return null;
  const p = mean(samples.map((s) => s.p)), alt = mean(samples.map((s) => s.alt)), az = samples[samples.length - 1].az;
  const t0 = samples[0].t, t1 = samples[samples.length - 1].t;
  const chord = Math.hypot(b.x - a.x, b.y - a.y);

  // A line: every point close to the chord, and the chord nearly the whole length.
  if (chord > 0.85 * length) {
    const dev = Math.max(...pts.map((q) => Math.abs((b.x - a.x) * (a.y - q.y) - (a.x - q.x) * (b.y - a.y)) / Math.max(1e-6, chord)));
    if (dev < Math.max(6, chord * 0.06)) {
      const n = Math.max(2, Math.min(64, Math.round(chord / 8)));
      return { kind: 'line', samples: Array.from({ length: n }, (_, i) => {
        const t = i / (n - 1);
        return { x: (a.x + (b.x - a.x) * t) / width, y: (a.y + (b.y - a.y) * t) / height, p, alt, az, t: t0 + (t1 - t0) * t };
      }) };
    }
  }
  // A loop: it ends near where it began; fit an axis-aligned ellipse to its bounds.
  if (chord < Math.max(24, length * 0.15)) {
    const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const rx = (Math.max(...xs) - Math.min(...xs)) / 2, ry = (Math.max(...ys) - Math.min(...ys)) / 2;
    if (rx < 6 || ry < 6) return null;
    // It closes on itself: the gap between its ends is small next to the ellipse.
    if (chord > 0.3 * (rx + ry)) return null;
    // Every point near the ellipse (normalised radius close to 1).
    const off = mean(pts.map((q) => Math.abs(Math.hypot((q.x - cx) / rx, (q.y - cy) / ry) - 1)));
    if (off > 0.18) return null;
    const start = Math.atan2((a.y - cy) / ry, (a.x - cx) / rx);
    // Keep the direction it was drawn in.
    const mid = pts[Math.floor(pts.length / 4)];
    const turn = Math.sign(Math.atan2((mid.y - cy) / ry, (mid.x - cx) / rx) - start) || 1;
    const n = Math.max(24, Math.min(160, Math.round((Math.PI * (rx + ry)) / 8)));
    return { kind: 'ellipse', samples: Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n, ang = start + turn * t * Math.PI * 2;
      return { x: (cx + Math.cos(ang) * rx) / width, y: (cy + Math.sin(ang) * ry) / height, p, alt, az, t: t0 + (t1 - t0) * t };
    }) };
  }
  return null;
}

/** A snapped line follows the Pencil: its end moves to the new point. */
export function moveLineEnd(line: PaintSample[], to: PaintSample): PaintSample[] {
  const a = line[0], n = line.length;
  return line.map((s, i) => { const t = i / (n - 1); return { ...s, x: a.x + (to.x - a.x) * t, y: a.y + (to.y - a.y) * t }; });
}
