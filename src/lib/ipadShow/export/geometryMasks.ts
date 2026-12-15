/**
 * Export for iPad: a layer's shape, vector mask, painted mask and the mask
 * layers over it, as iPad masks in the surface's content space (0..1, y
 * down) (spec 2.5, 2.6).
 *
 * The core multiplies everything: shape × vector mask × painted mask, and a
 * mask layer multiplies the stack below it. The iPad combines its masks in
 * order: when any mask adds, the surface starts empty and each adding mask
 * reveals its inside (max); a subtracting mask cuts its inside away (× 1 − c);
 * invert swaps inside and outside first (iPad `coverage.ts`). So any product
 * of one union with single shapes and complements is exact: the union's
 * shapes add, every other factor subtracts (a single shape inverted, which is
 * an intersection; a complement, shape by shape).
 *
 * Where each desktop cut lives (`heartbeat.wgsl`, the layer pass):
 *   round, star, polygon shapes  content (they bend with the mesh)
 *   vector mask                  quad UV on a straight mesh, content on a Bezier mesh
 *   painted mask                 content
 *   Custom Shape                 quad UV (the mesh warps the content inside it)
 *   mask layer                   its own quad UV (its mesh is not read)
 * A cut in quad UV over a mesh is mapped into content with the inverse mesh
 * and sampled densely as a freehand outline.
 */
import type { BezierPoint, Layer, LayerShape, PaintMaskConfig, Point2D } from '../../types';
import { getShapeVertices } from '../../types';
import type { IpadMask, IpadReportItem, PathPt, Pt } from '../ipadShowSchema';
import { invertLayerMesh, meshGridHasTangents } from '../../utils/meshWarp';
import { canvasToLayerUv } from '../../utils/layerQuad';
import { cornerPoint, type DesktopWarp } from './geometryWarp';

/** iPad limits (mapping/masks.ts, pathGeometry.ts). */
export const IPAD_MAX_MASKS = 8;
export const IPAD_POLYGON_POINTS = 64;
export const IPAD_FREEHAND_POINTS = 128;
/** Paint masks are rasterised at this size (spec 2.6). */
export const PAINT_MASK_SIZE = 512;

/**
 * Rasterises a painted mask into a PNG the package carries: white where the
 * picture shows (erase = destination-out, restore = source-over, softness as
 * a radial falloff), not inverted (the mask's invert flag carries that).
 * `region`, when given, is the part of the content (0..1, y down) the
 * picture covers (a mesh resting on part of the layer); else all of it.
 * Runs in the renderer (Canvas 2D), so the caller injects it. Returns the
 * package path of the PNG, or null when it could not be made.
 */
export type PaintMaskRasterizer = (
  paintMask: PaintMaskConfig,
  request: { layerId: string; size: number; region?: { x: number; y: number; w: number; h: number } },
) => { file: string } | null;

/** One cut in content space, before it becomes an iPad mask. */
export type MaskCut = Omit<IpadMask, 'id' | 'op' | 'invert'> & { area: number };

/** A factor of the coverage: a union, the complement of a union, or one cut (inverted or not). */
export type MaskFactor =
  | { kind: 'union'; cuts: MaskCut[] }
  | { kind: 'not'; cuts: MaskCut[] }
  | { kind: 'single'; cut: MaskCut; invert: boolean };

// ── Paths ─────────────────────────────────────────────────────────────────

const flip = (p: Point2D): Pt => ({ x: p.x, y: 1 - p.y });

/** A closed Bezier path (absolute handles), sampled: each curved segment `steps` times. */
export function tessellatePath(points: readonly BezierPoint[], steps = 12): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    out.push({ x: a.x, y: a.y });
    if (!a.cpOut && !b.cpIn) continue;
    const c1 = a.cpOut ?? a, c2 = b.cpIn ?? b;
    for (let s = 1; s < steps; s++) {
      const t = s / steps, m = 1 - t;
      out.push({
        x: m * m * m * a.x + 3 * m * m * t * c1.x + 3 * m * t * t * c2.x + t * t * t * b.x,
        y: m * m * m * a.y + 3 * m * m * t * c1.y + 3 * m * t * t * c2.y + t * t * t * b.y,
      });
    }
  }
  return out;
}

/** At most `max` points, taken evenly along the list (as the core packs outlines). */
export function thinPoints<T>(points: readonly T[], max: number): T[] {
  if (points.length <= max) return points.slice();
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.min(points.length - 1, Math.floor((i * points.length) / max))]);
  return out;
}

