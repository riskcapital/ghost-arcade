/**
 * Export for iPad: a layer's warp as an iPad surface warp (spec 2.3, 2.4).
 *
 * The desktop's forward map for content position (u, v) (0..1, v down) is
 *   F(u, v) = toProgram( C( M(u, 1 − v) ) )
 * with M the layer's render mesh (`evaluateMeshGrid`: rest lattice and
 * curves included) and C its corner pin as the core draws it (bilinear, or a
 * homography for a Perspective layer: `layerUvToCanvas`). `toProgram` is the
 * flatten to the chosen Screen (affine).
 *
 * The iPad draws a quad projectively and a mesh as bilinear or Coons cells
 * (iPad `mapping/meshGrid.ts` `evaluate`, ported below as `ipadWarpPoint`).
 * A warp is copied when that is exact, else resampled and measured on a
 * 33 × 33 grid in program pixels, adding density up to 9 a side while the
 * error is over 0.75 px.
 */
import type { Layer, MeshWarpGrid, Point2D, WarpCorners } from '../../types';
import type { MeshTangent, Pt } from '../ipadShowSchema';
import { layerRenderMeshGrid, meshGridHasTangents, meshHasRest } from '../../utils/meshWarp';
import { layerUsesPerspective, layerUvToCanvas } from '../../utils/layerQuad';

/** The iPad's mesh limit and the error the export accepts, in program pixels. */
export const IPAD_MESH_MAX = 9;
export const WARP_ERROR_LIMIT_PX = 0.75;
/** Measuring grid (spec 2.4). */
export const WARP_MEASURE_STEPS = 33;

/** An iPad surface warp: the corners of a projective quad, or a lattice. */
export type IpadWarp =
  | { kind: 'quad'; corners: [Pt, Pt, Pt, Pt] }
  | { kind: 'mesh'; grid: { cols: number; rows: number }; points: Pt[]; bezier?: boolean; tangents?: (MeshTangent | null)[] };

export type ProgramSize = { width: number; height: number };

// ── The iPad's warp, as its renderer evaluates it ──────────────────────────

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const finite = (p: Pt | undefined | null): p is Pt => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

/** Projective interpolation of the quad TL, TR, BR, BL (iPad `quadPoint`). */
export function ipadQuadPoint(c: readonly Pt[], u: number, v: number): Pt {
  const [a, b, d, e] = c;
  const dx1 = b.x - d.x, dx2 = e.x - d.x, dy1 = b.y - d.y, dy2 = e.y - d.y;
  const dx3 = a.x - b.x + d.x - e.x, dy3 = a.y - b.y + d.y - e.y, det = dx1 * dy2 - dx2 * dy1;
  const g = Math.abs(det) > 1e-8 ? (dx3 * dy2 - dx2 * dy3) / det : 0;
  const h = Math.abs(det) > 1e-8 ? (dx1 * dy3 - dx3 * dy1) / det : 0;
  const den = g * u + h * v + 1;
  return {
    x: ((b.x - a.x + g * b.x) * u + (e.x - a.x + h * e.x) * v + a.x) / den,
    y: ((b.y - a.y + g * b.y) * u + (e.y - a.y + h * e.y) * v + a.y) / den,
  };
}

function meshHasCurves(w: Extract<IpadWarp, { kind: 'mesh' }>): boolean {
  return !!w.bezier && Array.isArray(w.tangents)
    && w.tangents.some((t) => !!t && (finite(t.right) || finite(t.down) || finite(t.left) || finite(t.up)));
}

function resolveTangent(w: Extract<IpadWarp, { kind: 'mesh' }>, index: number) {
  const { cols, rows } = w.grid;
  const col = index % cols, row = Math.floor(index / cols);
  const p = w.points[index];
  const stored = w.tangents?.[index] ?? null;
  const chord = (c: number, r: number): Pt => {
    if (c < 0 || r < 0 || c >= cols || r >= rows) return { x: 0, y: 0 };
    const q = w.points[r * cols + c];
    return { x: (q.x - p.x) / 3, y: (q.y - p.y) / 3 };
  };
  const neg = (t: Pt): Pt => ({ x: -t.x, y: -t.y });
  return {
    right: finite(stored?.right) ? stored!.right! : finite(stored?.left) ? neg(stored!.left!) : chord(col + 1, row),
    left: finite(stored?.left) ? stored!.left! : finite(stored?.right) ? neg(stored!.right!) : chord(col - 1, row),
    down: finite(stored?.down) ? stored!.down! : finite(stored?.up) ? neg(stored!.up!) : chord(col, row + 1),
    up: finite(stored?.up) ? stored!.up! : finite(stored?.down) ? neg(stored!.down!) : chord(col, row - 1),
  };
}

