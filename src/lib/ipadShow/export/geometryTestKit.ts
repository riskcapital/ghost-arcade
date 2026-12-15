/**
 * Test support for the geometry tests: the iPad's own warp and mask code
 * (copied from the iPad app's `mapping/meshGrid.ts`, `pathGeometry.ts` and
 * the combining rule of `coverage.ts`), so the checks do not lean on the
 * exporter's port, and the generated layers the pass criteria name.
 */
import type { Layer, MeshWarpGrid, Point2D, WarpCorners } from '../../types';
import { createLayer, createMeshGrid } from '../../types';
import type { IpadMask, IpadSurface, PathPt } from '../ipadShowSchema';
import { fittedMeshGrid } from '../../utils/meshShapeFit';

type Point = { x: number; y: number };
type GridSize = { cols: number; rows: number };
type MeshTangent = { right?: Point; down?: Point; left?: Point; up?: Point };
type WarpGeometry = { mode: 'corners' | 'mesh'; points: Point[]; grid?: GridSize; bezier?: boolean; tangents?: (MeshTangent | null)[] };

// ── iPad mapping/meshGrid.ts (evaluate and what it needs) ──────────────────

const LEGACY: GridSize = { cols: 3, rows: 3 };
function gridOf(s: Pick<WarpGeometry, 'grid' | 'points'>): GridSize {
  const g = s.grid;
  if (g && g.cols * g.rows === s.points.length) return { cols: g.cols, rows: g.rows };
  return LEGACY;
}
function cornerIndices(g: GridSize): [number, number, number, number] {
  return [0, g.cols - 1, g.cols * g.rows - 1, (g.rows - 1) * g.cols];
}
function cornerPoints(s: WarpGeometry): [Point, Point, Point, Point] {
  const [a, b, c, d] = cornerIndices(gridOf(s));
  return [s.points[a], s.points[b], s.points[c], s.points[d]];
}
const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const scale = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
const finite = (p: Point | undefined | null): p is Point => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

