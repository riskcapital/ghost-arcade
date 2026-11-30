/**
 * The desktop's layers as Ghost Arcade Pro edits them over the Desktop Link: corner pins and mesh
 * points, the Pencil's Points tool, the Warp brush, Curves (a Bezier mesh's tangent handles) and the
 * Mask. Pure: layers and points in, the desktop's own messages out (control_point, mesh_point,
 * mesh_bezier, mesh_tangents, layer_mask).
 *
 * The desktop keeps points in 0..1 of its output with y up; here y is down (the screen's way), and
 * the messages convert back.
 */
import { evaluateMeshGrid, meshEdgePoint, resolveMeshTangents } from '../../../utils/meshWarp';
import { maskOut, readMask, type DesktopMask } from './desktopMask';

export type P = { x: number; y: number };
/** A mesh point's tangent handles, as offsets from it (sides left out mirror their opposite). */
export type Tan = { right?: P; down?: P; left?: P; up?: P };
export type TanSide = keyof Tan;
export const TAN_SIDES: readonly TanSide[] = ['right', 'down', 'left', 'up'];
export type DesktopMesh = { rows: number; cols: number; points: P[][]; bezier: boolean; tangents: (Tan | null)[][] | null };
export type CornerName = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
export const CORNERS: readonly CornerName[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];
export type DesktopWarpLayer = {
  id: string; name: string; visible: boolean; opacity: number; mode: 'corners' | 'mesh';
  corners: Record<CornerName, P>;
  mesh: DesktopMesh | null;
  mask: DesktopMask | null;
};
export type Handle = { kind: 'corner'; corner: CornerName } | { kind: 'mesh'; row: number; col: number };
export type WarpMessage =
  | { type: 'control_point'; layerId: string; corner: CornerName; position: P }
  | { type: 'mesh_point'; layerId: string; row: number; col: number; position: P }
  | { type: 'mesh_bezier'; layerId: string; bezier: boolean }
  | { type: 'mesh_tangents'; layerId: string; row: number; col: number; tangents: Tan | null }
  | { type: 'layer_mask'; layerId: string; mask: Record<string, unknown> | null }
  | { type: 'parameter'; layerId: string; param: 'opacity' | 'visible'; value: number | boolean };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pt = (v: unknown): P | null => (v && typeof v === 'object' && finite((v as P).x) && finite((v as P).y) ? { x: (v as P).x, y: 1 - (v as P).y } : null);
const out = (p: P): P => ({ x: Math.round(p.x * 1e5) / 1e5, y: Math.round((1 - p.y) * 1e5) / 1e5 });
/** Tangents are offsets, so only their y turns over. */
const tanIn = (v: unknown): Tan | null => {
  if (!v || typeof v !== 'object') return null;
  const t: Tan = {};
  for (const k of TAN_SIDES) { const o = (v as Tan)[k]; if (o && finite(o.x) && finite(o.y)) t[k] = { x: o.x, y: -o.y }; }
  return Object.keys(t).length ? t : null;
};
const tanOut = (t: Tan | null): Tan | null => {
  if (!t) return null;
  const o: Tan = {};
  for (const k of TAN_SIDES) { const v = t[k]; if (v) o[k] = { x: Math.round(v.x * 1e5) / 1e5, y: Math.round(-v.y * 1e5) / 1e5 }; }
  return Object.keys(o).length ? o : null;
};

