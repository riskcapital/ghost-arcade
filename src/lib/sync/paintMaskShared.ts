/**
 * Painted masks, shared by the desktop and the iPad Pro app (keep this file identical in both
 * trees, like mapGeometrySignature.ts). A painted mask is kept as its strokes, never as pixels:
 * each stroke is a centreline in the layer's content space (0..1 across its picture, y down,
 * before the corner pin and mesh) plus the brush. That is the format the desktop stores
 * (`layer.paintMask`), the render core rasterises (native-renderer/src/paint_mask.rs) and a
 * linked iPad sends, one finished stroke at a time.
 *
 * `paintMaskAlpha` paints the strokes the way the core does: the mask starts fully shown, each
 * stroke's dabs combine by MAX into its coverage, then the stroke is laid on once at its
 * opacity. Erase is alpha × (1 − a), restore alpha + (1 − alpha) × a; softness is a smoothstep
 * falloff from (1 − softness) of the radius to its edge.
 */

export type PaintPoint = { x: number; y: number };
export interface PaintMaskStroke {
  id: string;
  mode: 'erase' | 'restore';
  /** Brush radius in content space: x as a fraction of the content width, y of its height. */
  rx: number;
  ry: number;
  /** 0 = hard (anti-aliased) edge, 1 = falls off from the centre. */
  softness: number;
  opacity: number;
  /** Base64 of little-endian uint16 (x, y) pairs; 0..65535 maps to content -0.25..1.25, y down. */
  points: string;
}
export interface PaintMaskConfig {
  enabled: boolean;
  inverted: boolean;
  strokes: PaintMaskStroke[];
}

/** Encoded point range (matches POINT_RANGE_* in paint_mask.rs). */
export const PAINT_POINT_MIN = -0.25;
export const PAINT_POINT_SPAN = 1.5;
export const PAINT_MASK_MAX_STROKES = 4096;
export const PAINT_MASK_MAX_POINTS = 16384;
/** Longest encoded stroke a linked device may send (4096 points). */
export const PAINT_STROKE_MAX_CHARS = 22_000;

export function createPaintMask(): PaintMaskConfig {
  return { enabled: true, inverted: false, strokes: [] };
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
function fromBase64(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** Content-space points (y down) -> the stored base64 of LE uint16 pairs. */
export function encodePaintPoints(points: readonly PaintPoint[]): string {
  const count = Math.min(points.length, PAINT_MASK_MAX_POINTS);
  const bytes = new Uint8Array(count * 4);
  const view = new DataView(bytes.buffer);
  const q = (v: number) => Math.round(Math.max(0, Math.min(1, (v - PAINT_POINT_MIN) / PAINT_POINT_SPAN)) * 65535);
  for (let i = 0; i < count; i++) {
    view.setUint16(i * 4, q(points[i].x), true);
    view.setUint16(i * 4 + 2, q(points[i].y), true);
  }
  return toBase64(bytes);
}

export function decodePaintPoints(encoded: string): PaintPoint[] {
  const bytes = fromBase64(encoded);
  if (!bytes || bytes.length % 4 !== 0) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: PaintPoint[] = [];
  for (let i = 0; i + 3 < bytes.length && out.length < PAINT_MASK_MAX_POINTS; i += 4) {
    out.push({
      x: PAINT_POINT_MIN + (view.getUint16(i, true) / 65535) * PAINT_POINT_SPAN,
      y: PAINT_POINT_MIN + (view.getUint16(i + 2, true) / 65535) * PAINT_POINT_SPAN,
    });
  }
  return out;
}

const clampNum = (value: unknown, fallback: number, min: number, max: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};

/** One stroke as stored, checked; null when it could not render. */
export function readPaintStroke(raw: unknown, maxChars = Infinity): PaintMaskStroke | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const id = typeof s.id === 'string' ? s.id.trim() : '';
  const points = typeof s.points === 'string' ? s.points : '';
  const rx = Number(s.rx), ry = Number(s.ry);
  if (!id || id.length > 128 || !points || points.length > maxChars || !(rx > 0) || !(ry > 0)) return null;
  if (decodePaintPoints(points).length === 0) return null;
  return {
    id,
    mode: s.mode === 'restore' ? 'restore' : 'erase',
    rx: clampNum(rx, 0.02, 0.0001, 2),
    ry: clampNum(ry, 0.02, 0.0001, 2),
    softness: clampNum(s.softness, 0.5, 0, 1),
    opacity: clampNum(s.opacity, 1, 0, 1),
    points,
  };
}

/** A saved paint mask brought to the current shape, dropping what could not render; null for none. */
export function readPaintMask(raw: unknown): PaintMaskConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const strokes: PaintMaskStroke[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(m.strokes) ? m.strokes : []) {
    if (strokes.length >= PAINT_MASK_MAX_STROKES) break;
    const s = readPaintStroke(item);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    strokes.push(s);
  }
  return { enabled: m.enabled !== false, inverted: m.inverted === true, strokes };
}

/** True when a mask changes nothing (no strokes, not inverted) or is hidden. */
export function paintMaskIdle(mask: PaintMaskConfig | null | undefined): boolean {
  return !mask || mask.enabled === false || (mask.strokes.length === 0 && !mask.inverted);
}

/** Keep a dab only once the brush has moved a share of its radius (dense strokes add nothing). */
export function paintPointSpacingOk(last: PaintPoint | undefined, next: PaintPoint, rx: number, ry: number, spacing = 0.25): boolean {
  if (!last) return true;
  const dx = (next.x - last.x) / Math.max(1e-6, rx), dy = (next.y - last.y) / Math.max(1e-6, ry);
  return dx * dx + dy * dy >= spacing * spacing;
}