function edgePoint(w: Extract<IpadWarp, { kind: 'mesh' }>, a: number, b: number, t: number, curved: boolean): Pt {
  const pa = w.points[a], pb = w.points[b];
  if (!curved) return lerp(pa, pb, t);
  const ta = resolveTangent(w, a), tb = resolveTangent(w, b);
  const horizontal = b - a === 1 && Math.floor(a / w.grid.cols) === Math.floor(b / w.grid.cols);
  const p1 = horizontal ? { x: pa.x + ta.right.x, y: pa.y + ta.right.y } : { x: pa.x + ta.down.x, y: pa.y + ta.down.y };
  const p2 = horizontal ? { x: pb.x + tb.left.x, y: pb.y + tb.left.y } : { x: pb.x + tb.up.x, y: pb.y + tb.up.y };
  const s = 1 - t, w0 = s * s * s, w1 = 3 * s * s * t, w2 = 3 * s * t * t, w3 = t * t * t;
  return { x: w0 * pa.x + w1 * p1.x + w2 * p2.x + w3 * pb.x, y: w0 * pa.y + w1 * p1.y + w2 * p2.y + w3 * pb.y };
}

/** Where content (u, v) (0..1, v down) lands on the program: the iPad's `evaluate`. */
export function ipadWarpPoint(w: IpadWarp, u: number, v: number): Pt {
  if (w.kind === 'quad') return ipadQuadPoint(w.corners, u, v);
  const { cols, rows } = w.grid;
  const gx = Math.max(0, Math.min(cols - 1, u * (cols - 1)));
  const gy = Math.max(0, Math.min(rows - 1, v * (rows - 1)));
  const col = Math.min(cols - 2, Math.floor(gx)), row = Math.min(rows - 2, Math.floor(gy));
  const fu = gx - col, fv = gy - row;
  const ia = row * cols + col, ib = ia + 1, id = ia + cols, ic = id + 1;
  const a = w.points[ia], b = w.points[ib], c = w.points[ic], d = w.points[id];
  const bilinear = lerp(lerp(a, b, fu), lerp(d, c, fu), fv);
  const curved = meshHasCurves(w);
  if (!curved) return bilinear;
  const top = edgePoint(w, ia, ib, fu, true), bottom = edgePoint(w, id, ic, fu, true);
  const left = edgePoint(w, ia, id, fv, true), right = edgePoint(w, ib, ic, fv, true);
  return {
    x: (1 - fv) * top.x + fv * bottom.x + (1 - fu) * left.x + fu * right.x - bilinear.x,
    y: (1 - fv) * top.y + fv * bottom.y + (1 - fu) * left.y + fu * right.y - bilinear.y,
  };
}

// ── The desktop's warp ────────────────────────────────────────────────────

const DEFAULT_CORNERS: WarpCorners = {
  topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 },
};

/** The layer's corners with every value finite (the default quad fills in). */
export function layerCorners(layer: Pick<Layer, 'corners'>): WarpCorners {
  const c = layer.corners;
  const pick = (p: Point2D | undefined, d: Point2D) =>
    p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : d;
  return {
    topLeft: pick(c?.topLeft, DEFAULT_CORNERS.topLeft),
    topRight: pick(c?.topRight, DEFAULT_CORNERS.topRight),
    bottomLeft: pick(c?.bottomLeft, DEFAULT_CORNERS.bottomLeft),
    bottomRight: pick(c?.bottomRight, DEFAULT_CORNERS.bottomRight),
  };
}

/** The pieces of a layer's warp as the core draws it. */
export type DesktopWarp = { corners: WarpCorners; mesh: MeshWarpGrid | null; perspective: boolean };