export function polygonArea(points: readonly Pt[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** Bezier anchors (absolute handles, y up) → iPad path points (offset handles, y down). */
export function contentPath(points: readonly BezierPoint[]): PathPt[] {
  return points.map((p) => {
    const out: PathPt = flip(p);
    if (p.cpIn) out.in = { x: p.cpIn.x - p.x, y: -(p.cpIn.y - p.y) };
    if (p.cpOut) out.out = { x: p.cpOut.x - p.x, y: -(p.cpOut.y - p.y) };
    return out;
  });
}

/** A closed path already in content space (y up) as a cut: a polygon with its curves while it fits, else freehand. */
function contentPathCut(name: string, points: readonly BezierPoint[], feather: number): MaskCut | null {
  if (points.length < 3) return null;
  const flat = tessellatePath(points).map(flip);
  const area = polygonArea(flat);
  if (points.length <= IPAD_POLYGON_POINTS) return { name, kind: 'polygon', feather, points: contentPath(points), area };
  return { name, kind: 'freehand', feather, points: thinPoints(flat, IPAD_FREEHAND_POINTS), area };
}

/** A sampled outline mapped point by point into content (y up) as a freehand cut. */
function mappedCut(name: string, outline: readonly Point2D[], toContent: (p: Point2D) => Point2D | null, feather: number): MaskCut | null {
  const dense = outline.length < IPAD_FREEHAND_POINTS ? densify(outline, IPAD_FREEHAND_POINTS) : outline;
  const mapped: Pt[] = [];
  for (const p of thinPoints(dense, IPAD_FREEHAND_POINTS)) {
    const q = toContent(p);
    if (q && Number.isFinite(q.x) && Number.isFinite(q.y)) mapped.push(flip(q));
  }
  if (mapped.length < 3) return null;
  return { name, kind: 'freehand', feather, points: mapped, area: polygonArea(mapped) };
}

/** Extra points along long edges, so a straight edge bends with the mesh it is mapped through. */
function densify(points: readonly Point2D[], target: number): Point2D[] {
  const n = points.length;
  if (n < 2) return points.slice();
  let perimeter = 0;
  for (let i = 0; i < n; i++) { const a = points[i], b = points[(i + 1) % n]; perimeter += Math.hypot(b.x - a.x, b.y - a.y); }
  if (!(perimeter > 0)) return points.slice();
  const out: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n];
    const k = Math.max(1, Math.round((Math.hypot(b.x - a.x, b.y - a.y) / perimeter) * target));
    for (let s = 0; s < k; s++) out.push({ x: a.x + ((b.x - a.x) * s) / k, y: a.y + ((b.y - a.y) * s) / k });
  }
  return out;
}

const featherOf = (desktop: unknown) => Math.max(0, Math.min(0.5, (Number(desktop) || 0) * 0.5));

// ── The layer's own cuts ──────────────────────────────────────────────────

/** A plain rectangle drawn as a four-point custom outline: no cut (the core skips it too). */
export function isFullQuadShape(layer: Pick<Layer, 'type' | 'layerShape'>): boolean {
  if (layer.type !== 'screen' || !layer.layerShape?.enabled || layer.layerShape.type !== 'custom') return false;
  const { customPoints, customClosed, invert } = layer.layerShape.params;
  if (!customClosed || customPoints?.length !== 4 || invert) return false;
  const corners = new Set<string>();
  for (const point of customPoints) {
    if (point.cpIn || point.cpOut) return false;
    const x = Math.abs(point.x) < 1e-4 ? 0 : Math.abs(point.x - 1) < 1e-4 ? 1 : -1;
    const y = Math.abs(point.y) < 1e-4 ? 0 : Math.abs(point.y - 1) < 1e-4 ? 1 : -1;
    if (x < 0 || y < 0) return false;
    corners.add(`${x}:${y}`);
  }
  return corners.size === 4;
}

/** The layer's active shape type, as the core reads it ('rectangle' when it cuts nothing). */
export function activeShapeType(layer: Pick<Layer, 'type' | 'layerShape'>): LayerShape['type'] {
  const shape = layer.layerShape;
  if (!shape?.enabled || isFullQuadShape(layer)) return 'rectangle';
  if (shape.type === 'custom' && !(shape.params.customClosed && (shape.params.customPoints?.length ?? 0) >= 3)) return 'rectangle';
  return shape.type;
}

