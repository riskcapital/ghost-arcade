/**
 * Selecting and transforming strokes (the Paint studio's Select tool). Pure: strokes in, strokes out.
 * Points are painting pixels; samples stay 0..1 across the painting.
 */
import { paintId, PAINT_CAPS, type PaintLayer, type Stroke } from './paintDoc';

export type Pt = { x: number; y: number };
/** A selection's box: centre, size and turn, in painting pixels. */
export type SelBox = { cx: number; cy: number; w: number; h: number; angle: number };
/** A move, scale and turn about a point, then flips (before the turn). */
export type Xform = { dx: number; dy: number; scale: number; angle: number; flipX?: boolean; flipY?: boolean; about: Pt };

const inside = (p: Pt, poly: readonly Pt[]) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
};

/** Ids of the layer's strokes with at least half their samples inside the lasso. */
export function lassoSelect(layer: PaintLayer, lasso: readonly Pt[], width: number, height: number): string[] {
  if (lasso.length < 3) return [];
  return layer.strokes.filter((s) => {
    let n = 0;
    for (const q of s.samples) if (inside({ x: q.x * width, y: q.y * height }, lasso)) n++;
    return n * 2 >= s.samples.length;
  }).map((s) => s.id);
}

/** The box around strokes (with half their size as margin), upright. */
export function selectionBox(strokes: readonly Stroke[], width: number, height: number): SelBox | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    const m = s.size / 2;
    for (const q of s.samples) {
      const x = q.x * width, y = q.y * height;
      x0 = Math.min(x0, x - m); y0 = Math.min(y0, y - m); x1 = Math.max(x1, x + m); y1 = Math.max(y1, y + m);
    }
  }
  if (!Number.isFinite(x0)) return null;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0), angle: 0 };
}

/** The box's four corners (clockwise from top left) and the turn handle above its top edge, `lift` px out. */
export function boxPoints(b: SelBox, lift = 0): { corners: Pt[]; turn: Pt; top: Pt } {
  const c = Math.cos(b.angle), s = Math.sin(b.angle);
  const at = (x: number, y: number): Pt => ({ x: b.cx + x * c - y * s, y: b.cy + x * s + y * c });
  const hw = b.w / 2, hh = b.h / 2;
  return { corners: [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)], top: at(0, -hh), turn: at(0, -hh - lift) };
}

export const inBox = (b: SelBox, p: Pt) => {
  const c = Math.cos(-b.angle), s = Math.sin(-b.angle), x = p.x - b.cx, y = p.y - b.cy;
  return Math.abs(x * c - y * s) <= b.w / 2 && Math.abs(x * s + y * c) <= b.h / 2;
};

export const IDENTITY = (about: Pt): Xform => ({ dx: 0, dy: 0, scale: 1, angle: 0, about });

function mapPoint(t: Xform, x: number, y: number): Pt {
  let px = x - t.about.x, py = y - t.about.y;
  if (t.flipX) px = -px;
  if (t.flipY) py = -py;
  const c = Math.cos(t.angle), s = Math.sin(t.angle);
  return { x: t.about.x + (px * c - py * s) * t.scale + t.dx, y: t.about.y + (px * s + py * c) * t.scale + t.dy };
}

/** A stroke moved, scaled and turned (its size scales; the Pencil's azimuth turns and flips with it). */
export function transformStroke(s: Stroke, t: Xform, width: number, height: number): Stroke {
  const flipAz = (az: number) => {
    let a = az;
    if (t.flipX) a = Math.PI - a;
    if (t.flipY) a = -a;
    return a + t.angle;
  };
  return {
    ...s,
    size: Math.min(PAINT_CAPS.sizeMax, Math.max(0.5, s.size * t.scale)),
    samples: s.samples.map((q) => { const p = mapPoint(t, q.x * width, q.y * height); return { ...q, x: p.x / width, y: p.y / height, az: flipAz(q.az) }; }),
  };
}

export function transformBox(b: SelBox, t: Xform): SelBox {
  const c = mapPoint({ ...t, flipX: false, flipY: false }, b.cx, b.cy);
  return { cx: c.x, cy: c.y, w: b.w * t.scale, h: b.h * t.scale, angle: b.angle + t.angle };
}

/** The layer with the selected strokes transformed (in place in the stack). */
export function transformLayer(layer: PaintLayer, ids: ReadonlySet<string>, t: Xform, width: number, height: number): PaintLayer {
  return { ...layer, strokes: layer.strokes.map((s) => (ids.has(s.id) ? transformStroke(s, t, width, height) : s)) };
}

/** Copies of the selected strokes on top of the layer; returns the layer and the copies' ids. */
export function duplicateIn(layer: PaintLayer, ids: ReadonlySet<string>): { layer: PaintLayer; ids: string[] } {
  const copies = layer.strokes.filter((s) => ids.has(s.id)).map((s) => ({ ...s, id: paintId('stroke'), samples: s.samples.map((q) => ({ ...q })) }));
  const room = Math.max(0, PAINT_CAPS.strokesPerLayer - layer.strokes.length);
  const kept = copies.slice(0, room);
  return { layer: { ...layer, strokes: [...layer.strokes, ...kept] }, ids: kept.map((s) => s.id) };
}