/** A desktop layer from its sync (null when it has no warp to edit). */
export function readDesktopLayer(raw: unknown): DesktopWarpLayer | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  if (typeof l.id !== 'string' || !l.corners || typeof l.corners !== 'object') return null;
  const c = l.corners as Record<string, unknown>;
  const corners = {} as Record<CornerName, P>;
  for (const k of CORNERS) { const p = pt(c[k]); if (!p) return null; corners[k] = p; }
  let mesh: DesktopWarpLayer['mesh'] = null;
  const g = l.meshGrid as { rows?: unknown; cols?: unknown; points?: unknown; bezier?: unknown; tangents?: unknown } | null;
  if (g && Number.isInteger(g.rows) && Number.isInteger(g.cols) && Array.isArray(g.points) && (g.rows as number) >= 2 && (g.cols as number) >= 2 && (g.rows as number) <= 32 && (g.cols as number) <= 32) {
    const rows = g.points.map((r) => (Array.isArray(r) ? r.map(pt) : []));
    if (rows.length === g.rows && rows.every((r) => r.length === g.cols && r.every(Boolean))) {
      const R = g.rows as number, C = g.cols as number;
      const tangents = Array.isArray(g.tangents) ? Array.from({ length: R }, (_, r) => Array.from({ length: C }, (_, c) => tanIn((g.tangents as unknown[][])[r]?.[c]))) : null;
      mesh = { rows: R, cols: C, points: rows as P[][], bezier: g.bezier === true, tangents: tangents?.some((r) => r.some(Boolean)) ? tangents : null };
    }
  }
  return { id: l.id, name: typeof l.name === 'string' && l.name ? l.name.slice(0, 60) : 'Layer', visible: l.visible !== false, opacity: finite(l.opacity) ? Math.min(1, Math.max(0, l.opacity)) : 1, mode: l.warpMode === 'mesh' && mesh ? 'mesh' : 'corners', corners, mesh, mask: readMask(l.mask) };
}

/** Every point the layer is edited by, in its current mode. */
export function handles(l: DesktopWarpLayer): { h: Handle; p: P }[] {
  if (l.mode === 'mesh' && l.mesh) return l.mesh.points.flatMap((r, row) => r.map((p, col) => ({ h: { kind: 'mesh' as const, row, col }, p })));
  return CORNERS.map((corner) => ({ h: { kind: 'corner' as const, corner }, p: l.corners[corner] }));
}

/** The nearest point within `radius` (0..1 of the output's width; `aspect` = width / height). */
export function hitHandle(l: DesktopWarpLayer, at: P, radius: number, aspect: number): Handle | null {
  let best: Handle | null = null, d0 = radius;
  for (const { h, p } of handles(l)) {
    const d = Math.hypot(p.x - at.x, (p.y - at.y) / aspect);
    if (d <= d0) { d0 = d; best = h; }
  }
  return best;
}

/** The mesh as the desktop's mesh maths takes it (here y down; the maths does not mind which way). */
const gridOf = (m: DesktopMesh) => ({ rows: m.rows, cols: m.cols, points: m.points, bezier: m.bezier, tangents: m.tangents ?? undefined });

/** Points along the edge from (r0,c0) to its right or lower neighbour, curved on a Bezier mesh. */
export function edgePoints(m: DesktopMesh, r0: number, c0: number, r1: number, c1: number, segments = 12): P[] {
  if (!m.bezier) return [m.points[r0][c0], m.points[r1][c1]];
  const g = gridOf(m);
  return Array.from({ length: segments + 1 }, (_, i) => meshEdgePoint(g, r0, c0, r1, c1, i / segments));
}

/** Every row and column line of the mesh (curved where it is a Bezier mesh). */
export function meshLines(m: DesktopMesh): P[][] {
  const join = (edges: P[][]) => edges.flatMap((e, i) => (i ? e.slice(1) : e));
  const lines: P[][] = [];
  for (let r = 0; r < m.rows; r++) lines.push(join(Array.from({ length: m.cols - 1 }, (_, c) => edgePoints(m, r, c, r, c + 1))));
  for (let c = 0; c < m.cols; c++) lines.push(join(Array.from({ length: m.rows - 1 }, (_, r) => edgePoints(m, r, c, r + 1, c))));
  return lines;
}

