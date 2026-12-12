/**
 * Export for iPad: geometry (spec 2.2–2.9). Pure; the exporter (D1) calls it.
 *
 * API
 *
 *   exportScreen(slice | null) → ExportScreen
 *     The Screen the iPad replaces (an `OutputSliceShape`, with its warp), or
 *     the whole canvas for null.
 *
 *   flattenToScreen(screen, p) → Pt
 *     An output-frame point (y up, layer space) on the program (0..1, y down):
 *     ((x − cropX) / cropW, ((1 − y) − cropY) / cropH).
 *
 *   outputWarpFor(screen, project, program) → { warp?, cornerError, reportItems }
 *     Master Warp + the Screen's own warp as one `IpadOutput.warp`: corners
 *     when both are corner pins, else corners plus a 9 × 9 lattice.
 *
 *   resolveExportLayers(layers) → { layers, groupOf }
 *     The group rules the core uses (renderer/groupResolve.ts) with no live
 *     VJ routing: groups dropped, each child carrying its group's source,
 *     opacity, blend, effects, edge effects and warp. `groupOf` gives each
 *     child's top-level group id and, for a unified group, the box of the
 *     shared picture it shows.
 *
 *   maskLayersAbove(resolved, index) → Layer[]
 *     The mask layers that cut the layer at `index` (desktop order, 0 on top:
 *     a mask layer multiplies everything drawn below it).
 *
 *   surfaceGeometry(layer, screen, opts) → SurfaceGeometry
 *     One resolved layer as an iPad surface: `surface` (kind quad | mesh |
 *     shape, corners or lattice, masks, feather, warpError, group, locked),
 *     plus what its preset state needs: `placement` (crop, unified span,
 *     flips, shape box), `fit`, `deck` (a VJ feed), `renderScale`, and
 *     `outside` (nothing of it on this Screen: leave it out), with report
 *     items. Painted masks go through `opts.rasterizePaintMask` (Canvas 2D,
 *     in the renderer), which returns the package path of a 512 px PNG.
 *
 *   ipadWarpPoint(warp, u, v) → Pt
 *     The iPad renderer's own map (its meshGrid.ts `evaluate`), for checks.
 *
 * Ignored on purpose (spec 2.9): `position`, `scale`, `rotation` (the core
 * never reads them; a native test proves it).
 */
import type { Layer } from '../../types';
import type { IpadReportItem, IpadSurface, IpadSurfaceState, PathPt, Pt } from '../ipadShowSchema';
import { resolveGroupLayers, unifiedChildBox } from '../../renderer/groupResolve';
import {
  cornerPoint,
  desktopWarp,
  fitLayerWarp,
  WARP_ERROR_LIMIT_PX,
  type ProgramSize,
  type WarpFit,
} from './geometryWarp';
import { screenFlatten, type ExportScreen } from './geometryFrame';
import {
  activeShapeType,
  builtInShapeFactor,
  combineMaskFactors,
  customShapeMeshFactor,
  customShapeQuadFactor,
  maskLayerCut,
  maskLayerFactor,
  paintMaskFactor,
  tessellatePath,
  thinPoints,
  vectorMaskFactor,
  IPAD_POLYGON_POINTS,
  type MaskFactor,
  type PaintMaskRasterizer,
} from './geometryMasks';

export { exportScreen, flattenToScreen, outputWarpFor, type ExportScreen, type ScreenSource, type OutputWarpResult } from './geometryFrame';
export { ipadWarpPoint, fitLayerWarp, measureWarpError, type IpadWarp, type ProgramSize, type WarpFit, WARP_ERROR_LIMIT_PX, IPAD_MESH_MAX } from './geometryWarp';
export type { PaintMaskRasterizer } from './geometryMasks';

type Placement = NonNullable<IpadSurfaceState['placement']>;
type Fit = IpadSurfaceState['fit'];
type Deck = { deck: 'mix' | 0 | 1 | 2 | 3 };

/** A resolved child's group, for the iPad's `group` and a unified span. */
export type ExportGroupInfo = {
  /** The outermost group the layer sits in. */
  groupId: string;
  /** Unified group: the box (canvas 0..1, y down) of the shared picture this child shows. */
  span?: { x0: number; y0: number; x1: number; y1: number };
};

export type SurfaceGeometryOptions = {
  /** Surface id (default: the layer's `surfaceId`, else its id). */
  surfaceId?: string;
  /** The program the iPad renders, px (error is measured in it). Default 1920 × 1080. */
  program?: ProgramSize;
  /** From `resolveExportLayers`. */
  group?: ExportGroupInfo | null;
  /** From `maskLayersAbove`. */
  maskLayers?: readonly Layer[];
  rasterizePaintMask?: PaintMaskRasterizer;
};