/** A round, star, polygon or triangle shape: one content cut. */
export function builtInShapeFactor(layer: Pick<Layer, 'type' | 'layerShape' | 'name'>): MaskFactor | null {
  const type = activeShapeType(layer);
  if (type === 'rectangle' || type === 'custom' || type === 'line' || type === 'polyline') return null;
  const shape = layer.layerShape!;
  const p = shape.params;
  const feather = featherOf(p.feather);
  const invert = p.invert === true;
  const scale = Number.isFinite(p.scale) ? Number(p.scale) : 1;
  const warped = (shape.controlPoints?.length ?? 0) > 0;
  const name = `${layer.name || 'Layer'} shape`;
  if ((type === 'circle' || (type === 'ellipse' && !(Number(p.rotation) || 0))) && !warped) {
    const rx = (p.radiusX ?? 0.5) * 0.5 * scale;
    const ry = type === 'circle' ? rx : (p.radiusY ?? 0.35) * 0.5 * scale;
    const cut: MaskCut = { name, kind: 'ellipse', feather, ellipse: { cx: 0.5, cy: 0.5, rx: Math.max(0.001, rx), ry: Math.max(0.001, ry) }, area: Math.PI * rx * ry };
    return { kind: 'single', cut, invert };
  }
  const vertices = getShapeVertices(shape).map(flip);
  if (vertices.length < 3) return null;
  const points = thinPoints(vertices, IPAD_POLYGON_POINTS);
  return { kind: 'single', cut: { name, kind: 'polygon', feather, points, area: polygonArea(points) }, invert };
}

/** The vector mask (`layer.mask`): a union of up to 8 closed shapes, or its complement. */
export function vectorMaskFactor(layer: Pick<Layer, 'mask' | 'name'>, warp: DesktopWarp): MaskFactor | null {
  const mask = layer.mask;
  if (!mask?.enabled) return null;
  const shapes = (mask.shapes ?? []).filter((s) => s.closed !== false && (s.points?.length ?? 0) >= 3).slice(0, 8);
  if (!shapes.length) return null;
  const feather = featherOf(mask.feather);
  const inQuadUv = !!warp.mesh && !meshGridHasTangents(warp.mesh);
  const mesh = warp.mesh;
  const cuts = shapes
    .map((s, i) => {
      const name = `${layer.name || 'Layer'} mask ${i + 1}`;
      return inQuadUv && mesh
        ? mappedCut(name, tessellatePath(s.points), (q) => invertLayerMesh(mesh, q), feather)
        : contentPathCut(name, s.points, feather);
    })
    .filter((c): c is MaskCut => !!c);
  if (!cuts.length) return null;
  return mask.inverted ? { kind: 'not', cuts } : { kind: 'union', cuts };
}

/** The painted mask, rasterised by the injected function; null with a report when it can't be. */
export function paintMaskFactor(
  layer: Pick<Layer, 'id' | 'name' | 'paintMask'>,
  rasterize: PaintMaskRasterizer | undefined,
  report: IpadReportItem[],
  region?: { x: number; y: number; w: number; h: number },
): MaskFactor | null {
  const pm = layer.paintMask;
  if (!pm || pm.enabled === false || !(pm.strokes?.length)) return null;
  const made = rasterize ? rasterize(pm, { layerId: layer.id, size: PAINT_MASK_SIZE, ...(region ? { region } : {}) }) : null;
  if (!made?.file) {
    report.push({ code: 'mask.image-dropped', category: 'looks-different', subject: layer.name || 'Layer' });
    return null;
  }
  const cut: MaskCut = { name: `${layer.name || 'Layer'} paint`, kind: 'image', feather: 0, image: { file: made.file, channel: 'alpha' }, area: 1 };
  return { kind: 'single', cut, invert: pm.inverted === true };
}

/** A Custom Shape on a mesh: its outline (quad UV) mapped into content as a freehand cut. */
export function customShapeMeshFactor(layer: Pick<Layer, 'layerShape' | 'name'>, warp: DesktopWarp): MaskFactor | null {
  const shape = layer.layerShape;
  const points = shape?.params.customPoints;
  if (!shape || !points || points.length < 3 || !warp.mesh) return null;
  const mesh = warp.mesh;
  const cut = mappedCut(`${layer.name || 'Layer'} shape`, tessellatePath(points), (q) => invertLayerMesh(mesh, q), featherOf(shape.params.feather));
  return cut ? { kind: 'single', cut, invert: shape.params.invert === true } : null;
}

/** A Custom Shape with no mesh: quad UV is content, so the outline is a content cut as drawn. */
export function customShapeQuadFactor(layer: Pick<Layer, 'layerShape' | 'name'>): MaskFactor | null {
  const shape = layer.layerShape;
  const points = shape?.params.customPoints;
  if (!shape || !points || points.length < 3) return null;
  const cut = contentPathCut(`${layer.name || 'Layer'} shape`, points, featherOf(shape.params.feather));
  return cut ? { kind: 'single', cut, invert: shape.params.invert === true } : null;
}

// ── Mask layers ───────────────────────────────────────────────────────────