export function desktopWarp(layer: Pick<Layer, 'corners' | 'warpMode' | 'meshGrid' | 'cornerPerspective'>): DesktopWarp {
  return { corners: layerCorners(layer), mesh: layerRenderMeshGrid(layer), perspective: layerUsesPerspective(layer) };
}

/** Layer quad-local point (y up) → output frame (y up), through the corner pin only. */
export function cornerPoint(w: DesktopWarp, p: Point2D): Point2D {
  return layerUvToCanvas(w.corners, null, p, w.perspective);
}

/** Content (u, v) (v down) → output frame (y up), through the mesh and the corners. */
export function desktopContentPoint(w: DesktopWarp, u: number, v: number): Point2D {
  return layerUvToCanvas(w.corners, w.mesh, { x: u, y: 1 - v }, w.perspective);
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** True when the corner pin is affine (a parallelogram), so it maps lines and curves exactly. */
export function cornersAreAffine(c: WarpCorners): boolean {
  return near(c.topLeft.x + c.bottomRight.x, c.topRight.x + c.bottomLeft.x)
    && near(c.topLeft.y + c.bottomRight.y, c.topRight.y + c.bottomLeft.y);
}

// ── Fitting ───────────────────────────────────────────────────────────────

export type WarpFit = {
  warp: IpadWarp;
  /** Largest distance between the desktop's and the iPad's warp, program px. */
  warpError: number;
  /** The desktop lattice (null for a plain corner pin). */
  desktopGrid: { cols: number; rows: number } | null;
  /** How it was made: an exact copy, or resampled and measured. */
  method: 'quad' | 'copy' | 'resample';
  /** Some point lies past the iPad's −0.5…1.5 range and will be clamped there. */
  clamped: boolean;
  /** Nothing of the surface reaches the program frame. */
  outside: boolean;
  /** The surface's bounding box on the program (0..1, y down). */
  bounds: { x: number; y: number; w: number; h: number };
  /** A mesh resting on part of the layer (a rest lattice) shows only that part:
   *  the box of content (0..1, y down) the iPad lattice spans. Absent: all of it. */
  contentBox?: ContentBox;
};

export type ContentBox = { x: number; y: number; w: number; h: number };

type Map2 = (p: Point2D) => Point2D;

/** Program pixels between two program points. */
const pxDistance = (a: Pt, b: Pt, size: ProgramSize) => Math.hypot((a.x - b.x) * size.width, (a.y - b.y) * size.height);

/** The forward map sampled once on the measuring grid; null where the desktop draws nothing. */
function sampleForward(F: (u: number, v: number) => Pt, drawn: (u: number, v: number) => boolean = () => true): (Pt | null)[] {
  const n = WARP_MEASURE_STEPS;
  const out: (Pt | null)[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out.push(drawn(i / (n - 1), j / (n - 1)) ? F(i / (n - 1), j / (n - 1)) : null);
  return out;
}

/** Largest distance, in program px, between sampled F and the iPad warp. */
export function measureWarpError(samples: readonly (Pt | null)[], warp: IpadWarp, size: ProgramSize): number {
  const n = WARP_MEASURE_STEPS;
  let worst = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const s = samples[j * n + i];
      if (!s) continue;
      const d = pxDistance(s, ipadWarpPoint(warp, i / (n - 1), j / (n - 1)), size);
      if (d > worst) worst = d;
    }
  }
  return worst;
}

/** The rest lattice's outline (layer UV, y up), walked around its border. */
function restOutline(mesh: MeshWarpGrid): Point2D[] {
  const rest = mesh.rest!;
  const out: Point2D[] = [];
  for (let c = 0; c < mesh.cols; c++) out.push(rest[0][c]);
  for (let r = 1; r < mesh.rows; r++) out.push(rest[r][mesh.cols - 1]);
  for (let c = mesh.cols - 2; c >= 0; c--) out.push(rest[mesh.rows - 1][c]);
  for (let r = mesh.rows - 2; r >= 1; r--) out.push(rest[r][0]);
  return out;
}