function quadPoint(c: Point[], u: number, v: number): Point {
  const [a, b, d, e] = c;
  const dx1 = b.x - d.x, dx2 = e.x - d.x, dy1 = b.y - d.y, dy2 = e.y - d.y;
  const dx3 = a.x - b.x + d.x - e.x, dy3 = a.y - b.y + d.y - e.y, det = dx1 * dy2 - dx2 * dy1;
  const g = Math.abs(det) > 1e-8 ? (dx3 * dy2 - dx2 * dy3) / det : 0, h = Math.abs(det) > 1e-8 ? (dx1 * dy3 - dx3 * dy1) / det : 0;
  const den = g * u + h * v + 1;
  return { x: ((b.x - a.x + g * b.x) * u + (e.x - a.x + h * e.x) * v + a.x) / den, y: ((b.y - a.y + g * b.y) * u + (e.y - a.y + h * e.y) * v + a.y) / den };
}
function hasCurves(s: WarpGeometry): boolean {
  if (s.mode !== 'mesh' || !s.bezier || !Array.isArray(s.tangents)) return false;
  return s.tangents.some((t) => !!t && (finite(t.right) || finite(t.down) || finite(t.left) || finite(t.up)));
}
function resolveTangent(s: WarpGeometry, index: number) {
  const g = gridOf(s);
  const col = index % g.cols, row = Math.floor(index / g.cols);
  const p = s.points[index];
  const stored = s.tangents?.[index] ?? null;
  const chord = (c: number, r: number): Point => (c < 0 || r < 0 || c >= g.cols || r >= g.rows ? { x: 0, y: 0 } : scale(sub(s.points[r * g.cols + c], p), 1 / 3));
  const neg = (t: Point) => ({ x: -t.x, y: -t.y });
  return {
    right: finite(stored?.right) ? stored!.right! : finite(stored?.left) ? neg(stored!.left!) : chord(col + 1, row),
    left: finite(stored?.left) ? stored!.left! : finite(stored?.right) ? neg(stored!.right!) : chord(col - 1, row),
    down: finite(stored?.down) ? stored!.down! : finite(stored?.up) ? neg(stored!.up!) : chord(col, row + 1),
    up: finite(stored?.up) ? stored!.up! : finite(stored?.down) ? neg(stored!.down!) : chord(col, row - 1),
  };
}
function cubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const s = 1 - t, w0 = s * s * s, w1 = 3 * s * s * t, w2 = 3 * s * t * t, w3 = t * t * t;
  return { x: w0 * p0.x + w1 * p1.x + w2 * p2.x + w3 * p3.x, y: w0 * p0.y + w1 * p1.y + w2 * p2.y + w3 * p3.y };
}
function edgeControls(s: WarpGeometry, a: number, b: number): [Point, Point, Point, Point] {
  const g = gridOf(s);
  const pa = s.points[a], pb = s.points[b];
  if (!hasCurves(s)) return [pa, lerp(pa, pb, 1 / 3), lerp(pa, pb, 2 / 3), pb];
  const ta = resolveTangent(s, a), tb = resolveTangent(s, b);
  const horizontal = b - a === 1 && Math.floor(a / g.cols) === Math.floor(b / g.cols);
  return horizontal ? [pa, add(pa, ta.right), add(pb, tb.left), pb] : [pa, add(pa, ta.down), add(pb, tb.up), pb];
}
function edgePoint(s: WarpGeometry, a: number, b: number, t: number): Point {
  const [p0, p1, p2, p3] = edgeControls(s, a, b);
  return cubic(p0, p1, p2, p3, t);
}
export function evaluate(s: WarpGeometry, u: number, v: number): Point {
  const g = gridOf(s);
  if (s.mode === 'corners') return quadPoint(cornerPoints(s), u, v);
  const gx = Math.max(0, Math.min(g.cols - 1, u * (g.cols - 1))), gy = Math.max(0, Math.min(g.rows - 1, v * (g.rows - 1)));
  const col = Math.min(g.cols - 2, Math.floor(gx)), row = Math.min(g.rows - 2, Math.floor(gy));
  const fu = gx - col, fv = gy - row;
  const ia = row * g.cols + col, ib = ia + 1, id = ia + g.cols, ic = id + 1;
  const a = s.points[ia], b = s.points[ib], c = s.points[ic], d = s.points[id];
  const bilinear = lerp(lerp(a, b, fu), lerp(d, c, fu), fv);
  if (!hasCurves(s)) return bilinear;
  const top = edgePoint(s, ia, ib, fu), bottom = edgePoint(s, id, ic, fu), left = edgePoint(s, ia, id, fv), right = edgePoint(s, ib, ic, fv);
  return { x: (1 - fv) * top.x + fv * bottom.x + (1 - fu) * left.x + fu * right.x - bilinear.x, y: (1 - fv) * top.y + fv * bottom.y + (1 - fu) * left.y + fu * right.y - bilinear.y };
}

/** A package surface as the iPad importer reads its warp (corners → a quad, else the lattice). */
export function surfaceWarp(surface: IpadSurface): WarpGeometry {
  if (surface.kind === 'mesh') return { mode: 'mesh', points: surface.points!, grid: surface.grid, bezier: surface.bezier, tangents: surface.tangents };
  return { mode: 'corners', points: [surface.corners![0], surface.corners![1], surface.corners![3], surface.corners![2]], grid: { cols: 2, rows: 2 } };
}

// ── iPad pathGeometry.ts + coverage.ts (combining rule, binary) ────────────

function segmentControls(points: PathPt[], i: number): [Point, Point, Point, Point] {
  const a = points[i], b = points[(i + 1) % points.length];
  const p0 = { x: a.x, y: a.y }, p3 = { x: b.x, y: b.y };
  const p1 = finite(a.out) ? { x: a.x + a.out.x, y: a.y + a.out.y } : lerp(p0, p3, 1 / 3);
  const p2 = finite(b.in) ? { x: b.x + b.in.x, y: b.y + b.in.y } : lerp(p0, p3, 2 / 3);
  return [p0, p1, p2, p3];
}
export function flattenPath(points: PathPt[], perCurve = 16): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (!finite(a.out) && !finite(b.in)) { out.push({ x: a.x, y: a.y }); continue; }
    const c = segmentControls(points, i);
    for (let k = 0; k < perCurve; k++) out.push(cubic(c[0], c[1], c[2], c[3], k / perCurve));
  }
  return out;
}
export function insidePolygon(poly: readonly Point[], p: Point): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Coverage of the iPad's masks at content point p (0..1, y down): add = max, subtract = × (1 − c). */
export function ipadMaskCoverage(masks: readonly IpadMask[], p: Point, image?: (file: string, p: Point) => number): number {
  if (!masks.length) return 1;
  const adds = masks.some((m) => m.op === 'add');
  let acc = adds ? 0 : 1;
  for (const m of masks) {
    let c: number;
    if (m.kind === 'ellipse' && m.ellipse) {
      const e = m.ellipse;
      c = ((p.x - e.cx) / e.rx) ** 2 + ((p.y - e.cy) / e.ry) ** 2 <= 1 ? 1 : 0;
    } else if (m.kind === 'image') c = image ? image(m.image!.file, p) : 0;
    else c = insidePolygon(flattenPath(m.points!, 24), p) ? 1 : 0;
    if (m.invert) c = 1 - c;
    acc = m.op === 'add' ? Math.max(acc, c) : acc * (1 - c);
  }
  return acc;
}