/** What a mask layer cuts, on the output (y up): its closed shapes through its corner pin. */
export type MaskLayerCut = { name: string; outlines: Point2D[][]; inverted: boolean; feather: number };

export function maskLayerCut(maskLayer: Pick<Layer, 'name' | 'mask' | 'corners' | 'warpMode' | 'meshGrid' | 'cornerPerspective'>, warp: DesktopWarp): MaskLayerCut | null {
  const mask = maskLayer.mask;
  if (!mask?.enabled) return null;
  const shapes = (mask.shapes ?? []).filter((s) => s.closed !== false && (s.points?.length ?? 0) >= 3).slice(0, 8);
  if (!shapes.length) return null;
  // Its mesh is not read: the core cuts it in the corner quad (fs_raster_mask).
  const quadOnly: DesktopWarp = { ...warp, mesh: null };
  const outlines = shapes.map((s) => densify(tessellatePath(s.points), IPAD_FREEHAND_POINTS).map((p) => cornerPoint(quadOnly, p)));
  return { name: maskLayer.name || 'Mask', outlines, inverted: mask.inverted === true, feather: featherOf(mask.feather) };
}

/** A mask layer's cut in a target layer's content space. */
export function maskLayerFactor(cut: MaskLayerCut, target: DesktopWarp): MaskFactor | null {
  const toContent = (p: Point2D) => canvasToLayerUv(target.corners, target.mesh, p, target.perspective);
  const cuts = cut.outlines
    .map((outline, i) => mappedCut(`${cut.name} ${i + 1}`, outline, toContent, cut.feather))
    .filter((c): c is MaskCut => !!c);
  if (!cuts.length) return null;
  return cut.inverted ? { kind: 'not', cuts } : { kind: 'union', cuts };
}

// ── Combining ─────────────────────────────────────────────────────────────

const safeId = (s: string) => s.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 120) || 'surface';

/**
 * The factors as at most 8 iPad masks in order: one union adds, every
 * other factor subtracts. A second union of several shapes can't be
 * intersected exactly, so it keeps its largest shape; over 8 masks the
 * smallest shapes go. Both are reported.
 */
export function combineMaskFactors(factors: readonly MaskFactor[], surfaceId: string, subject: string, report: IpadReportItem[]): IpadMask[] {
  const singles: { cut: MaskCut; invert: boolean }[] = [];
  const nots: MaskCut[] = [];
  const unions: MaskCut[][] = [];
  let dropped = 0;
  for (const f of factors) {
    if (f.kind === 'single') singles.push({ cut: f.cut, invert: f.invert });
    else if (f.kind === 'not') nots.push(...f.cuts);
    else if (f.cuts.length === 1) singles.push({ cut: f.cuts[0], invert: false });
    else unions.push(f.cuts);
  }
  // The largest union adds; any other keeps its largest shape.
  unions.sort((a, b) => b.length - a.length);
  const union = unions.shift() ?? null;
  for (const other of unions) {
    const largest = [...other].sort((a, b) => b.area - a.area)[0];
    singles.push({ cut: largest, invert: false });
    dropped += other.length - 1;
  }
  type Entry = { cut: MaskCut; op: 'add' | 'subtract'; invert: boolean; droppable: boolean };
  const entries: Entry[] = [];
  if (union) for (const cut of union) entries.push({ cut, op: 'add', invert: false, droppable: true });
  singles.forEach((s, i) => {
    // With no union the first single adds as it is; every other one intersects.
    if (!union && i === 0) entries.push({ cut: s.cut, op: 'add', invert: s.invert, droppable: false });
    else entries.push({ cut: s.cut, op: 'subtract', invert: !s.invert, droppable: false });
  });
  for (const cut of nots) entries.push({ cut, op: 'subtract', invert: false, droppable: true });
  while (entries.length > IPAD_MAX_MASKS) {
    // Drop the smallest droppable shape (a union keeps at least one).
    let worst = -1;
    const addCount = entries.filter((e) => e.op === 'add').length;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.droppable || (e.op === 'add' && addCount <= 1)) continue;
      if (worst < 0 || e.cut.area < entries[worst].cut.area) worst = i;
    }
    if (worst < 0) worst = entries.length - 1;
    entries.splice(worst, 1);
    dropped += 1;
  }
  if (dropped > 0) report.push({ code: 'mask.dropped', category: 'looks-different', subject, values: { count: dropped } });
  const base = safeId(surfaceId);
  return entries.map((e, i) => {
    const { area: _area, ...cut } = e.cut;
    return { id: `${base}.m${i + 1}`, op: e.op, invert: e.invert, ...cut } as IpadMask;
  });
}
