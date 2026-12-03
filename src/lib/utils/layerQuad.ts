import type { MeshWarpGrid, Point2D, WarpCorners } from '../types';
import { evaluateMeshGrid, invertLayerMesh } from './meshWarp';

/**
 * Layer positions and canvas positions.
 *
 * A layer is pinned to the canvas by its four corners. A position on the
 * layer (layer UV: 0..1, y up, 1 at the top) lands on the canvas (0..1, y
 * up) by bilinear interpolation across that quad, or, for a layer set to
 * Perspective (cornerPerspective, corner warp), by the homography the
 * render core uses: straight lines stay straight and the far side of a
 * wall foreshortens. A mesh, when the layer has one, bends layer UV first.
 * These are the maps the handles draw with, so the handles, the arrow keys
 * and the snapping move points where the render puts them.
 */

/** Whether a layer's corners pin it with a homography (as the render core draws it). */
export function layerUsesPerspective(layer: { warpMode?: string; cornerPerspective?: boolean } | null | undefined): boolean {
  return !!layer && layer.warpMode !== 'mesh' && layer.cornerPerspective === true;
}

type Homography = [number, number, number, number, number, number, number, number, number];

/** The unit square (u right, v up) onto the quad: (0,0) bottom-left .. (1,1) top-right. */
function squareToQuad(c: WarpCorners): Homography | null {
  const x0 = c.bottomLeft.x, y0 = c.bottomLeft.y, x1 = c.bottomRight.x, y1 = c.bottomRight.y;
  const x2 = c.topRight.x, y2 = c.topRight.y, x3 = c.topLeft.x, y3 = c.topLeft.y;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-12 || Math.abs(dy3) > 1e-12) {
    const den = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(den) < 1e-14) return null;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

function applyHomography(m: Homography, u: number, v: number): Point2D | null {
  const w = m[6] * u + m[7] * v + m[8];
  if (Math.abs(w) < 1e-12) return null;
  return { x: (m[0] * u + m[1] * v + m[2]) / w, y: (m[3] * u + m[4] * v + m[5]) / w };
}

function invert3(m: Homography): Homography | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-14) return null;
  const k = 1 / det;
  return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k];
}

/** Layer UV → canvas through the corner pin (perspective: the homography). */
export function quadPoint(c: WarpCorners, u: number, v: number, perspective = false): Point2D {
  if (perspective) {
    const m = squareToQuad(c);
    const p = m && applyHomography(m, u, v);
    if (p) return p;
  }
  const u1 = 1 - u;
  const v1 = 1 - v;
  return {
    x: c.bottomLeft.x * u1 * v1 + c.bottomRight.x * u * v1 + c.topLeft.x * u1 * v + c.topRight.x * u * v,
    y: c.bottomLeft.y * u1 * v1 + c.bottomRight.y * u * v1 + c.topLeft.y * u1 * v + c.topRight.y * u * v,
  };
}

/**
 * Canvas → layer UV through the corner pin. Not clamped: a position past
 * the quad continues it. Null when the quad is folded flat there.
 */
export function quadInverse(c: WarpCorners, p: Point2D, guess: Point2D = { x: 0.5, y: 0.5 }, perspective = false): Point2D | null {
  if (perspective) {
    const m = squareToQuad(c);
    const inv = m && invert3(m);
    const uv = inv && applyHomography(inv, p.x, p.y);
    if (uv && Number.isFinite(uv.x) && Number.isFinite(uv.y)) return uv;
  }
  let u = guess.x;
  let v = guess.y;
  for (let i = 0; i < 24; i++) {
    const m = quadPoint(c, u, v);
    const ex = p.x - m.x;
    const ey = p.y - m.y;
    if (ex * ex + ey * ey < 1e-26) break;
    const v1 = 1 - v;
    const u1 = 1 - u;
    const dxdu = (c.bottomRight.x - c.bottomLeft.x) * v1 + (c.topRight.x - c.topLeft.x) * v;
    const dydu = (c.bottomRight.y - c.bottomLeft.y) * v1 + (c.topRight.y - c.topLeft.y) * v;
    const dxdv = (c.topLeft.x - c.bottomLeft.x) * u1 + (c.topRight.x - c.bottomRight.x) * u;
    const dydv = (c.topLeft.y - c.bottomLeft.y) * u1 + (c.topRight.y - c.bottomRight.y) * u;
    const det = dxdu * dydv - dxdv * dydu;
    if (Math.abs(det) < 1e-14) return null;
    u += (ex * dydv - ey * dxdv) / det;
    v += (dxdu * ey - dydu * ex) / det;
  }
  return Number.isFinite(u) && Number.isFinite(v) ? { x: u, y: v } : null;
}

/** Layer UV → canvas, through the mesh (when there is one) and the corners. */
export function layerUvToCanvas(corners: WarpCorners, mesh: MeshWarpGrid | null, uv: Point2D, perspective = false): Point2D {
  const m = mesh ? evaluateMeshGrid(mesh, uv.x, uv.y) : uv;
  return quadPoint(corners, m.x, m.y, perspective);
}

/**
 * Canvas → layer UV: back through the corners, then the mesh. Off the mesh
 * (a point dragged past its edge) the mesh map, which continues outward,
 * is solved from the nearest guess.
 */
export function canvasToLayerUv(corners: WarpCorners, mesh: MeshWarpGrid | null, p: Point2D, perspective = false): Point2D | null {
  const local = quadInverse(corners, p, { x: 0.5, y: 0.5 }, perspective);
  if (!local || !mesh) return local;
  const hit = invertLayerMesh(mesh, local);
  if (hit) return hit;
  let u = local.x;
  let v = local.y;
  const h = 1e-4;
  for (let i = 0; i < 12; i++) {
    const q = evaluateMeshGrid(mesh, u, v);
    const ex = local.x - q.x;
    const ey = local.y - q.y;
    if (ex * ex + ey * ey < 1e-14) break;
    const pu = evaluateMeshGrid(mesh, u + h, v);
    const pv = evaluateMeshGrid(mesh, u, v + h);
    const a = (pu.x - q.x) / h, b = (pv.x - q.x) / h, c = (pu.y - q.y) / h, d = (pv.y - q.y) / h;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-10) return local;
    u += (ex * d - ey * b) / det;
    v += (a * ey - c * ex) / det;
  }
  return Number.isFinite(u) && Number.isFinite(v) ? { x: u, y: v } : local;
}
