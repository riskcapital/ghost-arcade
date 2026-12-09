/**
 * Mapping edits a paired iPad sends (Ghost Arcade Pro's "Edit the desktop"): a layer's whole mask
 * (`layer_mask`) and one mesh point's Bezier tangents (`mesh_tangents`). Checked here before they
 * reach the project: finite numbers in range, a bounded number of shapes and points, nothing else.
 */
import type { BezierPoint, MaskConfig, MeshPointTangents, Point2D } from '../types';

export const REMOTE_MASK_CAPS = { shapes: 16, points: 256 } as const;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const point = (v: unknown, lo = -2, hi = 3): Point2D | null =>
  v && typeof v === 'object' && finite((v as Point2D).x) && finite((v as Point2D).y)
    ? { x: clamp((v as Point2D).x, lo, hi), y: clamp((v as Point2D).y, lo, hi) }
    : null;

/** A mask from the iPad (null clears the layer's mask; undefined: not a valid mask, ignore the message). */
export function sanitizeRemoteMask(v: unknown): MaskConfig | null | undefined {
  if (v === null) return null;
  if (!v || typeof v !== 'object') return undefined;
  const m = v as Record<string, unknown>;
  if (!Array.isArray(m.shapes)) return undefined;
  const shapes: MaskConfig['shapes'] = [];
  for (const s of m.shapes.slice(0, REMOTE_MASK_CAPS.shapes)) {
    if (!s || typeof s !== 'object' || !Array.isArray((s as { points?: unknown }).points)) continue;
    const points: BezierPoint[] = [];
    for (const q of ((s as { points: unknown[] }).points).slice(0, REMOTE_MASK_CAPS.points)) {
      const a = point(q);
      if (!a) continue;
      const cpIn = point((q as BezierPoint).cpIn), cpOut = point((q as BezierPoint).cpOut);
      points.push({ ...a, ...(cpIn ? { cpIn } : {}), ...(cpOut ? { cpOut } : {}) });
    }
    if (points.length) shapes.push({ points, closed: (s as { closed?: unknown }).closed !== false });
  }
  return {
    enabled: m.enabled !== false,
    inverted: m.inverted === true,
    feather: finite(m.feather) ? clamp(m.feather, 0, 1) : 0,
    shapes,
  };
}

/** One mesh point's tangents from the iPad (null straightens the point; undefined: invalid). */
export function sanitizeRemoteTangents(v: unknown): MeshPointTangents | null | undefined {
  if (v === null) return null;
  if (!v || typeof v !== 'object') return undefined;
  const out: MeshPointTangents = {};
  for (const side of ['right', 'down', 'left', 'up'] as const) {
    const p = point((v as MeshPointTangents)[side], -2, 2);
    if (p) out[side] = p;
  }
  return Object.keys(out).length ? out : null;
}