/** The layer's outline (corners, or the mesh's border), for drawing and tap-to-select. */
export function outline(l: DesktopWarpLayer): P[] {
  if (l.mode === 'mesh' && l.mesh && l.mesh.bezier) {
    const m = l.mesh, R = m.rows - 1, C = m.cols - 1, o: P[] = [];
    for (let c = 0; c < C; c++) o.push(...edgePoints(m, 0, c, 0, c + 1).slice(0, -1));
    for (let r = 0; r < R; r++) o.push(...edgePoints(m, r, C, r + 1, C).slice(0, -1));
    for (let c = C; c > 0; c--) o.push(...edgePoints(m, R, c - 1, R, c).reverse().slice(0, -1));
    for (let r = R; r > 0; r--) o.push(...edgePoints(m, r - 1, 0, r, 0).reverse().slice(0, -1));
    return o;
  }
  if (l.mode === 'mesh' && l.mesh) {
    const g = l.mesh.points, R = l.mesh.rows - 1, C = l.mesh.cols - 1;
    return [...g[0], ...g.slice(1).map((r) => r[C]), ...[...g[R]].reverse().slice(1), ...g.slice(1, R).map((r) => r[0]).reverse()];
  }
  return CORNERS.map((k) => l.corners[k]);
}

export function inside(poly: readonly P[], p: P): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

export function pointOf(l: DesktopWarpLayer, h: Handle): P {
  return h.kind === 'corner' ? l.corners[h.corner] : l.mesh!.points[h.row][h.col];
}

export function withPoint(l: DesktopWarpLayer, h: Handle, p: P): DesktopWarpLayer {
  if (h.kind === 'corner') return { ...l, corners: { ...l.corners, [h.corner]: p } };
  const points = l.mesh!.points.map((r, ri) => (ri === h.row ? r.map((q, ci) => (ci === h.col ? p : q)) : r));
  return { ...l, mesh: { ...l.mesh!, points } };
}

/**
 * The Warp brush: mesh points within `radius` of `at` move with the Pencil by `delta`, most at the
 * centre (smooth falloff), scaled by `strength` (pressure). Border points move too: it is clay.
 */
export function warpBrush(l: DesktopWarpLayer, at: P, delta: P, radius: number, strength: number, aspect: number, pinned?: Pins): { layer: DesktopWarpLayer; moved: Handle[] } {
  if (l.mode !== 'mesh' || !l.mesh) return { layer: l, moved: [] };
  const moved: Handle[] = [];
  const points = l.mesh.points.map((r, row) => r.map((p, col) => {
    if (pinned?.has(pinKey(row, col))) return p;
    const d = Math.hypot(p.x - at.x, (p.y - at.y) / aspect) / Math.max(1e-4, radius);
    if (d >= 1) return p;
    const f = (1 - d * d) ** 2 * Math.max(0, Math.min(1, strength));
    moved.push({ kind: 'mesh', row, col });
    return { x: p.x + delta.x * f, y: p.y + delta.y * f };
  }));
  return { layer: { ...l, mesh: { ...l.mesh, points } }, moved };
}

/** Mesh points the Warp brush leaves alone (kept on this iPad; the desktop has no pins). */
export type Pins = ReadonlySet<string>;
export const pinKey = (row: number, col: number) => `${row},${col}`;

/**
 * The Smooth brush: under the brush, each point eases towards the middle of its neighbours, so dents
 * and kinks relax while the overall shape stays. Points inside the mesh use their four neighbours;
 * points on its border slide along the border (their two border neighbours), and the mesh's four
 * corners and pinned points stay put. `strength` 0..1 is how far one dab goes.
 */
export function smoothBrush(l: DesktopWarpLayer, at: P, radius: number, strength: number, aspect: number, pinned?: Pins): { layer: DesktopWarpLayer; moved: Handle[] } {
  if (l.mode !== 'mesh' || !l.mesh) return { layer: l, moved: [] };
  const g = l.mesh.points, R = l.mesh.rows - 1, C = l.mesh.cols - 1;
  const moved: Handle[] = [];
  const points = g.map((r, row) => r.map((p, col) => {
    const edgeR = row === 0 || row === R, edgeC = col === 0 || col === C;
    if ((edgeR && edgeC) || pinned?.has(pinKey(row, col))) return p;
    const d = Math.hypot(p.x - at.x, (p.y - at.y) / aspect) / Math.max(1e-4, radius);
    if (d >= 1) return p;
    const n = edgeR ? [g[row][col - 1], g[row][col + 1]] : edgeC ? [g[row - 1][col], g[row + 1][col]] : [g[row][col - 1], g[row][col + 1], g[row - 1][col], g[row + 1][col]];
    const mx = n.reduce((a, q) => a + q.x, 0) / n.length, my = n.reduce((a, q) => a + q.y, 0) / n.length;
    const f = (1 - d * d) ** 2 * Math.max(0, Math.min(1, strength));
    if (Math.hypot(mx - p.x, my - p.y) < 1e-7) return p;
    moved.push({ kind: 'mesh', row, col });
    return { x: p.x + (mx - p.x) * f, y: p.y + (my - p.y) * f };
  }));
  return { layer: { ...l, mesh: { ...l.mesh, points } }, moved };
}