export type SurfaceGeometry = {
  surface: IpadSurface;
  placement?: Placement;
  fit: Fit;
  deck?: Deck;
  /** Shader render scale hint (`renderQuality`). */
  renderScale?: number;
  /** Nothing of the surface reaches this Screen. */
  outside: boolean;
  /** Bounding box of the surface on the program (0..1, y down). */
  box: { x: number; y: number; w: number; h: number };
  /** How the warp was made, for the report and tests. */
  warp: WarpFit;
  reportItems: IpadReportItem[];
};

// ── Groups and mask layers ────────────────────────────────────────────────

export function resolveExportLayers(layers: Layer[]): { layers: Layer[]; groupOf: Map<string, ExportGroupInfo> } {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const topGroup = (layer: Layer): string | null => {
    let id = layer.parentGroupId ?? null;
    let top: string | null = null;
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      const g = byId.get(id);
      if (!g) break;
      top = id;
      id = g.parentGroupId ?? null;
    }
    return top;
  };
  const resolved = resolveGroupLayers(layers);
  const groupOf = new Map<string, ExportGroupInfo>();
  for (const child of resolved) {
    const original = byId.get(child.id);
    if (!original?.parentGroupId) continue;
    const top = topGroup(original);
    if (!top) continue;
    const info: ExportGroupInfo = { groupId: top };
    const group = byId.get(original.parentGroupId);
    const config = group?.groupConfig;
    const carries = group && (Number.isFinite(Number(group.vjLayerIndex ?? NaN)) || !!group.vjGroupId || !!(config?.shaderSource ?? group.source));
    if (carries && config?.shaderMode === 'unified' && child.type !== 'mask') {
      const box = unifiedChildBox(original);
      if (box) info.span = { x0: box.minX, x1: box.maxX, y0: 1 - box.maxY, y1: 1 - box.minY };
    }
    groupOf.set(child.id, info);
  }
  return { layers: resolved, groupOf };
}

/** Layers that become surfaces (a group draws nothing; a mask layer cuts others). */
export const isSurfaceLayer = (layer: Pick<Layer, 'type'>) => String(layer.type) !== 'group' && layer.type !== 'mask';

export function maskLayersAbove(resolved: readonly Layer[], index: number): Layer[] {
  return resolved.slice(0, Math.max(0, index)).filter((l) => l.type === 'mask' && l.visible !== false);
}