function insidePolygon(poly: readonly Point2D[], p: Point2D): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** A lattice of F at the even content lattice, with tangents from F's slope when `curved`
 *  (the iPad's own `resample` rule: slope × cell / 3, right and down). */
export function resampleWarp(F: (u: number, v: number) => Pt, cols: number, rows: number, curved: boolean): Extract<IpadWarp, { kind: 'mesh' }> {
  const points: Pt[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) points.push(F(c / (cols - 1), r / (rows - 1)));
  const warp: Extract<IpadWarp, { kind: 'mesh' }> = { kind: 'mesh', grid: { cols, rows }, points };
  if (!curved) return warp;
  const du = 1 / (cols - 1), dv = 1 / (rows - 1), h = 1e-3;
  const slope = (u: number, v: number, alongU: boolean): Pt => {
    const at = alongU ? u : v;
    const lo = Math.max(0, at - h), hi = Math.min(1, at + h);
    const p0 = alongU ? F(lo, v) : F(u, lo);
    const p1 = alongU ? F(hi, v) : F(u, hi);
    const k = 1 / Math.max(1e-6, hi - lo);
    return { x: (p1.x - p0.x) * k, y: (p1.y - p0.y) * k };
  };
  warp.bezier = true;
  warp.tangents = points.map((_, i) => {
    const u = (i % cols) * du, v = Math.floor(i / cols) * dv;
    const a = slope(u, v, true), b = slope(u, v, false);
    return { right: { x: (a.x * du) / 3, y: (a.y * du) / 3 }, down: { x: (b.x * dv) / 3, y: (b.y * dv) / 3 } };
  });
  return warp;
}

/** Solve A x = b (n × n, row-major) by Gaussian elimination with partial pivoting. */
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M = A.slice(), x = b.slice();
  for (let k = 0; k < n; k++) {
    let piv = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i * n + k]) > Math.abs(M[piv * n + k])) piv = i;
    if (Math.abs(M[piv * n + k]) < 1e-14) return null;
    if (piv !== k) {
      for (let j = 0; j < n; j++) { const t = M[k * n + j]; M[k * n + j] = M[piv * n + j]; M[piv * n + j] = t; }
      const t = x[k]; x[k] = x[piv]; x[piv] = t;
    }
    for (let i = k + 1; i < n; i++) {
      const f = M[i * n + k] / M[k * n + k];
      if (!f) continue;
      for (let j = k; j < n; j++) M[i * n + j] -= f * M[k * n + j];
      x[i] -= f * x[k];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i];
    for (let j = i + 1; j < n; j++) sum -= M[i * n + j] * x[j];
    x[i] = sum / M[i * n + i];
  }
  return x;
}

/**
 * A straight lattice fitted to F by least squares over the measured samples
 * instead of through F at its nodes: bilinear cells cannot follow the
 * desktop's finer cells, and spreading the difference halves the worst of it.
 * A light pull toward the interpolated nodes keeps nodes with no samples in place.
 */
function leastSquaresLattice(start: Extract<IpadWarp, { kind: 'mesh' }>, samples: readonly (Pt | null)[]): Extract<IpadWarp, { kind: 'mesh' }> {
  const { cols, rows } = start.grid;
  const n = cols * rows, steps = WARP_MEASURE_STEPS;
  const A = new Float64Array(n * n), bx = new Float64Array(n), by = new Float64Array(n);
  const LAMBDA = 1e-3;
  for (let k = 0; k < n; k++) { A[k * n + k] += LAMBDA; bx[k] += LAMBDA * start.points[k].x; by[k] += LAMBDA * start.points[k].y; }
  for (let j = 0; j < steps; j++) {
    for (let i = 0; i < steps; i++) {
      const s = samples[j * steps + i];
      if (!s) continue;
      const gx = Math.min(cols - 1, (i / (steps - 1)) * (cols - 1)), gy = Math.min(rows - 1, (j / (steps - 1)) * (rows - 1));
      const col = Math.min(cols - 2, Math.floor(gx)), row = Math.min(rows - 2, Math.floor(gy));
      const fu = gx - col, fv = gy - row;
      const idx = [row * cols + col, row * cols + col + 1, (row + 1) * cols + col, (row + 1) * cols + col + 1];
      const wts = [(1 - fu) * (1 - fv), fu * (1 - fv), (1 - fu) * fv, fu * fv];
      for (let a = 0; a < 4; a++) {
        bx[idx[a]] += wts[a] * s.x;
        by[idx[a]] += wts[a] * s.y;
        for (let c = 0; c < 4; c++) A[idx[a] * n + idx[c]] += wts[a] * wts[c];
      }
    }
  }
  const x = solve(A, bx, n), y = solve(A, by, n);
  if (!x || !y) return start;
  return { kind: 'mesh', grid: { cols, rows }, points: Array.from({ length: n }, (_, k) => ({ x: x[k], y: y[k] })) };
}

