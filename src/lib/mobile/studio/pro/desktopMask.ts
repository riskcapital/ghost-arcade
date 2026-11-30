/**
 * A desktop layer's mask as Ghost Arcade Pro edits it over the Desktop Link: one or more shapes of
 * Bezier anchors (each may carry `cpIn` / `cpOut` handles), their union shown or (inverted) hidden,
 * with a soft edge. Pure: masks in, masks out; the link sends the whole mask as `layer_mask`.
 *
 * The desktop keeps mask points in 0..1 of its output with y up (as its own pen tool draws them); here
 * y is down, and `maskOut` converts back.
 */
import type { P } from './desktopWarp';

export type BP = P & { cpIn?: P; cpOut?: P };
export type MaskShape = { points: BP[]; closed: boolean };
export type DesktopMask = { enabled: boolean; inverted: boolean; feather: number; shapes: MaskShape[] };
export type MaskHit = { shape: number; point: number; part: 'anchor' | 'cpIn' | 'cpOut' };

export const MASK_CAPS = { shapes: 16, points: 256 } as const;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampC = (v: number) => Math.min(3, Math.max(-2, v));
const flip = (v: unknown): P | undefined => (v && typeof v === 'object' && finite((v as P).x) && finite((v as P).y) ? { x: clampC((v as P).x), y: clampC(1 - (v as P).y) } : undefined);
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
const up = (p: P): P => ({ x: r5(p.x), y: r5(1 - p.y) });

export const emptyMask = (): DesktopMask => ({ enabled: true, inverted: false, feather: 0, shapes: [] });

/** A layer's mask from the desktop's sync (null when it has none). */
export function readMask(raw: unknown): DesktopMask | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const shapes: MaskShape[] = [];
  for (const s of (Array.isArray(m.shapes) ? m.shapes : []).slice(0, MASK_CAPS.shapes)) {
    if (!s || typeof s !== 'object' || !Array.isArray((s as MaskShape).points)) continue;
    const points: BP[] = [];
    for (const q of (s as MaskShape).points.slice(0, MASK_CAPS.points)) {
      const a = flip(q);
      if (!a) continue;
      const cpIn = flip((q as BP).cpIn), cpOut = flip((q as BP).cpOut);
      points.push({ ...a, ...(cpIn ? { cpIn } : {}), ...(cpOut ? { cpOut } : {}) });
    }
    if (points.length) shapes.push({ points, closed: (s as MaskShape).closed !== false });
  }
  return { enabled: m.enabled !== false, inverted: m.inverted === true, feather: finite(m.feather) ? Math.min(1, Math.max(0, m.feather)) : 0, shapes };
}

/** The mask as the desktop keeps it (y up), for `layer_mask`. */
export function maskOut(m: DesktopMask | null): Record<string, unknown> | null {
  if (!m) return null;
  return {
    enabled: m.enabled, inverted: m.inverted, feather: r5(m.feather),
    shapes: m.shapes.map((s) => ({ closed: s.closed, points: s.points.map((q) => ({ ...up(q), ...(q.cpIn ? { cpIn: up(q.cpIn) } : {}), ...(q.cpOut ? { cpOut: up(q.cpOut) } : {}) })) })),
  };
}

/** An SVG path for a shape, through `map` (screen placement; Bezier curves keep their shape under it). */
export function shapePath(s: MaskShape, map: (p: P) => P): string {
  const n = s.points.length;
  if (!n) return '';
  const f = (p: P) => { const q = map(p); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; };
  let d = `M${f(s.points[0])}`;
  const last = s.closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = s.points[i], b = s.points[(i + 1) % n];
    d += a.cpOut || b.cpIn ? ` C${f(a.cpOut ?? a)} ${f(b.cpIn ?? b)} ${f(b)}` : ` L${f(b)}`;
  }
  return s.closed ? `${d} Z` : d;
}