/** A mesh of rows × cols laid on the layer's corners (bilinear), so switching to mesh does not move the picture. */
export function meshFromCorners(l: DesktopWarpLayer, rows = 5, cols = 5): DesktopWarpLayer {
  const { topLeft: a, topRight: b, bottomRight: c, bottomLeft: d } = l.corners;
  const points = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, k) => {
    const u = k / (cols - 1), v = r / (rows - 1);
    const top = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, bottom = { x: d.x + (c.x - d.x) * u, y: d.y + (c.y - d.y) * u };
    return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
  }));
  return { ...l, mode: 'mesh', mesh: { rows, cols, points, bezier: false, tangents: null } };
}

/** The mesh at a new size, laid on the old one (curves included), so the picture stays where it is. Handles start straight. */
export function resampleMesh(l: DesktopWarpLayer, rows: number, cols: number): DesktopWarpLayer {
  if (!l.mesh) return meshFromCorners(l, rows, cols);
  const g = gridOf(l.mesh);
  // The mesh maths runs y up the rows (1 at row 0); the points themselves can be either way up.
  const points = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => evaluateMeshGrid(g, c / (cols - 1), 1 - r / (rows - 1))));
  return { ...l, mode: 'mesh', mesh: { rows, cols, points, bezier: false, tangents: null } };
}

/** The four corners of a mesh (for going back to corners without a jump). */
export function cornersOfMesh(l: DesktopWarpLayer): DesktopWarpLayer {
  if (!l.mesh) return l;
  const g = l.mesh.points, R = l.mesh.rows - 1, C = l.mesh.cols - 1;
  return { ...l, mode: 'corners', corners: { topLeft: g[0][0], topRight: g[0][C], bottomRight: g[R][C], bottomLeft: g[R][0] } };
}

/** The tangent handles shown on a mesh point (every side that has a neighbour), as points. */
export function tangentHandles(m: DesktopMesh, row: number, col: number): { side: TanSide; p: P }[] {
  const t = resolveMeshTangents(gridOf(m), row, col), at = m.points[row][col];
  const has: Record<TanSide, boolean> = { right: col < m.cols - 1, left: col > 0, down: row < m.rows - 1, up: row > 0 };
  return TAN_SIDES.filter((s) => has[s]).map((side) => ({ side, p: { x: at.x + t[side].x, y: at.y + t[side].y } }));
}

const OPP: Record<TanSide, TanSide> = { right: 'left', left: 'right', down: 'up', up: 'down' };
const withTan = (m: DesktopMesh, row: number, col: number, t: Tan | null): DesktopMesh => {
  const tangents = Array.from({ length: m.rows }, (_, r) => Array.from({ length: m.cols }, (_, c) => (r === row && c === col ? t : m.tangents?.[r]?.[c] ?? null)));
  return { ...m, bezier: true, tangents: tangents.some((r) => r.some(Boolean)) ? tangents : null };
};

/** Whether a point's handles on `side`'s axis move as one (both sides are not stored separately). */
export function tangentLinked(m: DesktopMesh, row: number, col: number, side: TanSide): boolean {
  const t = m.tangents?.[row]?.[col];
  return !t?.[side] || !t?.[OPP[side]];
}

