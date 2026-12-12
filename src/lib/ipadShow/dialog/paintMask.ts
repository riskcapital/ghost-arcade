/**
 * Export for iPad: painted masks as the 512 px PNGs the package carries (spec 2.6).
 *
 * The exporter core asks for each painted mask through `PaintMaskRasterizer`
 * (geometryMasks.ts) while it builds the plan. This paints the strokes the way the render core
 * does (native-renderer/src/paint_mask.rs): the mask starts fully shown, each stroke's dabs
 * combine by MAX into its coverage, then the stroke is laid on once at its opacity, so a 40%
 * stroke is 40% everywhere. Erase is Canvas 2D's destination-out (alpha × (1 − a)), restore its
 * source-over in white (alpha + (1 − alpha) × a); softness is a radial smoothstep falloff from
 * (1 − softness) of the radius to its edge. Worked out on a plain array so it is the same in
 * every renderer and testable; the canvas only encodes the PNG.
 *
 * White and opaque where the picture shows; the iPad reads the alpha channel, not inverted (the
 * mask's invert flag carries that).
 *
 * The rasteriser keeps every PNG it made, by package path, for the export to write into main's
 * temp folder (`ipad_export_temp_write`) before the package is written.
 */
import type { PaintMaskConfig, PaintMaskStroke } from '../../types';
import { decodePaintPoints } from '../../utils/paintMask';
import type { PaintMaskRasterizer } from '../export/geometry';
import { hashId, pathSegment } from '../export/ids';

type Region = { x: number; y: number; w: number; h: number };

/** Coverage of one stroke at distance `d` (brush-normalised) for the ramp `lo..hi`. */
function falloff(d: number, lo: number, hi: number): number {
  if (d <= lo) return 1;
  if (d >= hi) return 0;
  const u = (d - lo) / Math.max(1e-6, hi - lo);
  return 1 - u * u * (3 - 2 * u);
}

/** One stroke's coverage (0..1 per texel), dabs combined by MAX. */
function strokeCoverage(stroke: PaintMaskStroke, size: number, region: Region, cov: Float32Array): boolean {
  const pts = decodePaintPoints(stroke.points);
  if (!pts.length) return false;
  // Texels per content unit on each axis; the brush is an ellipse in texels.
  const sx = size / Math.max(1e-6, region.w), sy = size / Math.max(1e-6, region.h);
  const rxt = Math.max(0.75, (Number(stroke.rx) || 0) * sx);
  const ryt = Math.max(0.75, (Number(stroke.ry) || 0) * sy);
  const aa = 1 / Math.min(rxt, ryt);
  const soft = Math.max(0, Math.min(1, Number(stroke.softness) || 0));
  const [lo, hi] = soft > aa ? [1 - soft, 1] : [1 - aa * 0.5, 1 + aa * 0.5];
  // Brush space: texels divided by the radius on each axis (the brush is the unit circle).
  const brush = pts.map((p) => ({ x: ((p.x - region.x) * sx) / rxt, y: ((p.y - region.y) * sy) / ryt }));
  const segments = brush.length === 1 ? [[brush[0], brush[0]]] : brush.slice(1).map((b, i) => [brush[i], b]);
  let touched = false;
  for (const [a, b] of segments) {
    const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - hi) * rxt));
    const x1 = Math.min(size, Math.ceil((Math.max(a.x, b.x) + hi) * rxt) + 1);
    const y0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - hi) * ryt));
    const y1 = Math.min(size, Math.ceil((Math.max(a.y, b.y) + hi) * ryt) + 1);
    const abx = b.x - a.x, aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    for (let y = y0; y < y1; y++) {
      const py = (y + 0.5) / ryt;
      for (let x = x0; x < x1; x++) {
        const i = y * size + x;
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
 * The mask's alpha, `size` × `size`, row 0 at the top (content y down): 1 = shown. `region` is
 * the part of the content the picture covers (default all of it).
 */
export function paintMaskAlpha(mask: Pick<PaintMaskConfig, 'strokes'>, size: number, region: Region = { x: 0, y: 0, w: 1, h: 1 }): Float32Array {
  const base = new Float32Array(size * size).fill(1);
  const cov = new Float32Array(size * size);
  for (const stroke of mask.strokes ?? []) {
    cov.fill(0);
    if (!strokeCoverage(stroke, size, region, cov)) continue;
    const op = Math.max(0, Math.min(1, Number.isFinite(stroke.opacity) ? stroke.opacity : 1));
    const erase = stroke.mode !== 'restore';
    for (let i = 0; i < base.length; i++) {
      const a = cov[i] * op;
      if (a <= 0) continue;
      // destination-out / source-over (white) on the alpha channel.
      base[i] = erase ? base[i] * (1 - a) : base[i] + (1 - base[i]) * a;
    }
  }
  return base;
}

/** Package path of a layer's painted mask (`region` gets its own file). */
export function paintMaskPath(layerId: string, region?: Region): string {
  const tail = region ? `-${hashId(JSON.stringify([region.x, region.y, region.w, region.h].map((v) => Math.round(v * 1e4))))}` : '';
  return `media/masks/${pathSegment(layerId)}${tail}.png`;
}

/** PNG bytes of an alpha mask, through a Canvas 2D (white, alpha = the mask). */
export type PngEncoder = (alpha: Float32Array, size: number) => Uint8Array | null;

export const canvasPngEncoder: PngEncoder = (alpha, size) => {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < alpha.length; i++) {
    const o = i * 4;
    image.data[o] = 255; image.data[o + 1] = 255; image.data[o + 2] = 255;
    image.data[o + 3] = Math.round(Math.max(0, Math.min(1, alpha[i])) * 255);
  }
  ctx.putImageData(image, 0, 0);
  const url = canvas.toDataURL('image/png');
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

export interface PaintMaskCollector {
  rasterize: PaintMaskRasterizer;
  /** The PNGs made so far, by package path. */
  files: Map<string, Uint8Array>;
}

/** A rasteriser that keeps what it made (and reuses it while the strokes are unchanged). */
export function createPaintMaskCollector(encode: PngEncoder = canvasPngEncoder): PaintMaskCollector {
  const files = new Map<string, Uint8Array>();
  const made = new Map<string, string>();
  const rasterize: PaintMaskRasterizer = (paintMask, request) => {
    const file = paintMaskPath(request.layerId, request.region);
    const key = `${file}\n${request.size}\n${JSON.stringify(paintMask.strokes)}`;
    if (made.get(file) === key && files.has(file)) return { file };
    const png = encode(paintMaskAlpha(paintMask, request.size, request.region), request.size);
    if (!png) return null;
    files.set(file, png);
    made.set(file, key);
    return { file };
  };
  return { rasterize, files };
}