/** The linear part of an affine map, from its images of three points. */
function linearPart(map: Map2): (t: Pt) => Pt {
  const o = map({ x: 0, y: 0 }), ex = map({ x: 1, y: 0 }), ey = map({ x: 0, y: 1 });
  return (t) => ({ x: (ex.x - o.x) * t.x + (ey.x - o.x) * t.y, y: (ex.y - o.y) * t.x + (ey.y - o.y) * t.y });
}

function boundsOf(points: readonly Pt[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1 };
}

function finish(fit: Omit<WarpFit, 'clamped' | 'outside' | 'bounds'>, samples: readonly (Pt | null)[]): WarpFit {
  const pts = fit.warp.kind === 'quad' ? fit.warp.corners : fit.warp.points;
  const clamped = pts.some((p) => p.x < -0.5 || p.x > 1.5 || p.y < -0.5 || p.y > 1.5);
  const drawn = samples.filter((p): p is Pt => !!p);
  const b = boundsOf(drawn.length ? drawn : pts);
  const outside = b.x1 <= 0 || b.y1 <= 0 || b.x0 >= 1 || b.y0 >= 1;
  const bounds = { x: b.x0, y: b.y0, w: Math.max(0, b.x1 - b.x0), h: Math.max(0, b.y1 - b.y0) };
  return { ...fit, warpError: Math.round(fit.warpError * 1000) / 1000, clamped, outside, bounds };
}

/**
 * The iPad warp for a layer, drawn on the program through `toProgram`
 * (output frame, y up → program, y down).
 */
