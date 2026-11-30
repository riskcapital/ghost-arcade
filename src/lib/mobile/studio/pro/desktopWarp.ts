/**
 * The desktop's layers as Ghost Arcade Pro edits them over the Desktop Link: corner pins and mesh
 * points, the Pencil's Points tool and the Warp brush. Pure: layers and points in, the desktop's own
 * messages (control_point, mesh_point) out.
 *
 * The desktop keeps points in 0..1 of its output with y up; here y is down (the screen's way), and
 * the messages convert back.
 */
export type P = { x: number; y: number };
export type CornerName = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
export const CORNERS: readonly CornerName[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];
export type DesktopWarpLayer = {
  id: string; name: string; visible: boolean; mode: 'corners' | 'mesh';
  corners: Record<CornerName, P>;
  mesh: { rows: number; cols: number; points: P[][] } | null;
};
export type Handle = { kind: 'corner'; corner: CornerName } | { kind: 'mesh'; row: number; col: number };
export type WarpMessage = { type: 'control_point'; layerId: string; corner: CornerName; position: P } | { type: 'mesh_point'; layerId: string; row: number; col: number; position: P };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pt = (v: unknown): P | null => (v && typeof v === 'object' && finite((v as P).x) && finite((v as P).y) ? { x: (v as P).x, y: 1 - (v as P).y } : null);
const out = (p: P): P => ({ x: Math.round(p.x * 1e5) / 1e5, y: Math.round((1 - p.y) * 1e5) / 1e5 });

/** A desktop layer from its sync (null when it has no warp to edit). */
export function readDesktopLayer(raw: unknown): DesktopWarpLayer | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  if (typeof l.id !== 'string' || !l.corners || typeof l.corners !== 'object') return null;
  const c = l.corners as Record<string, unknown>;
  const corners = {} as Record<CornerName, P>;
  for (const k of CORNERS) { const p = pt(c[k]); if (!p) return null; corners[k] = p; }
  let mesh: DesktopWarpLayer['mesh'] = null;
  const g = l.meshGrid as { rows?: unknown; cols?: unknown; points?: unknown } | null;
  if (g && Number.isInteger(g.rows) && Number.isInteger(g.cols) && Array.isArray(g.points) && (g.rows as number) >= 2 && (g.cols as number) >= 2 && (g.rows as number) <= 32 && (g.cols as number) <= 32) {
    const rows = g.points.map((r) => (Array.isArray(r) ? r.map(pt) : []));
    if (rows.length === g.rows && rows.every((r) => r.length === g.cols && r.every(Boolean))) mesh = { rows: g.rows as number, cols: g.cols as number, points: rows as P[][] };
  }
  return { id: l.id, name: typeof l.name === 'string' && l.name ? l.name.slice(0, 60) : 'Layer', visible: l.visible !== false, mode: l.warpMode === 'mesh' && mesh ? 'mesh' : 'corners', corners, mesh };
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

/** The layer's outline (corners, or the mesh's border), for drawing and tap-to-select. */
export function outline(l: DesktopWarpLayer): P[] {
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
export function warpBrush(l: DesktopWarpLayer, at: P, delta: P, radius: number, strength: number, aspect: number): { layer: DesktopWarpLayer; moved: Handle[] } {
  if (l.mode !== 'mesh' || !l.mesh) return { layer: l, moved: [] };
  const moved: Handle[] = [];
  const points = l.mesh.points.map((r, row) => r.map((p, col) => {
    const d = Math.hypot(p.x - at.x, (p.y - at.y) / aspect) / Math.max(1e-4, radius);
    if (d >= 1) return p;
    const f = (1 - d * d) ** 2 * Math.max(0, Math.min(1, strength));
    moved.push({ kind: 'mesh', row, col });
    return { x: p.x + delta.x * f, y: p.y + delta.y * f };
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
  return { ...l, mode: 'mesh', mesh: { rows, cols, points } };
}

/** The desktop's message for one point of the layer as it is now. */
export function messageFor(l: DesktopWarpLayer, h: Handle): WarpMessage {
  const position = out(pointOf(l, h));
  return h.kind === 'corner' ? { type: 'control_point', layerId: l.id, corner: h.corner, position } : { type: 'mesh_point', layerId: l.id, row: h.row, col: h.col, position };
}

/** Messages that turn layer `from` into `to` (only points that differ). */
export function diffMessages(from: DesktopWarpLayer, to: DesktopWarpLayer): WarpMessage[] {
  const msgs: WarpMessage[] = [];
  for (const { h, p } of handles(to)) {
    let was: P | undefined;
    try { was = from.mode === to.mode ? pointOf(from, h) : undefined; } catch { was = undefined; }
    if (!was || Math.abs(was.x - p.x) > 1e-6 || Math.abs(was.y - p.y) > 1e-6) msgs.push(messageFor(to, h));
  }
  return msgs;
}
