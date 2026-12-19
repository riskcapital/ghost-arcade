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
import { paintMaskAlpha } from '../../sync/paintMaskShared';
import type { PaintMaskRasterizer } from '../export/geometry';
import { hashId, pathSegment } from '../export/ids';

type Region = { x: number; y: number; w: number; h: number };

/** The mask's alpha (shared with the iPad app, sync/paintMaskShared.ts): 1 = shown, row 0 at the top. */
export { paintMaskAlpha };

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