/** The anchor or (for the selected anchor) handle under `at`, nearest first; `radius` in 0..1 of the width. */
export function hitMask(m: DesktopMask, at: P, radius: number, aspect: number, selected: { shape: number; point: number } | null): MaskHit | null {
  const dist = (p: P) => Math.hypot(p.x - at.x, (p.y - at.y) / aspect);
  let best: MaskHit | null = null, d0 = radius;
  const sel = selected && m.shapes[selected.shape]?.points[selected.point];
  if (sel) for (const part of ['cpIn', 'cpOut'] as const) {
    const h = sel[part];
    if (h && dist(h) <= d0) { d0 = dist(h); best = { ...selected!, part }; }
  }
  if (best) return best;
  m.shapes.forEach((s, shape) => s.points.forEach((p, point) => { const d = dist(p); if (d <= d0) { d0 = d; best = { shape, point, part: 'anchor' }; } }));
  return best;
}

const mapShape = (m: DesktopMask, i: number, f: (s: MaskShape) => MaskShape | null): DesktopMask => {
  const shapes = m.shapes.map((s, k) => (k === i ? f(s) : s)).filter((s): s is MaskShape => !!s);
  return { ...m, shapes };
};
const add = (a: P, b: P): P => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });

/** Move an anchor; its handles come with it. */
export function moveAnchor(m: DesktopMask, shape: number, point: number, to: P): DesktopMask {
  return mapShape(m, shape, (s) => ({ ...s, points: s.points.map((q, i) => {
    if (i !== point) return q;
    const d = sub(to, q);
    return { x: to.x, y: to.y, ...(q.cpIn ? { cpIn: add(q.cpIn, d) } : {}), ...(q.cpOut ? { cpOut: add(q.cpOut, d) } : {}) };
  }) }));
}

/** Move one handle; the other turns with it (a smooth point), keeping its own length (or mirroring when it has none and `both`). */
export function moveHandle(m: DesktopMask, shape: number, point: number, which: 'cpIn' | 'cpOut', to: P, both = false): DesktopMask {
  const other = which === 'cpIn' ? 'cpOut' : 'cpIn';
  return mapShape(m, shape, (s) => ({ ...s, points: s.points.map((q, i) => {
    if (i !== point) return q;
    const v = sub(to, q), len = Math.hypot(v.x, v.y);
    const next: BP = { ...q, [which]: to };
    const o = q[other];
    if (len > 1e-6 && (o || both)) {
      const ol = o ? Math.hypot(o.x - q.x, o.y - q.y) : len;
      next[other] = { x: q.x - (v.x / len) * ol, y: q.y - (v.y / len) * ol };
    }
    return next;
  }) }));
}

/** Smooth handles for anchor `i` from its neighbours (Catmull-Rom). */
function smoothHandles(pts: readonly P[], i: number, closed: boolean): { cpIn: P; cpOut: P } | null {
  const n = pts.length;
  const prev = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)], next = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
  const t = { x: (next.x - prev.x) / 6, y: (next.y - prev.y) / 6 };
  if (Math.hypot(t.x, t.y) < 1e-6) return null;
  const p = pts[i];
  return { cpIn: sub(p, t), cpOut: add(p, t) };
}

/** A sharp corner becomes a smooth curve, and a curve a sharp corner. */
export function toggleSmooth(m: DesktopMask, shape: number, point: number): DesktopMask {
  return mapShape(m, shape, (s) => ({ ...s, points: s.points.map((q, i) => {
    if (i !== point) return q;
    if (q.cpIn || q.cpOut) return { x: q.x, y: q.y };
    const h = smoothHandles(s.points, i, s.closed);
    return h ? { x: q.x, y: q.y, ...h } : q;
  }) }));
}