// ── Placement, fit, deck ──────────────────────────────────────────────────

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The part of the picture shown, top-origin (the layer's crop, or a unified span). */
function shownRegion(layer: Layer, group: ExportGroupInfo | null | undefined): { x: number; y: number; w: number; h: number } | null {
  if (group?.span) {
    const s = group.span;
    return { x: s.x0, y: s.y0, w: Math.max(0.001, s.x1 - s.x0), h: Math.max(0.001, s.y1 - s.y0) };
  }
  const crop = layer.cropRegion;
  if (!crop) return null;
  const w = clamp(Number(crop.width), 0.001, 1), h = clamp(Number(crop.height), 0.001, 1);
  return { x: clamp(Number(crop.x), 0, 1 - w), y: clamp(Number(crop.y), 0, 1 - h), w, h };
}

type Box = { x: number; y: number; w: number; h: number };
const UNIT: Box = { x: 0, y: 0, w: 1, h: 1 };

/**
 * The state's placement, all boxes top-origin: the shown region of the
 * picture (crop or unified span) laid over the desktop content box `shape`
 * (a Custom Shape stretches the picture over its outline's box), of which
 * the iPad surface shows `content` (a rest lattice's part), with flips.
 * The picture point at surface content s is region + region.size · (content + s · content.size − shape) / shape.size.
 */
function placementFor(layer: Layer, group: ExportGroupInfo | null | undefined, shape: Box | null, content: Box | null): Placement | undefined {
  const r = shownRegion(layer, group) ?? UNIT;
  const b = shape ?? UNIT;
  const c = content ?? UNIT;
  const w = (r.w * c.w) / b.w, h = (r.h * c.h) / b.h;
  const placement: Placement = {
    x: r.x + (r.w * (c.x + 0.5 * c.w - b.x)) / b.w,
    y: r.y + (r.h * (c.y + 0.5 * c.h - b.y)) / b.h,
    w, h, angle: 0,
  };
  if (layer.flipH) placement.flipH = true;
  if (layer.flipV) placement.flipV = true;
  const whole = Math.abs(placement.x - 0.5) < 1e-9 && Math.abs(placement.y - 0.5) < 1e-9 && Math.abs(w - 1) < 1e-9 && Math.abs(h - 1) < 1e-9;
  return whole && !layer.flipH && !layer.flipV ? undefined : placement;
}

/** Desktop content fit → iPad fit ('crop' letterboxes). A non-rectangle shape on Fill is a plain mask: stretch. */
export function fitFor(layer: Pick<Layer, 'contentFit' | 'type' | 'layerShape'>): Fit {
  const shaped = activeShapeType(layer) !== 'rectangle';
  if (layer.contentFit === 'fill') return shaped ? 'stretch' : 'fill';
  if (layer.contentFit === 'crop') return 'contain';
  return 'stretch';
}

/** A VJ feed the layer shows (`vjLayerIndex`: −1 = VJ Mix, rows 0–3; a VJ group shows the mix). */
export function deckFeedFor(layer: Pick<Layer, 'vjLayerIndex' | 'vjGroupId' | 'name'>, report: IpadReportItem[]): Deck | undefined {
  if (layer.vjGroupId) {
    report.push({ code: 'deck.group-feed', category: 'looks-different', subject: layer.name || 'Layer' });
    return { deck: 'mix' };
  }
  const raw = layer.vjLayerIndex;
  if (raw == null || !Number.isFinite(Number(raw))) return undefined;
  const n = Math.round(Number(raw));
  if (n < 0) return { deck: 'mix' };
  if (n > 3) {
    report.push({ code: 'deck.row-mapped', category: 'looks-different', subject: layer.name || 'Layer', values: { row: n + 1, deck: (n % 4) + 1 } });
    return { deck: (n % 4) as 0 | 1 | 2 | 3 };
  }
  return { deck: n as 0 | 1 | 2 | 3 };
}

// ── Surfaces ──────────────────────────────────────────────────────────────

const round = (v: number) => Math.round(v * 1e6) / 1e6;
const roundPt = (p: Pt): Pt => ({ x: round(p.x), y: round(p.y) });
const roundPath = (p: PathPt): PathPt => ({ ...roundPt(p), ...(p.in ? { in: roundPt(p.in) } : {}), ...(p.out ? { out: roundPt(p.out) } : {}) });

/** Content box (top-origin) of a Custom Shape's outline, as the core stretches the picture to it. */
function customOutlineBox(layer: Layer): { x: number; y: number; w: number; h: number } | null {
  const pts = layer.layerShape?.params.customPoints;
  if (!pts || pts.length < 3) return null;
  const flat = tessellatePath(pts);
  const xs = flat.map((p) => p.x), ys = flat.map((p) => 1 - p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { x: x0, y: y0, w: Math.max(1e-4, x1 - x0), h: Math.max(1e-4, y1 - y0) };
}

function customFollowsContent(layer: Layer): boolean {
  const p = layer.layerShape?.params;
  const base = p?.customBasePoints, cur = p?.customPoints;
  if (!base?.length || !cur?.length || base.length !== cur.length) return false;
  return cur.some((q, i) => Math.abs(q.x - base[i].x) > 1e-6 || Math.abs(q.y - base[i].y) > 1e-6);
}

export function surfaceGeometry(layer: Layer, screen: ExportScreen, opts: SurfaceGeometryOptions = {}): SurfaceGeometry {
  const report: IpadReportItem[] = [];
  const subject = layer.name || 'Layer';
  const id = opts.surfaceId ?? layer.surfaceId ?? layer.id;
  const program = opts.program ?? { width: 1920, height: 1080 };
  const toProgram = screenFlatten(screen);
  const warp = desktopWarp(layer);
  const fit = fitLayerWarp(layer, toProgram, program);

  const surface: IpadSurface = { id, name: subject, kind: fit.warp.kind };
  if (fit.warp.kind === 'quad') surface.corners = fit.warp.corners.map(roundPt) as IpadSurface['corners'];
  else {
    surface.grid = { ...fit.warp.grid };
    surface.points = fit.warp.points.map(roundPt);
    if (fit.warp.bezier) {
      surface.bezier = true;
      surface.tangents = fit.warp.tangents?.map((t) => (t ? Object.fromEntries(Object.entries(t).map(([k, v]) => [k, roundPt(v)])) : null));
    }
  }
  if (fit.method !== 'quad' || fit.warpError > 0) surface.warpError = fit.warpError;
  if (fit.warpError > WARP_ERROR_LIMIT_PX) {
    const ipad = fit.warp.kind === 'mesh' ? fit.warp.grid : { cols: 2, rows: 2 };
    report.push({
      code: 'geometry.mesh-simplified', category: 'looks-different', subject,
      values: { px: Math.round(fit.warpError * 10) / 10, cols: fit.desktopGrid?.cols ?? 2, rows: fit.desktopGrid?.rows ?? 2, ipadCols: ipad.cols, ipadRows: ipad.rows },
      ...(fit.warpError > 4 ? { fix: 'check-on-wall' } : {}),
    });
  }
  if (fit.outside) report.push({ code: 'output.surface-outside', category: 'not-on-ipad', subject });
  else if (fit.clamped) report.push({ code: 'output.surface-clamped', category: 'looks-different', subject });

  // Shapes and masks.
  const factors: MaskFactor[] = [];
  let shapeBox: { x: number; y: number; w: number; h: number } | null = null;
  const shapeType = activeShapeType(layer);
  if (shapeType === 'custom') {
    const shape = layer.layerShape!;
    const maskOnly = layer.contentFit === 'fill';
    const inverted = shape.params.invert === true;
    if (!maskOnly && !warp.mesh && !inverted) {
      // The picture stretched over the outline's box: an iPad shape surface.
      const T = (p: { x: number; y: number }) => toProgram(cornerPoint(warp, p));
      const anchors = shape.params.customPoints!;
      let outline: PathPt[];
      if (anchors.length <= IPAD_POLYGON_POINTS) {
        outline = anchors.map((a) => {
          const p = T(a);
          const out: PathPt = { ...p };
          if (a.cpIn) { const q = T(a.cpIn); out.in = { x: q.x - p.x, y: q.y - p.y }; }
          if (a.cpOut) { const q = T(a.cpOut); out.out = { x: q.x - p.x, y: q.y - p.y }; }
          return out;
        });
      } else {
        outline = thinPoints(tessellatePath(anchors), IPAD_POLYGON_POINTS).map(T);
      }
      const box = customOutlineBox(layer)!;
      // Box corners in layer UV (y up): TL, TR, BR, BL.
      const y1 = 1 - box.y, y0 = 1 - box.y - box.h, x0 = box.x, x1 = box.x + box.w;
      surface.kind = 'shape';
      surface.corners = [T({ x: x0, y: y1 }), T({ x: x1, y: y1 }), T({ x: x1, y: y0 }), T({ x: x0, y: y0 })].map(roundPt) as IpadSurface['corners'];
      delete surface.grid; delete surface.points; delete surface.bezier; delete surface.tangents;
      surface.outline = outline.map(roundPath);
      const feather = Math.min(0.4, Math.max(0, (Number(shape.params.feather) || 0) * 0.5));
      if (feather > 0) surface.feather = feather;
    } else {
      const f = warp.mesh ? customShapeMeshFactor(layer, warp) : customShapeQuadFactor(layer);
      if (f) factors.push(f);
      if (!maskOnly) shapeBox = customOutlineBox(layer);
    }
    if (!maskOnly && customFollowsContent(layer)) {
      report.push({ code: 'geometry.shape-follow-approximated', category: 'looks-different', subject });
    }
  } else {
    const f = builtInShapeFactor(layer);
    if (f) factors.push(f);
  }
  const vector = vectorMaskFactor(layer, warp);
  if (vector) factors.push(vector);
  const paint = paintMaskFactor(layer, opts.rasterizePaintMask, report, fit.contentBox);
  if (paint) factors.push(paint);
  for (const maskLayer of opts.maskLayers ?? []) {
    const cut = maskLayerCut(maskLayer, desktopWarp(maskLayer));
    const f = cut ? maskLayerFactor(cut, warp) : null;
    if (f) factors.push(f);
  }
  if (factors.length) {
    const masks = combineMaskFactors(factors, id, subject, report);
    // Masks are cut in the desktop's content; the surface shows `contentBox` of it.
    const cb = fit.contentBox;
    const inBox = (p: Pt): Pt => (cb ? { x: (p.x - cb.x) / cb.w, y: (p.y - cb.y) / cb.h } : p);
    const offset = (p: Pt): Pt => (cb ? { x: p.x / cb.w, y: p.y / cb.h } : p);
    if (masks.length) {
      surface.masks = masks.map((m) => ({
        ...m,
        ...(m.points ? { points: m.points.map((q) => roundPath({ ...inBox(q), ...(q.in ? { in: offset(q.in) } : {}), ...(q.out ? { out: offset(q.out) } : {}) })) } : {}),
        ...(m.ellipse ? { ellipse: cb ? { cx: (m.ellipse.cx - cb.x) / cb.w, cy: (m.ellipse.cy - cb.y) / cb.h, rx: m.ellipse.rx / cb.w, ry: m.ellipse.ry / cb.h } : m.ellipse } : {}),
      }));
    }
  }

  if (opts.group?.groupId) surface.group = opts.group.groupId;
  if (layer.locked) surface.locked = true;

  const result: SurfaceGeometry = {
    surface,
    fit: fitFor(layer),
    outside: fit.outside,
    box: fit.bounds,
    warp: fit,
    reportItems: report,
  };
  const placement = placementFor(layer, opts.group, shapeBox, fit.contentBox ?? null);
  if (placement) result.placement = placement;
  const deck = deckFeedFor(layer, report);
  if (deck) result.deck = deck;
  if (Number.isFinite(layer.renderQuality) && layer.renderQuality !== 1) result.renderScale = layer.renderQuality;
  return result;
}