/** Drag one tangent handle to `to`: a linked pair turns together (the opposite mirrors it). Curves the mesh. */
export function setTangent(l: DesktopWarpLayer, row: number, col: number, side: TanSide, to: P): DesktopWarpLayer {
  if (!l.mesh) return l;
  const at = l.mesh.points[row][col], cur: Tan = { ...(l.mesh.tangents?.[row]?.[col] ?? {}) };
  const linked = tangentLinked(l.mesh, row, col, side);
  cur[side] = { x: to.x - at.x, y: to.y - at.y };
  if (linked) delete cur[OPP[side]];
  return { ...l, mesh: withTan(l.mesh, row, col, cur) };
}

/** Whether a point's handles move on their own (every side stored). */
export function tangentsBroken(m: DesktopMesh, row: number, col: number): boolean {
  const t = m.tangents?.[row]?.[col];
  return !!t && TAN_SIDES.every((s) => !!t[s]);
}

/** Let each handle of a point move on its own (a sharp bend), or join each pair again. */
export function breakTangents(l: DesktopWarpLayer, row: number, col: number, broken: boolean): DesktopWarpLayer {
  if (!l.mesh) return l;
  const r = resolveMeshTangents(gridOf(l.mesh), row, col);
  if (broken) return { ...l, mesh: withTan(l.mesh, row, col, { right: r.right, down: r.down, left: r.left, up: r.up }) };
  const t = l.mesh.tangents?.[row]?.[col];
  const joined: Tan = { ...(t?.right || t?.left ? { right: r.right } : {}), ...(t?.down || t?.up ? { down: r.down } : {}) };
  return { ...l, mesh: withTan(l.mesh, row, col, Object.keys(joined).length ? joined : null) };
}

/** A point's edges straight again. */
export function straighten(l: DesktopWarpLayer, row: number, col: number): DesktopWarpLayer {
  return l.mesh ? { ...l, mesh: { ...withTan(l.mesh, row, col, null), bezier: l.mesh.bezier } } : l;
}

/** Curved edges on or off for the whole mesh (its handles are kept either way). */
export const setBezier = (l: DesktopWarpLayer, on: boolean): DesktopWarpLayer => (l.mesh ? { ...l, mesh: { ...l.mesh, bezier: on } } : l);

/** The desktop's message for one point of the layer as it is now. */
export function messageFor(l: DesktopWarpLayer, h: Handle): WarpMessage {
  const position = out(pointOf(l, h));
  return h.kind === 'corner' ? { type: 'control_point', layerId: l.id, corner: h.corner, position } : { type: 'mesh_point', layerId: l.id, row: h.row, col: h.col, position };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Messages that turn layer `from` into `to` (only what differs: points, curves, the mask). */
export function diffMessages(from: DesktopWarpLayer, to: DesktopWarpLayer): WarpMessage[] {
  const msgs: WarpMessage[] = [];
  for (const { h, p } of handles(to)) {
    let was: P | undefined;
    try { was = from.mode === to.mode ? pointOf(from, h) : undefined; } catch { was = undefined; }
    if (!was || Math.abs(was.x - p.x) > 1e-6 || Math.abs(was.y - p.y) > 1e-6) msgs.push(messageFor(to, h));
  }
  const a = from.mesh, b = to.mesh;
  if (to.mode === 'mesh' && b) {
    const fit = !!a && a.rows === b.rows && a.cols === b.cols;
    if (!a || a.bezier !== b.bezier) msgs.push({ type: 'mesh_bezier', layerId: to.id, bezier: b.bezier });
    for (let r = 0; r < b.rows; r++) for (let c = 0; c < b.cols; c++) {
      const t = tanOut(b.tangents?.[r]?.[c] ?? null), was = fit ? tanOut(a!.tangents?.[r]?.[c] ?? null) : null;
      if (!same(t, was) && (fit || t)) msgs.push({ type: 'mesh_tangents', layerId: to.id, row: r, col: c, tangents: t });
    }
  }
  if (!same(maskOut(from.mask), maskOut(to.mask))) msgs.push({ type: 'layer_mask', layerId: to.id, mask: maskOut(to.mask) });
  if (from.opacity !== to.opacity) msgs.push({ type: 'parameter', layerId: to.id, param: 'opacity', value: to.opacity });
  if (from.visible !== to.visible) msgs.push({ type: 'parameter', layerId: to.id, param: 'visible', value: to.visible });
  return msgs;
}