const cross = (a: PaintPoint, b: PaintPoint) => a.x * b.y - a.y * b.x;
type Quad = { topLeft: PaintPoint; topRight: PaintPoint; bottomRight: PaintPoint; bottomLeft: PaintPoint };

/** (u, v) of `p` in a corner quad (u along top-left -> top-right, v along top-left -> bottom-left);
 *  extrapolates past 0..1 outside it, so a dab just off the layer still lands. */
export function inverseCornerQuad(p: PaintPoint, c: Quad): PaintPoint | null {
  const a = c.topLeft, b = c.topRight, cc = c.bottomRight, d = c.bottomLeft;
  const e = { x: b.x - a.x, y: b.y - a.y };
  const f = { x: d.x - a.x, y: d.y - a.y };
  const g = { x: a.x - b.x + cc.x - d.x, y: a.y - b.y + cc.y - d.y };
  const h = { x: p.x - a.x, y: p.y - a.y };
  const k2 = cross(g, f), k1 = cross(e, f) + cross(h, g), k0 = cross(h, e);
  let v: number;
  if (Math.abs(k2) < 1e-10) {
    if (Math.abs(k1) < 1e-12) return null;
    v = -k0 / k1;
  } else {
    const disc = k1 * k1 - 4 * k0 * k2;
    if (disc < 0) return null;
    const root = Math.sqrt(disc);
    const v0 = (-k1 - root) / (2 * k2), v1 = (-k1 + root) / (2 * k2);
    const dist = (t: number) => (t < 0 ? -t : t > 1 ? t - 1 : 0);
    v = dist(v0) <= dist(v1) ? v0 : v1;
  }
  const dx = e.x + g.x * v, dy = e.y + g.y * v;
  let u: number;
  if (Math.abs(dx) >= Math.abs(dy) && Math.abs(dx) > 1e-12) u = (h.x - f.x * v) / dx;
  else if (Math.abs(dy) > 1e-12) u = (h.y - f.y * v) / dy;
  else return null;
  return Number.isFinite(u) && Number.isFinite(v) ? { x: u, y: v } : null;
}

type Region = { x: number; y: number; w: number; h: number };

function falloff(d: number, lo: number, hi: number): number {
  if (d <= lo) return 1;
  if (d >= hi) return 0;
  const u = (d - lo) / Math.max(1e-6, hi - lo);
  return 1 - u * u * (3 - 2 * u);
}

/** One stroke's coverage (0..1 per texel), dabs combined by MAX. */
function strokeCoverage(stroke: PaintMaskStroke, width: number, height: number, region: Region, cov: Float32Array): boolean {
  const pts = decodePaintPoints(stroke.points);
  if (!pts.length) return false;
  const sx = width / Math.max(1e-6, region.w), sy = height / Math.max(1e-6, region.h);
  const rxt = Math.max(0.75, (Number(stroke.rx) || 0) * sx);
  const ryt = Math.max(0.75, (Number(stroke.ry) || 0) * sy);
  const aa = 1 / Math.min(rxt, ryt);
  const soft = Math.max(0, Math.min(1, Number(stroke.softness) || 0));
  const [lo, hi] = soft > aa ? [1 - soft, 1] : [1 - aa * 0.5, 1 + aa * 0.5];
  const brush = pts.map((p) => ({ x: ((p.x - region.x) * sx) / rxt, y: ((p.y - region.y) * sy) / ryt }));
  const segments = brush.length === 1 ? [[brush[0], brush[0]]] : brush.slice(1).map((b, i) => [brush[i], b]);
  let touched = false;
  for (const [a, b] of segments) {
    const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - hi) * rxt));
    const x1 = Math.min(width, Math.ceil((Math.max(a.x, b.x) + hi) * rxt) + 1);
    const y0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - hi) * ryt));
    const y1 = Math.min(height, Math.ceil((Math.max(a.y, b.y) + hi) * ryt) + 1);
    const abx = b.x - a.x, aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    for (let y = y0; y < y1; y++) {
      const py = (y + 0.5) / ryt;
      for (let x = x0; x < x1; x++) {
        const i = y * width + x;
        if (cov[i] >= 1) continue;
        const px = (x + 0.5) / rxt;
        const apx = px - a.x, apy = py - a.y;
        const t = len2 > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby) / len2)) : 0;
        const dx = apx - abx * t, dy = apy - aby * t;
        const c = falloff(Math.sqrt(dx * dx + dy * dy), lo, hi);
        if (c > cov[i]) { cov[i] = c; touched = true; }
      }
    }
  }
  return touched;
}

/**
 * The strokes' alpha, `width` × `height` (default square), row 0 at the top (content y down):
 * 1 = shown. `region` is the part of the content the picture covers (default all of it).
 * Invert is not applied here (the caller's flag).
 */
export function paintMaskAlpha(mask: Pick<PaintMaskConfig, 'strokes'>, size: number, region: Region = { x: 0, y: 0, w: 1, h: 1 }, height = size): Float32Array {
  const width = size;
  const base = new Float32Array(width * height).fill(1);
  const cov = new Float32Array(width * height);
  for (const stroke of mask.strokes ?? []) {
    cov.fill(0);
    if (!strokeCoverage(stroke, width, height, region, cov)) continue;
    const op = Math.max(0, Math.min(1, Number.isFinite(stroke.opacity) ? stroke.opacity : 1));
    const erase = stroke.mode !== 'restore';
    for (let i = 0; i < base.length; i++) {
      const a = cov[i] * op;
      if (a <= 0) continue;
      base[i] = erase ? base[i] * (1 - a) : base[i] + (1 - base[i]) * a;
    }
  }
  return base;
}