export function fitLayerWarp(
  layer: Pick<Layer, 'corners' | 'warpMode' | 'meshGrid' | 'cornerPerspective'>,
  toProgram: Map2,
  size: ProgramSize,
): WarpFit {
  const w = desktopWarp(layer);
  const F = (u: number, v: number): Pt => toProgram(desktopContentPoint(w, u, v));
  const samples = sampleForward(F);
  const c = w.corners;
  const affine = cornersAreAffine(c);

  if (!w.mesh) {
    const corners: [Pt, Pt, Pt, Pt] = [F(0, 0), F(1, 0), F(1, 1), F(0, 1)];
    const quad: IpadWarp = { kind: 'quad', corners };
    // A homography, or a bilinear map of a parallelogram, is the iPad's quad exactly.
    if (w.perspective || affine) return finish({ warp: quad, warpError: 0, desktopGrid: null, method: 'quad' }, samples);
    // A bilinear keystone: the projective quad bends straight lines the core keeps
    // straight. Close enough stays a quad; otherwise a 2 × 2 lattice is the bilinear map exactly.
    const quadError = measureWarpError(samples, quad, size);
    if (quadError <= WARP_ERROR_LIMIT_PX) return finish({ warp: quad, warpError: quadError, desktopGrid: null, method: 'quad' }, samples);
    const lattice = resampleWarp(F, 2, 2, false);
    return finish({ warp: lattice, warpError: measureWarpError(samples, lattice, size), desktopGrid: null, method: 'resample' }, samples);
  }

  const mesh = w.mesh;
  const curved = meshGridHasTangents(mesh);
  const desktopGrid = { cols: mesh.cols, rows: mesh.rows };
  // Copy: the lattice fits, rests on the whole layer, and the corner pin is affine
  // (with the flatten, an affine map takes points and handles over exactly).
  if (mesh.cols <= IPAD_MESH_MAX && mesh.rows <= IPAD_MESH_MAX && !meshHasRest(mesh) && affine) {
    const T: Map2 = (p) => toProgram(cornerPoint(w, p));
    const L = linearPart(T);
    const points: Pt[] = [];
    for (let r = 0; r < mesh.rows; r++) for (let col = 0; col < mesh.cols; col++) points.push(T(mesh.points[r][col]));
    const warp: Extract<IpadWarp, { kind: 'mesh' }> = { kind: 'mesh', grid: { cols: mesh.cols, rows: mesh.rows }, points };
    if (curved) {
      warp.bezier = true;
      warp.tangents = [];
      for (let r = 0; r < mesh.rows; r++) {
        for (let col = 0; col < mesh.cols; col++) {
          const t = mesh.tangents?.[r]?.[col];
          const out: MeshTangent = {};
          for (const side of ['right', 'down', 'left', 'up'] as const) {
            const v = t?.[side];
            if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) out[side] = L(v);
          }
          warp.tangents.push(Object.keys(out).length ? out : null);
        }
      }
    }
    return finish({ warp, warpError: measureWarpError(samples, warp, size), desktopGrid, method: 'copy' }, samples);
  }

  // A rest lattice shows only its part of the layer: the iPad lattice spans that
  // part's box (content outside it is not drawn on the desktop, so it is not measured).
  let G = F;
  let measured = samples;
  let contentBox: ContentBox | undefined;
  if (meshHasRest(mesh)) {
    const outline = restOutline(mesh);
    const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
    const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(1, Math.max(...xs));
    const y0 = Math.max(0, 1 - Math.max(...ys)), y1 = Math.min(1, 1 - Math.min(...ys));
    if (x1 - x0 > 1e-3 && y1 - y0 > 1e-3) {
      const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      contentBox = box;
      const drawn = (s: number, t: number) => insidePolygon(outline, { x: box.x + s * box.w, y: 1 - (box.y + t * box.h) });
      // Past the lattice the desktop draws nothing and a curved cell continued outward
      // runs off: there the lattice takes the straight cells' continuation instead.
      const straightMesh: MeshWarpGrid = { rows: mesh.rows, cols: mesh.cols, points: mesh.points, rest: mesh.rest };
      const straightWarp: DesktopWarp = { ...w, mesh: straightMesh };
      G = (s, t) => {
        const u = box.x + s * box.w, v = box.y + t * box.h;
        return drawn(s, t) ? F(u, v) : toProgram(desktopContentPoint(straightWarp, u, v));
      };
      measured = sampleForward(G, drawn);
    }
  }

  // Resample at the desktop's density (capped), then add density while the error is too big.
  let cols = Math.min(IPAD_MESH_MAX, mesh.cols), rows = Math.min(IPAD_MESH_MAX, mesh.rows);
  const best = (cc: number, rr: number) => {
    // Straight cells for a straight mesh unless curves do clearly better.
    let straight = resampleWarp(G, cc, rr, false);
    let straightError = measureWarpError(measured, straight, size);
    if (straightError > WARP_ERROR_LIMIT_PX * 0.5) {
      const fitted = leastSquaresLattice(straight, measured);
      const fittedError = measureWarpError(measured, fitted, size);
      if (fittedError < straightError) { straight = fitted; straightError = fittedError; }
    }
    if (!curved && straightError <= WARP_ERROR_LIMIT_PX) return { warp: straight, error: straightError };
    const bent = resampleWarp(G, cc, rr, true);
    const bentError = measureWarpError(measured, bent, size);
    return bentError < straightError ? { warp: bent, error: bentError } : { warp: straight, error: straightError };
  };
  let current = best(cols, rows);
  while (current.error > WARP_ERROR_LIMIT_PX && (cols < IPAD_MESH_MAX || rows < IPAD_MESH_MAX)) {
    const wider = cols < IPAD_MESH_MAX ? best(cols + 1, rows) : null;
    const taller = rows < IPAD_MESH_MAX ? best(cols, rows + 1) : null;
    if (wider && (!taller || wider.error <= taller.error)) { cols += 1; current = wider; } else if (taller) { rows += 1; current = taller; }
  }
  return finish({ warp: current.warp, warpError: current.error, desktopGrid, method: 'resample', ...(contentBox ? { contentBox } : {}) }, measured);
}
