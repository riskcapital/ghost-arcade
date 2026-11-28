/**
 * LED sample points that follow the Master Warp.
 *
 * The render core and the composite mirror both sample the output picture,
 * which is drawn after the Master Warp. A warped picture leaves black around
 * it, so points laid out over the whole frame would read that black. Each
 * point is a position on the picture before the warp; this moves it to where
 * the warp puts that spot on the output, so every LED reads the picture.
 *
 * Same forward model as the output stage (heartbeat.wgsl `master_warp_uv`,
 * blendRenderer `renderMasterWarpToCanvas`): the mesh, in mesh mode, deforms
 * the picture inside the unit square, then the corners pin that square onto
 * the output. A Bezier mesh is followed as straight-edged cells, which is
 * well within one LED's sample.
 */
import type { MeshWarpGrid, Point2D, WarpCorners } from '../types';

export interface MasterWarpLike {
  enabled: boolean;
  mode?: 'corners' | 'mesh';
  corners?: Partial<WarpCorners> | null;
  meshGrid?: MeshWarpGrid | null;
}

const IDENTITY: WarpCorners = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 1, y: 0 },
  bottomLeft: { x: 0, y: 1 },
  bottomRight: { x: 1, y: 1 },
};

function corner(value: Partial<Point2D> | undefined, fallback: Point2D): Point2D {
  const x = Number(value?.x);
  const y = Number(value?.y);
  return {
    x: Number.isFinite(x) ? x : fallback.x,
    y: Number.isFinite(y) ? y : fallback.y,
  };
}

function cornersOf(warp: MasterWarpLike): WarpCorners {
  const c = warp.corners ?? {};
  return {
    topLeft: corner(c.topLeft, IDENTITY.topLeft),
    topRight: corner(c.topRight, IDENTITY.topRight),
    bottomLeft: corner(c.bottomLeft, IDENTITY.bottomLeft),
    bottomRight: corner(c.bottomRight, IDENTITY.bottomRight),
  };
}

function meshOf(warp: MasterWarpLike): MeshWarpGrid | null {
  if (warp.mode !== 'mesh') return null;
  const mesh = warp.meshGrid;
  if (!mesh || mesh.rows < 2 || mesh.cols < 2 || !Array.isArray(mesh.points)) return null;
  if (mesh.points.length < mesh.rows) return null;
  for (const row of mesh.points) if (!Array.isArray(row) || row.length < mesh.cols) return null;
  return mesh;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function bilinear(p00: Point2D, p10: Point2D, p01: Point2D, p11: Point2D, u: number, v: number): Point2D {
  return {
    x: lerp(lerp(p00.x, p10.x, u), lerp(p01.x, p11.x, u), v),
    y: lerp(lerp(p00.y, p10.y, u), lerp(p01.y, p11.y, u), v),
  };
}

function meshPoint(mesh: MeshWarpGrid, p: Point2D): Point2D {
  const fx = Math.min(1, Math.max(0, p.x)) * (mesh.cols - 1);
  const fy = Math.min(1, Math.max(0, p.y)) * (mesh.rows - 1);
  const col = Math.min(mesh.cols - 2, Math.floor(fx));
  const row = Math.min(mesh.rows - 2, Math.floor(fy));
  const at = (r: number, c: number) => corner(mesh.points[r][c], { x: c / (mesh.cols - 1), y: r / (mesh.rows - 1) });
  return bilinear(at(row, col), at(row, col + 1), at(row + 1, col), at(row + 1, col + 1), fx - col, fy - row);
}

function isIdentity(corners: WarpCorners): boolean {
  const near = (a: Point2D, b: Point2D) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
  return near(corners.topLeft, IDENTITY.topLeft) && near(corners.topRight, IDENTITY.topRight)
    && near(corners.bottomLeft, IDENTITY.bottomLeft) && near(corners.bottomRight, IDENTITY.bottomRight);
}

/** The warp to follow, or null when it is off or changes nothing. */
export function activeMasterWarp(warp: MasterWarpLike | null | undefined): MasterWarpLike | null {
  if (!warp?.enabled) return null;
  if (!meshOf(warp) && isIdentity(cornersOf(warp))) return null;
  return warp;
}

/** Where a spot on the picture lands on the output under the warp. */
export function masterWarpPoint(p: Point2D, warp: MasterWarpLike): Point2D {
  const mesh = meshOf(warp);
  const q = mesh ? meshPoint(mesh, p) : p;
  const c = cornersOf(warp);
  const out = bilinear(c.topLeft, c.topRight, c.bottomLeft, c.bottomRight, q.x, q.y);
  return { x: Math.min(1, Math.max(0, out.x)), y: Math.min(1, Math.max(0, out.y)) };
}

/** Sample points moved onto the warped picture; unchanged with no warp. */
export function warpSamplePoints(points: Point2D[], warp: MasterWarpLike | null | undefined): Point2D[] {
  const active = activeMasterWarp(warp);
  if (!active) return points;
  return points.map(point => masterWarpPoint(point, active));
}

/** A short key for change checks (the plan and the cached sample points). */
export function masterWarpKey(warp: MasterWarpLike | null | undefined): string {
  const active = activeMasterWarp(warp);
  if (!active) return '';
  const mesh = meshOf(active);
  return JSON.stringify([cornersOf(active), mesh ? [mesh.rows, mesh.cols, mesh.points] : null]);
}
