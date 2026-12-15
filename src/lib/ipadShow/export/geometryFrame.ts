/**
 * Export for iPad: the chosen Screen as the iPad's program frame, and the
 * output warp (spec 2.2).
 *
 * Output-stage geometry is authored y down (a Screen's `cropY` is its top
 * edge; `cornersFromRect` puts topLeft at the smallest y); layer geometry is
 * y up. A layer point p (y up) lands on the program at
 *   ((p.x − cropX) / cropW, ((1 − p.y) − cropY) / cropH).
 *
 * The core draws a Screen pixel d (0..1 of the projector, y down) from the
 * canvas point MW⁻¹(S(d)): S is the Screen's own warp (its crop, its corner
 * quad or its mesh: positions on the master canvas) and MW the Master Warp
 * (its points are destinations). The iPad draws the program and then places
 * it with `output.warp` (where the program's corners land). So the output
 * warp is G(p) = S⁻¹(MW(crop + p · size)).
 */
import type { MeshWarpGrid, OutputSliceShape, Point2D, Project, WarpCorners } from '../../types';
import type { IpadOutput, IpadReportItem, Pt } from '../ipadShowSchema';
import { evaluateMeshByRows, invertMeshByRows, meshGridHasTangents } from '../../utils/meshWarp';
import { WARP_ERROR_LIMIT_PX, type ProgramSize } from './geometryWarp';

/** The Screen the iPad replaces, or the whole canvas. Crop in master-canvas 0..1, top-origin. */
export type ExportScreen = {
  sliceId: string | null;
  name: string;
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  rotation: 0 | 90 | 180 | 270;
  /** The Screen's own warp (sample positions on the master canvas, y down). */
  warpMode?: 'rect' | 'corners' | 'mesh';
  corners?: WarpCorners;
  meshGrid?: MeshWarpGrid;
};

/** A Screen as saved (`OutputSliceShape` plus its warp), or null for the whole canvas. */
export type ScreenSource = (OutputSliceShape & { warpMode?: 'rect' | 'corners' | 'mesh'; corners?: WarpCorners; meshGrid?: MeshWarpGrid }) | null;

const finiteOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function exportScreen(slice: ScreenSource): ExportScreen {
  if (!slice) return { sliceId: null, name: 'Whole canvas', cropX: 0, cropY: 0, cropW: 1, cropH: 1, rotation: 0 };
  const cropW = Math.max(1e-4, finiteOr(slice.cropW, 1));
  const cropH = Math.max(1e-4, finiteOr(slice.cropH, 1));
  const rotation = ([0, 90, 180, 270] as const).find((r) => r === slice.rotation) ?? 0;
  return {
    sliceId: slice.id,
    name: slice.name || 'Screen',
    cropX: finiteOr(slice.cropX, 0),
    cropY: finiteOr(slice.cropY, 0),
    cropW,
    cropH,
    rotation,
    ...(slice.warpMode ? { warpMode: slice.warpMode } : {}),
    ...(slice.corners ? { corners: slice.corners } : {}),
    ...(slice.meshGrid ? { meshGrid: slice.meshGrid } : {}),
  };
}

/** A layer-space point (y up) on the program (y down). */
export function flattenToScreen(screen: ExportScreen, p: Point2D): Pt {
  return { x: (p.x - screen.cropX) / screen.cropW, y: (1 - p.y - screen.cropY) / screen.cropH };
}

/** The flatten as a function, for `fitLayerWarp`. */
export const screenFlatten = (screen: ExportScreen) => (p: Point2D): Pt => flattenToScreen(screen, p);

// ── Output warp ───────────────────────────────────────────────────────────

/** Bilinear over corners authored y down (topLeft at (0, 0)). */
function bilinearDown(c: WarpCorners, p: Point2D): Pt {
  const u = p.x, v = p.y;
  const top = { x: c.topLeft.x + (c.topRight.x - c.topLeft.x) * u, y: c.topLeft.y + (c.topRight.y - c.topLeft.y) * u };
  const bottom = { x: c.bottomLeft.x + (c.bottomRight.x - c.bottomLeft.x) * u, y: c.bottomLeft.y + (c.bottomRight.y - c.bottomLeft.y) * u };
  return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
}

/** Inverse of `bilinearDown` by Newton, from the middle. */
function inverseBilinearDown(c: WarpCorners, q: Point2D): Pt | null {
  let u = 0.5, v = 0.5;
  for (let i = 0; i < 32; i++) {
    const p = bilinearDown(c, { x: u, y: v });
    const ex = q.x - p.x, ey = q.y - p.y;
    if (ex * ex + ey * ey < 1e-24) break;
    const h = 1e-6;
    const pu = bilinearDown(c, { x: u + h, y: v }), pv = bilinearDown(c, { x: u, y: v + h });
    const a = (pu.x - p.x) / h, b = (pv.x - p.x) / h, cc = (pu.y - p.y) / h, d = (pv.y - p.y) / h;
    const det = a * d - b * cc;
    if (Math.abs(det) < 1e-14) return null;
    u += (ex * d - ey * b) / det;
    v += (a * ey - cc * ex) / det;
  }
  return Number.isFinite(u) && Number.isFinite(v) ? { x: u, y: v } : null;
}

const IDENTITY_DOWN: WarpCorners = {
  topLeft: { x: 0, y: 0 }, topRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 1 }, bottomRight: { x: 1, y: 1 },
};