/** Remove an anchor (a closed shape left with fewer than three goes too). */
export function deletePoint(m: DesktopMask, shape: number, point: number): DesktopMask {
  return mapShape(m, shape, (s) => {
    const points = s.points.filter((_, i) => i !== point);
    return points.length === 0 || (s.closed && points.length < 3) ? null : { ...s, points };
  });
}

export const deleteShape = (m: DesktopMask, shape: number): DesktopMask => mapShape(m, shape, () => null);

/** The shape being drawn with the pen (the last one, while it is open), or -1. */
export function openShape(m: DesktopMask | null): number {
  if (!m || !m.shapes.length) return -1;
  const i = m.shapes.length - 1;
  return m.shapes[i].closed ? -1 : i;
}

/** The pen: a point on the open shape, or the first point of a new one. */
export function addPenPoint(m: DesktopMask | null, p: P): { mask: DesktopMask; shape: number; point: number } {
  const base = m ?? emptyMask();
  const o = openShape(base);
  if (o >= 0) {
    const shapes = base.shapes.map((s, i) => (i === o ? { ...s, points: [...s.points, { x: p.x, y: p.y }] } : s));
    return { mask: { ...base, enabled: true, shapes }, shape: o, point: shapes[o].points.length - 1 };
  }
  if (base.shapes.length >= MASK_CAPS.shapes) return { mask: base, shape: -1, point: -1 };
  return { mask: { ...base, enabled: true, shapes: [...base.shapes, { points: [{ x: p.x, y: p.y }], closed: false }] }, shape: base.shapes.length, point: 0 };
}

/** Close the shape being drawn (it needs three points; fewer and it is dropped). */
export function closeOpenShape(m: DesktopMask): DesktopMask {
  const o = openShape(m);
  if (o < 0) return m;
  return mapShape(m, o, (s) => (s.points.length >= 3 ? { ...s, closed: true } : null));
}

/** Ramer-Douglas-Peucker on aspect-corrected points. */
function simplify(pts: P[], tol: number, aspect: number): P[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = pts[a], B = pts[b];
    const dx = B.x - A.x, dy = (B.y - A.y) / aspect, len = Math.hypot(dx, dy);
    let far = -1, dmax = tol;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i].x - A.x, py = (pts[i].y - A.y) / aspect;
      const d = len < 1e-9 ? Math.hypot(px, py) : Math.abs(dx * py - dy * px) / len;
      if (d > dmax) { dmax = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * A loop drawn freehand becomes a smooth closed shape of a few anchors (as few as hold its form,
 * at most `maxAnchors`), each with Catmull-Rom handles. Null when the loop is too small.
 */
export function fitFreehand(path: readonly P[], aspect: number, maxAnchors = 16): MaskShape | null {
  if (path.length < 6) return null;
  let length = 0;
  for (let i = 1; i < path.length; i++) length += Math.hypot(path[i].x - path[i - 1].x, (path[i].y - path[i - 1].y) / aspect);
  if (length < 0.04) return null;
  // Drop the end that overlaps the start, so the closing edge is not doubled.
  const pts = path.slice();
  if (pts.length > 8 && Math.hypot(pts[pts.length - 1].x - pts[0].x, (pts[pts.length - 1].y - pts[0].y) / aspect) < 0.01) pts.pop();
  let tol = Math.max(0.002, length * 0.006), anchors = simplify(pts, tol, aspect);
  while (anchors.length > maxAnchors) { tol *= 1.4; anchors = simplify(pts, tol, aspect); }
  if (anchors.length < 3) return null;
  return { closed: true, points: anchors.map((p, i) => ({ x: p.x, y: p.y, ...(smoothHandles(anchors, i, true) ?? {}) })) };
}

/** Add a finished shape (enabling the mask). */
export function addShape(m: DesktopMask | null, s: MaskShape): DesktopMask {
  const base = closeOpenShape(m ?? emptyMask());
  if (base.shapes.length >= MASK_CAPS.shapes) return base;
  return { ...base, enabled: true, shapes: [...base.shapes, s] };
}
