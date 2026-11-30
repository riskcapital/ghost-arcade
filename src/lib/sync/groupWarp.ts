/**
 * A group's warp carries its children.
 *
 * The render core has no group pass: groups are flattened and every child
 * draws with its own corner pin. Warping the group (its corners, or its mesh)
 * therefore moved nothing. This maps each child's corners through the
 * group's warp instead, the same forward model a layer uses for itself: the
 * mesh, in mesh mode, deforms the unit square, then the corners pin that
 * square onto the output. A child's own mesh sits inside its corner pin, so
 * moving its four corners moves all of it.
 *
 * Coordinates are layer space: x right, y up (createDefaultCorners), and a
 * mesh's row 0 is the top row.
 */
import type { Layer, MeshWarpGrid, Point2D, WarpCorners } from '../types';

type WarpSource = Pick<Layer, 'corners' | 'warpMode' | 'meshGrid'>;

const REST: WarpCorners = {
  topLeft: { x: 0, y: 1 },
  topRight: { x: 1, y: 1 },
  bottomLeft: { x: 0, y: 0 },
  bottomRight: { x: 1, y: 0 },
};

const finite = (value: unknown, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const pt = (p: Partial<Point2D> | undefined, fallback: Point2D): Point2D => ({
  x: finite(p?.x, fallback.x),
  y: finite(p?.y, fallback.y),
});
const near = (a: Point2D, b: Point2D) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function cornersOf(source: WarpSource): WarpCorners {
  const c = source.corners;
  return {
    topLeft: pt(c?.topLeft, REST.topLeft),
    topRight: pt(c?.topRight, REST.topRight),
    bottomLeft: pt(c?.bottomLeft, REST.bottomLeft),
    bottomRight: pt(c?.bottomRight, REST.bottomRight),
  };
}

function meshOf(source: WarpSource): MeshWarpGrid | null {
  if (source.warpMode !== 'mesh') return null;
  const mesh = source.meshGrid;
  if (!mesh || mesh.rows < 2 || mesh.cols < 2 || !Array.isArray(mesh.points) || mesh.points.length < mesh.rows) return null;
  for (const row of mesh.points) if (!Array.isArray(row) || row.length < mesh.cols) return null;
  // An untouched mesh is the even lattice: nothing to follow.
  for (let r = 0; r < mesh.rows; r++) {
    for (let c = 0; c < mesh.cols; c++) {
      if (!near(pt(mesh.points[r][c], { x: NaN, y: NaN }), { x: c / (mesh.cols - 1), y: 1 - r / (mesh.rows - 1) })) return mesh;
    }
  }
  return null;
}

function cornersAreRest(c: WarpCorners): boolean {
  return near(c.topLeft, REST.topLeft) && near(c.topRight, REST.topRight)
    && near(c.bottomLeft, REST.bottomLeft) && near(c.bottomRight, REST.bottomRight);
}

/** True when the group's warp moves anything. */
export function groupWarpActive(group: WarpSource): boolean {
  return !!meshOf(group) || !cornersAreRest(cornersOf(group));
}

function meshPoint(mesh: MeshWarpGrid, p: Point2D): Point2D {
  // Rows run top to bottom, so the row coordinate is measured down from y = 1.
  const fx = Math.min(1, Math.max(0, p.x)) * (mesh.cols - 1);
  const fy = Math.min(1, Math.max(0, 1 - p.y)) * (mesh.rows - 1);
  const col = Math.min(mesh.cols - 2, Math.floor(fx));
  const row = Math.min(mesh.rows - 2, Math.floor(fy));
  const at = (r: number, c: number) => pt(mesh.points[r][c], { x: c / (mesh.cols - 1), y: 1 - r / (mesh.rows - 1) });
  const u = fx - col;
  const v = fy - row;
  const a = at(row, col), b = at(row, col + 1), c = at(row + 1, col), d = at(row + 1, col + 1);
  return { x: lerp(lerp(a.x, b.x, u), lerp(c.x, d.x, u), v), y: lerp(lerp(a.y, b.y, u), lerp(c.y, d.y, u), v) };
}

/** Where a point on the group's rest square lands under the group's warp. */
export function groupWarpPoint(p: Point2D, group: WarpSource): Point2D {
  const mesh = meshOf(group);
  const q = mesh ? meshPoint(mesh, p) : p;
  const c = cornersOf(group);
  const u = q.x;
  const v = 1 - q.y; // 0 at the top edge
  return {
    x: lerp(lerp(c.topLeft.x, c.topRight.x, u), lerp(c.bottomLeft.x, c.bottomRight.x, u), v),
    y: lerp(lerp(c.topLeft.y, c.topRight.y, u), lerp(c.bottomLeft.y, c.bottomRight.y, u), v),
  };
}

const cache = new WeakMap<object, { group: WarpCorners | undefined; mesh: unknown; mode: unknown; out: WarpCorners }>();

/**
 * The child's corners carried by the group's warp. Returns the child's own
 * corners object when the group warp changes nothing, and the same mapped
 * object while neither side changes (the sync's caches compare by identity).
 */
export function childCornersInGroup(child: Pick<Layer, 'corners'>, group: WarpSource): Layer['corners'] {
  const own = child.corners;
  if (!own || !groupWarpActive(group)) return own;
  const hit = cache.get(own);
  if (hit && hit.group === group.corners && hit.mesh === group.meshGrid && hit.mode === group.warpMode) return hit.out;
  const mine = cornersOf(child as WarpSource);
  const out: WarpCorners = {
    topLeft: groupWarpPoint(mine.topLeft, group),
    topRight: groupWarpPoint(mine.topRight, group),
    bottomLeft: groupWarpPoint(mine.bottomLeft, group),
    bottomRight: groupWarpPoint(mine.bottomRight, group),
  };
  cache.set(own, { group: group.corners, mesh: group.meshGrid, mode: group.warpMode, out });
  return out;
}