function cornersIdentity(c: WarpCorners | undefined): boolean {
  if (!c) return true;
  return (['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const)
    .every((k) => Math.abs(c[k].x - IDENTITY_DOWN[k].x) < 1e-4 && Math.abs(c[k].y - IDENTITY_DOWN[k].y) < 1e-4);
}

function meshIdentityDown(g: MeshWarpGrid | undefined): boolean {
  if (!g || g.rows < 2 || g.cols < 2) return true;
  if (meshGridHasTangents(g)) return false;
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
    const p = g.points[r]?.[c];
    if (p && (Math.abs(p.x - c / (g.cols - 1)) > 1e-4 || Math.abs(p.y - r / (g.rows - 1)) > 1e-4)) return false;
  }
  return true;
}

type MasterWarp = NonNullable<Project['outputMasterWarp']>;

/** The Master Warp as the core takes it: only the geometry of its declared mode. */
function masterForward(master: MasterWarp | undefined): ((p: Point2D) => Pt) | null {
  if (!master?.enabled) return null;
  if (master.mode === 'mesh') {
    const g = master.meshGrid;
    if (!g || meshIdentityDown(g)) return null;
    return (p) => evaluateMeshByRows(g, p.x, p.y);
  }
  const c = master.corners;
  if (!c || cornersIdentity(c)) return null;
  return (p) => bilinearDown(c, p);
}

/** The Screen's own sampling, inverted: master-canvas point → projector position. */
function screenInverse(screen: ExportScreen): { inverse: (m: Point2D) => Pt | null; cornerPin: boolean } {
  const rect = (m: Point2D): Pt => ({ x: (m.x - screen.cropX) / screen.cropW, y: (m.y - screen.cropY) / screen.cropH });
  if (screen.warpMode === 'corners' && screen.corners) {
    const c = screen.corners;
    return { inverse: (m) => inverseBilinearDown(c, m), cornerPin: true };
  }
  if (screen.warpMode === 'mesh' && screen.meshGrid && screen.meshGrid.rows >= 2 && screen.meshGrid.cols >= 2) {
    const g = screen.meshGrid;
    return { inverse: (m) => invertMeshByRows(g, m), cornerPin: false };
  }
  return { inverse: rect, cornerPin: true };
}

export type OutputWarpResult = {
  warp?: NonNullable<IpadOutput['warp']>;
  /** Largest distance, program px, between the four-corner warp and the full one. */
  cornerError: number;
  reportItems: IpadReportItem[];
};

const LATTICE = 9;

/**
 * The iPad output warp for this Screen: corners when the Master Warp and the
 * Screen's warp are both corner pins (or absent), else corners plus a 9 × 9
 * lattice. Undefined warp when nothing moves.
 */
export function outputWarpFor(
  screen: ExportScreen,
  project: Pick<Project, 'outputMasterWarp'>,
  program: ProgramSize = { width: 1920, height: 1080 },
): OutputWarpResult {
  const master = masterForward(project.outputMasterWarp);
  const { inverse, cornerPin } = screenInverse(screen);
  const screenMoves = screen.warpMode === 'corners' ? !!screen.corners : screen.warpMode === 'mesh' ? !meshIdentityDown(screen.meshGrid) : false;
  if (!master && !screenMoves) return { cornerError: 0, reportItems: [] };
  const masterIsCorners = !master || project.outputMasterWarp?.mode !== 'mesh';

  const failed: Pt[] = [];
  const G = (p: Pt): Pt => {
    const canvas = { x: screen.cropX + p.x * screen.cropW, y: screen.cropY + p.y * screen.cropH };
    const m = master ? master(canvas) : canvas;
    const d = inverse(m);
    if (!d) { failed.push(p); return { x: p.x, y: p.y }; }
    return d;
  };
  const corners: [Pt, Pt, Pt, Pt] = [G({ x: 0, y: 0 }), G({ x: 1, y: 0 }), G({ x: 1, y: 1 }), G({ x: 0, y: 1 })];
  const points: Pt[] = [];
  for (let r = 0; r < LATTICE; r++) for (let c = 0; c < LATTICE; c++) points.push(G({ x: c / (LATTICE - 1), y: r / (LATTICE - 1) }));

  // How far the four corners alone are from the full warp. The iPad places
  // the program by inverse-bilinear (outputPass.ts), so the corners act bilinearly.
  let cornerError = 0;
  const bilinear = (u: number, v: number): Pt => {
    const top = { x: corners[0].x + (corners[1].x - corners[0].x) * u, y: corners[0].y + (corners[1].y - corners[0].y) * u };
    const bottom = { x: corners[3].x + (corners[2].x - corners[3].x) * u, y: corners[3].y + (corners[2].y - corners[3].y) * u };
    return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
  };
  for (let r = 0; r < LATTICE; r++) for (let c = 0; c < LATTICE; c++) {
    const a = points[r * LATTICE + c], b = bilinear(c / (LATTICE - 1), r / (LATTICE - 1));
    cornerError = Math.max(cornerError, Math.hypot((a.x - b.x) * program.width, (a.y - b.y) * program.height));
  }
  cornerError = Math.round(cornerError * 1000) / 1000;

  const reportItems: IpadReportItem[] = [];
  const both = masterIsCorners && cornerPin;
  const warp: NonNullable<IpadOutput['warp']> = { corners };
  if (!both || cornerError > WARP_ERROR_LIMIT_PX) {
    warp.grid = { cols: LATTICE, rows: LATTICE };
    warp.points = points;
    if (cornerError > WARP_ERROR_LIMIT_PX) {
      reportItems.push({ code: 'output.warp-simplified', category: 'looks-different', subject: screen.name, values: { px: Math.round(cornerError * 10) / 10 } });
    }
  }
  if (failed.length) {
    reportItems.push({ code: 'output.warp-unsolved', category: 'looks-different', subject: screen.name, values: { count: failed.length } });
  }
  return { warp, cornerError, reportItems };
}