// ── Generated layers ──────────────────────────────────────────────────────

/** A deterministic pseudo-random sequence. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A smooth displacement field (y up), size `amp`. */
function smoothField(amp: number, seed: number) {
  const r = rng(seed);
  const a = [r(), r(), r(), r()].map((x) => (x - 0.5) * 2);
  return (p: Point): Point => ({
    x: p.x + amp * (a[0] * Math.sin(Math.PI * p.y) * Math.sin(Math.PI * p.x) + a[1] * 0.5 * Math.sin(2 * Math.PI * p.y) * p.x * (1 - p.x)),
    y: p.y + amp * (a[2] * Math.sin(Math.PI * p.x) * Math.sin(Math.PI * p.y) + a[3] * 0.5 * Math.sin(2 * Math.PI * p.x) * p.y * (1 - p.y)),
  });
}

/** The lattice moved by a smooth field. */
function smoothWarp(grid: MeshWarpGrid, amp: number, seed: number): MeshWarpGrid {
  const f = smoothField(amp, seed);
  return { ...grid, points: grid.points.map((row) => row.map((p) => f(p))) };
}

/**
 * A Bezier mesh as a person makes one: the lattice moved by a smooth field,
 * each handle following the field's slope along its edge, plus a gentle bow.
 */
function bezierWarp(grid: MeshWarpGrid, amp: number, seed: number, bow: number): MeshWarpGrid {
  const f = smoothField(amp, seed);
  const at = (r: number, c: number) => grid.points[r][c];
  const along = (p: Point, d: Point): Point => {
    const h = 1e-4, n = Math.hypot(d.x, d.y) || 1;
    const q0 = f(p), q1 = f({ x: p.x + (d.x / n) * h, y: p.y + (d.y / n) * h });
    return { x: ((q1.x - q0.x) / h) * (n / 3), y: ((q1.y - q0.y) / h) * (n / 3) };
  };
  const tangents = grid.points.map((row, r) => row.map((p, c) => {
    const right = c < grid.cols - 1 ? { x: at(r, c + 1).x - p.x, y: at(r, c + 1).y - p.y } : { x: p.x - at(r, c - 1).x, y: p.y - at(r, c - 1).y };
    const down = r < grid.rows - 1 ? { x: at(r + 1, c).x - p.x, y: at(r + 1, c).y - p.y } : { x: p.x - at(r - 1, c).x, y: p.y - at(r - 1, c).y };
    const tr = along(p, right), td = along(p, down);
    const wave = bow * Math.sin(3 * Math.PI * p.x) * Math.sin(2 * Math.PI * p.y);
    return { right: { x: tr.x, y: tr.y + wave }, down: { x: td.x + wave, y: td.y } };
  }));
  return { ...grid, points: grid.points.map((row) => row.map((p) => f(p))), bezier: true, tangents };
}

const corners = (tl: Point2D, tr: Point2D, br: Point2D, bl: Point2D): WarpCorners => ({ topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl });
const KEYSTONE = corners({ x: 0.12, y: 0.9 }, { x: 0.86, y: 0.82 }, { x: 0.8, y: 0.12 }, { x: 0.2, y: 0.18 });
const BOX = corners({ x: 0.1, y: 0.9 }, { x: 0.9, y: 0.9 }, { x: 0.9, y: 0.1 }, { x: 0.1, y: 0.1 });
const SLANT = corners({ x: 0.15, y: 0.85 }, { x: 0.75, y: 0.95 }, { x: 0.85, y: 0.15 }, { x: 0.25, y: 0.05 });

function layer(id: string, patch: Partial<Layer>): Layer {
  return { ...createLayer(id, id, 'media'), ...patch } as Layer;
}

