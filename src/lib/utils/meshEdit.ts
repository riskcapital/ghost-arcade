import type { MeshWarpGrid, Point2D } from '../types';
import { evaluateMeshCell, invertMeshByRows, meshRestLattice } from './meshWarp';

/**
 * Editing a mesh's lattice without changing the picture: rows and columns can
 * be added anywhere and slid along the surface, so a mesh can be dense where
 * a surface needs it and its lines need not be evenly spaced.
 *
 * Positions are grid positions: `gy` counts rows from the top (row 0) and
 * `gx` columns from the left, fractional between them. A new or slid line is
 * placed on the warped surface where that grid position already shows, and
 * its rest (the part of the layer's picture it carries) is interpolated the
 * same way, so the picture stays put; only the control points move.
 */

/** Most points per side a mesh can be edited up to. */
export const MESH_EDIT_MAX_SIDE = 16;
/** A new line keeps this share of a cell from its neighbours. */
const MIN_GAP = 0.08;

const lerp = (a: Point2D, b: Point2D, t: number): Point2D => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Where a layer-local point (0..1, y up) sits on the mesh, as fractional row and column, or null off the mesh. */
export function meshGridPosition(grid: MeshWarpGrid, local: Point2D): { gx: number; gy: number } | null {
  const at = invertMeshByRows(grid, local);
  if (!at) return null;
  return { gx: at.x * (grid.cols - 1), gy: at.y * (grid.rows - 1) };
}

/** The surface point and rest at fractional row `gy` for column `c` of `grid`. */
function alongColumn(grid: MeshWarpGrid, rest: Point2D[][], c: number, gy: number): { point: Point2D; rest: Point2D } {
  const r = Math.max(0, Math.min(grid.rows - 2, Math.floor(gy)));
  const v = Math.max(0, Math.min(1, gy - r));
  const cc = Math.min(c, grid.cols - 2);
  return { point: evaluateMeshCell(grid, r, cc, c - cc, v), rest: lerp(rest[r][c], rest[r + 1][c], v) };
}

/** The surface point and rest at fractional column `gx` for row `r` of `grid`. */
function alongRow(grid: MeshWarpGrid, rest: Point2D[][], r: number, gx: number): { point: Point2D; rest: Point2D } {
  const c = Math.max(0, Math.min(grid.cols - 2, Math.floor(gx)));
  const u = Math.max(0, Math.min(1, gx - c));
  const rr = Math.min(r, grid.rows - 2);
  return { point: evaluateMeshCell(grid, rr, c, u, r - rr), rest: lerp(rest[r][c], rest[r][c + 1], u) };
}

/** A row added at fractional row `gy`, or null when it would sit on a line or the mesh is full. */
export function insertMeshRow(grid: MeshWarpGrid, gy: number): MeshWarpGrid | null {
  if (grid.rows >= MESH_EDIT_MAX_SIDE) return null;
  const r = Math.floor(gy), v = gy - r;
  if (r < 0 || r > grid.rows - 2 || v < MIN_GAP || v > 1 - MIN_GAP) return null;
  const rest = meshRestLattice(grid);
  const row = Array.from({ length: grid.cols }, (_, c) => alongColumn(grid, rest, c, gy));
  const out: MeshWarpGrid = {
    ...grid,
    rows: grid.rows + 1,
    points: [...grid.points.slice(0, r + 1), row.map((x) => x.point), ...grid.points.slice(r + 1)],
    rest: [...rest.slice(0, r + 1), row.map((x) => x.rest), ...rest.slice(r + 1)],
  };
  if (grid.tangents) out.tangents = [...grid.tangents.slice(0, r + 1), Array(grid.cols).fill(null), ...grid.tangents.slice(r + 1)];
  return out;
}

/** A column added at fractional column `gx`, or null when it would sit on a line or the mesh is full. */
export function insertMeshColumn(grid: MeshWarpGrid, gx: number): MeshWarpGrid | null {
  if (grid.cols >= MESH_EDIT_MAX_SIDE) return null;
  const c = Math.floor(gx), u = gx - c;
  if (c < 0 || c > grid.cols - 2 || u < MIN_GAP || u > 1 - MIN_GAP) return null;
  const rest = meshRestLattice(grid);
  const col = Array.from({ length: grid.rows }, (_, r) => alongRow(grid, rest, r, gx));
  const out: MeshWarpGrid = {
    ...grid,
    cols: grid.cols + 1,
    points: grid.points.map((row, r) => [...row.slice(0, c + 1), col[r].point, ...row.slice(c + 1)]),
    rest: rest.map((row, r) => [...row.slice(0, c + 1), col[r].rest, ...row.slice(c + 1)]),
  };
  if (grid.tangents) out.tangents = grid.tangents.map((row) => [...row.slice(0, c + 1), null, ...row.slice(c + 1)]);
  return out;
}

/** Adds a row and a column through a layer-local point, so a point lands there. Null when neither fits. */
export function insertMeshPointAt(grid: MeshWarpGrid, local: Point2D): MeshWarpGrid | null {
  const at = meshGridPosition(grid, local);
  if (!at) return null;
  const withRow = insertMeshRow(grid, at.gy);
  // The new row shifts the rows below it, not the columns: gx still holds.
  const base = withRow ?? grid;
  const withCol = insertMeshColumn(base, at.gx);
  return withCol ?? withRow;
}

/** An inner row slid to fractional row `gy` (between its neighbours), along the surface. */
export function slideMeshRow(grid: MeshWarpGrid, row: number, gy: number): MeshWarpGrid | null {
  if (row <= 0 || row >= grid.rows - 1) return null;
  const target = Math.max(row - 1 + MIN_GAP, Math.min(row + 1 - MIN_GAP, gy));
  const rest = meshRestLattice(grid);
  const line = Array.from({ length: grid.cols }, (_, c) => alongColumn(grid, rest, c, target));
  return {
    ...grid,
    points: grid.points.map((p, r) => (r === row ? line.map((x) => x.point) : p)),
    rest: rest.map((p, r) => (r === row ? line.map((x) => x.rest) : p)),
  };
}

/** An inner column slid to fractional column `gx` (between its neighbours), along the surface. */
export function slideMeshColumn(grid: MeshWarpGrid, col: number, gx: number): MeshWarpGrid | null {
  if (col <= 0 || col >= grid.cols - 1) return null;
  const target = Math.max(col - 1 + MIN_GAP, Math.min(col + 1 - MIN_GAP, gx));
  const rest = meshRestLattice(grid);
  const line = Array.from({ length: grid.rows }, (_, r) => alongRow(grid, rest, r, target));
  return {
    ...grid,
    points: grid.points.map((p, r) => p.map((q, c) => (c === col ? line[r].point : q))),
    rest: rest.map((p, r) => p.map((q, c) => (c === col ? line[r].rest : q))),
  };
}