const ellipseShape = { type: 'custom' as const, enabled: true, params: { customClosed: true, customPoints: Array.from({ length: 24 }, (_, i) => ({ x: 0.5 + 0.35 * Math.cos((i / 24) * 2 * Math.PI), y: 0.5 + 0.3 * Math.sin((i / 24) * 2 * Math.PI) })) } };

/** The twenty layers of the D2 pass criteria: corner pins, 3×3 to 16×16 meshes, Bezier, rest lattices. */
export function generatedLayers(): Layer[] {
  const out: Layer[] = [];
  out.push(layer('pin-box', { corners: BOX }));
  out.push(layer('pin-slant', { corners: SLANT }));
  out.push(layer('pin-keystone', { corners: KEYSTONE }));
  out.push(layer('pin-perspective', { corners: KEYSTONE, cornerPerspective: true }));
  out.push(layer('mesh-3', { corners: BOX, warpMode: 'mesh', meshGrid: smoothWarp(createMeshGrid(3, 3), 0.08, 3) }));
  out.push(layer('mesh-5', { corners: SLANT, warpMode: 'mesh', meshGrid: smoothWarp(createMeshGrid(5, 5), 0.1, 5) }));
  out.push(layer('mesh-9', { corners: BOX, warpMode: 'mesh', meshGrid: smoothWarp(createMeshGrid(9, 9), 0.12, 9) }));
  out.push(layer('mesh-6x4-keystone', { corners: KEYSTONE, warpMode: 'mesh', meshGrid: smoothWarp(createMeshGrid(4, 6), 0.06, 64) }));
  out.push(layer('mesh-12', { corners: BOX, warpMode: 'mesh', meshGrid: smoothWarp(createMeshGrid(12, 12), 0.1, 12) }));
  out.push(layer('mesh-16', { corners: BOX, warpMode: 'mesh', meshGrid: smoothWarp(createMeshGrid(16, 16), 0.1, 16) }));
  out.push(layer('mesh-16-keystone', { corners: KEYSTONE, warpMode: 'mesh', meshGrid: smoothWarp(createMeshGrid(16, 16), 0.08, 161) }));
  out.push(layer('mesh-16-rough', { corners: BOX, warpMode: 'mesh', meshGrid: (() => {
    const g = createMeshGrid(16, 16), r = rng(1616);
    return { ...g, points: g.points.map((row, ri) => row.map((p, ci) => (ri === 0 || ci === 0 || ri === 15 || ci === 15 ? p : { x: p.x + (r() - 0.5) * 0.02, y: p.y + (r() - 0.5) * 0.02 }))) };
  })() }));
  out.push(layer('bezier-4', { corners: BOX, warpMode: 'mesh', meshGrid: bezierWarp(createMeshGrid(4, 4), 0.05, 44, 0.03) }));
  out.push(layer('bezier-6-slant', { corners: SLANT, warpMode: 'mesh', meshGrid: bezierWarp(createMeshGrid(6, 6), 0.05, 66, 0.02) }));
  out.push(layer('bezier-12', { corners: BOX, warpMode: 'mesh', meshGrid: bezierWarp(createMeshGrid(12, 12), 0.05, 1212, 0.004) }));
  out.push(layer('rest-shape-5', { corners: BOX, warpMode: 'mesh', layerShape: ellipseShape, meshGrid: smoothWarp(fittedMeshGrid(ellipseShape, 5, 5, 'shape').grid, 0.05, 55) }));
  out.push(layer('rest-outline-6', { corners: BOX, warpMode: 'mesh', layerShape: ellipseShape, meshGrid: smoothWarp(fittedMeshGrid(ellipseShape, 6, 6, 'outline').grid, 0.04, 606) }));
  out.push(layer('rest-shape-12', { corners: SLANT, warpMode: 'mesh', layerShape: ellipseShape, meshGrid: smoothWarp(fittedMeshGrid(ellipseShape, 12, 12, 'shape').grid, 0.05, 1201) }));
  out.push(layer('perspective-mesh-corner-mode', { corners: KEYSTONE, cornerPerspective: true, warpMode: 'corners', meshGrid: smoothWarp(createMeshGrid(5, 5), 0.05, 77) }));
  out.push(layer('rest-outline-16-bezier', { corners: BOX, warpMode: 'mesh', layerShape: ellipseShape, meshGrid: bezierWarp(fittedMeshGrid(ellipseShape, 16, 16, 'outline', true).grid, 0.03, 1616, 0.002) }));
  return out;
}
