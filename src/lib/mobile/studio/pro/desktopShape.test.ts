import { describe, expect, it } from 'vitest';
import { breakTangents, diffMessages, meshFromCorners, meshLines, outline, readDesktopLayer, setTangent, straighten, tangentHandles, tangentsBroken } from './desktopWarp';
import { addPenPoint, addShape, closeOpenShape, deletePoint, fitFreehand, hitMask, maskOut, moveAnchor, moveHandle, openShape, readMask, shapePath, toggleSmooth } from './desktopMask';
import { sanitizeRemoteMask, sanitizeRemoteTangents } from '../../../sync/remoteMapEdits';

const raw = { id: 'L', name: 'Wall', warpMode: 'corners', corners: { topLeft: { x: 0.1, y: 0.9 }, topRight: { x: 0.9, y: 0.9 }, bottomLeft: { x: 0.1, y: 0.1 }, bottomRight: { x: 0.9, y: 0.1 } }, meshGrid: null };
const meshed = () => meshFromCorners(readDesktopLayer(raw)!, 3, 3);

describe('desktop curves (Bezier mesh tangents)', () => {
  it('reads tangents y down and sends them y up', () => {
    const l = readDesktopLayer({ ...raw, warpMode: 'mesh', meshGrid: { rows: 2, cols: 2, bezier: true, points: [[{ x: 0, y: 1 }, { x: 1, y: 1 }], [{ x: 0, y: 0 }, { x: 1, y: 0 }]], tangents: [[{ right: { x: 0.2, y: 0.1 } }, null], [null, null]] } })!;
    expect(l.mesh!.bezier).toBe(true);
    expect(l.mesh!.tangents![0][0]).toEqual({ right: { x: 0.2, y: -0.1 } });
    const straight = straighten(l, 0, 0);
    expect(diffMessages(l, straight)).toEqual([{ type: 'mesh_tangents', layerId: 'L', row: 0, col: 0, tangents: null }]);
    expect(diffMessages(straight, l)).toEqual([{ type: 'mesh_tangents', layerId: 'L', row: 0, col: 0, tangents: { right: { x: 0.2, y: 0.1 } } }]);
  });
  it('a dragged handle curves the mesh; a linked pair mirrors, a free pair does not', () => {
    const m = meshed();
    expect(tangentHandles(m.mesh!, 1, 1)).toHaveLength(4);
    expect(tangentHandles(m.mesh!, 0, 0).map((t) => t.side).sort()).toEqual(['down', 'right']);
    const bent = setTangent(m, 1, 1, 'right', { x: 0.7, y: 0.6 });
    expect(bent.mesh!.bezier).toBe(true);
    const left = tangentHandles(bent.mesh!, 1, 1).find((t) => t.side === 'left')!.p;
    expect(left.x).toBeCloseTo(0.3, 6); expect(left.y).toBeCloseTo(0.4, 6);
    const msgs = diffMessages(m, bent);
    expect(msgs[0]).toEqual({ type: 'mesh_bezier', layerId: 'L', bezier: true });
    expect(msgs[1]).toMatchObject({ type: 'mesh_tangents', row: 1, col: 1, tangents: { right: { x: expect.closeTo(0.2, 5), y: expect.closeTo(-0.1, 5) } } });
    const free = breakTangents(bent, 1, 1, true);
    expect(tangentsBroken(free.mesh!, 1, 1)).toBe(true);
    const moved = setTangent(free, 1, 1, 'right', { x: 0.6, y: 0.5 });
    expect(moved.mesh!.tangents![1][1]!.left!.x).toBeCloseTo(-0.2, 6); // the other side stays
    expect(tangentsBroken(breakTangents(moved, 1, 1, false).mesh!, 1, 1)).toBe(false);
    // Curved edges: the lines and outline follow the curve.
    expect(meshLines(bent.mesh!)[1].length).toBeGreaterThan(3);
    expect(outline(bent).length).toBeGreaterThan(8);
  });
});

describe('desktop mask', () => {
  it('reads y down and writes y up, with handles', () => {
    const m = readMask({ enabled: true, inverted: true, feather: 0.3, shapes: [{ closed: true, points: [{ x: 0.1, y: 0.9, cpOut: { x: 0.2, y: 0.9 } }, { x: 0.5, y: 0.5 }, { x: 0.9, y: 0.9 }, { x: NaN, y: 0 }] }] })!;
    expect(m.shapes[0].points).toHaveLength(3);
    expect(m.shapes[0].points[0]).toEqual({ x: 0.1, y: expect.closeTo(0.1, 6), cpOut: { x: 0.2, y: expect.closeTo(0.1, 6) } });
    const o = maskOut(m) as { shapes: { points: { y: number }[] }[]; inverted: boolean };
    expect(o.inverted).toBe(true);
    expect(o.shapes[0].points[0].y).toBeCloseTo(0.9, 6);
    expect(shapePath(m.shapes[0], (p) => p)).toMatch(/^M.* C.* L.* Z$/);
  });
  it('draws point by point and closes', () => {
    let { mask } = addPenPoint(null, { x: 0.1, y: 0.1 });
    expect(openShape(mask)).toBe(0);
    mask = addPenPoint(mask, { x: 0.5, y: 0.1 }).mask;
    expect(closeOpenShape(mask).shapes).toHaveLength(0); // two points are not a shape
    mask = addPenPoint(mask, { x: 0.3, y: 0.5 }).mask;
    mask = closeOpenShape(mask);
    expect(mask.shapes[0].closed).toBe(true);
    expect(openShape(mask)).toBe(-1);
    // pulling a new point's curve mirrors its other handle
    const pulled = moveHandle(mask, 0, 1, 'cpOut', { x: 0.6, y: 0.2 }, true);
    expect(pulled.shapes[0].points[1].cpIn).toEqual({ x: expect.closeTo(0.4, 6), y: expect.closeTo(0, 6) });
    const moved = moveAnchor(pulled, 0, 1, { x: 0.6, y: 0.1 });
    expect(moved.shapes[0].points[1].cpOut!.x).toBeCloseTo(0.7, 6);
    expect(hitMask(moved, { x: 0.61, y: 0.1 }, 0.03, 16 / 9, null)).toEqual({ shape: 0, point: 1, part: 'anchor' });
    expect(hitMask(moved, { x: 0.7, y: 0.2 }, 0.03, 16 / 9, { shape: 0, point: 1 })).toEqual({ shape: 0, point: 1, part: 'cpOut' });
    expect(toggleSmooth(moved, 0, 1).shapes[0].points[1].cpIn).toBeUndefined();
    expect(toggleSmooth(mask, 0, 0).shapes[0].points[0].cpOut).toBeDefined();
    expect(deletePoint(mask, 0, 0).shapes).toHaveLength(0); // a closed shape needs three
  });
  it('turns a freehand loop into a few smooth anchors', () => {
    const loop = Array.from({ length: 120 }, (_, i) => { const a = (i / 119) * Math.PI * 2; return { x: 0.5 + 0.2 * Math.cos(a), y: 0.5 + 0.3 * Math.sin(a) }; });
    const s = fitFreehand(loop, 16 / 9)!;
    expect(s.closed).toBe(true);
    expect(s.points.length).toBeGreaterThanOrEqual(4);
    expect(s.points.length).toBeLessThanOrEqual(16);
    expect(s.points.every((p) => p.cpIn && p.cpOut)).toBe(true);
    expect(fitFreehand(loop.slice(0, 4), 16 / 9)).toBeNull();
    const m = addShape(null, s);
    expect(m.enabled).toBe(true);
    const l = { ...readDesktopLayer(raw)!, mask: null };
    expect(diffMessages(l, { ...l, mask: m })).toEqual([{ type: 'layer_mask', layerId: 'L', mask: maskOut(m) }]);
  });
});

describe('the desktop checks what the iPad sends', () => {
  it('masks', () => {
    expect(sanitizeRemoteMask(null)).toBeNull();
    expect(sanitizeRemoteMask('x')).toBeUndefined();
    expect(sanitizeRemoteMask({ shapes: 'no' })).toBeUndefined();
    const m = sanitizeRemoteMask({ inverted: true, feather: 9, shapes: [{ points: [{ x: 99, y: 0.5, cpIn: { x: 'a', y: 0 } }, { x: 0.2, y: 0.2 }] }, ...Array(40).fill({ points: [{ x: 0, y: 0 }] })] })!;
    expect(m.feather).toBe(1);
    expect(m.shapes).toHaveLength(16);
    expect(m.shapes[0].points[0]).toEqual({ x: 3, y: 0.5 });
  });
  it('tangents', () => {
    expect(sanitizeRemoteTangents(null)).toBeNull();
    expect(sanitizeRemoteTangents(5)).toBeUndefined();
    expect(sanitizeRemoteTangents({ right: { x: 5, y: 0.1 }, bogus: { x: 1, y: 1 } })).toEqual({ right: { x: 2, y: 0.1 } });
  });
});

describe('warp brush: smooth and pin', async () => {
  const { smoothBrush, warpBrush, pinKey } = await import('./desktopWarp');
  it('pinned points stay put under Push', () => {
    const m = meshFromCorners(readDesktopLayer(raw)!, 5, 5);
    const pins = new Set([pinKey(2, 2)]);
    const { layer, moved } = warpBrush(m, { x: 0.5, y: 0.5 }, { x: 0.1, y: 0 }, 0.3, 1, 16 / 9, pins);
    expect(layer.mesh!.points[2][2]).toEqual(m.mesh!.points[2][2]);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.some((h) => h.kind === 'mesh' && h.row === 2 && h.col === 2)).toBe(false);
  });
  it('Smooth eases a dent back towards its neighbours, keeps the corners and pins', () => {
    const m = meshFromCorners(readDesktopLayer(raw)!, 5, 5);
    const dented = { ...m, mesh: { ...m.mesh!, points: m.mesh!.points.map((r, ri) => r.map((p, ci) => (ri === 2 && ci === 2 ? { x: p.x + 0.1, y: p.y } : p))) } };
    const { layer } = smoothBrush(dented, { x: 0.55, y: 0.5 }, 0.2, 1, 16 / 9);
    const was = dented.mesh!.points[2][2].x, flat = m.mesh!.points[2][2].x;
    expect(Math.abs(layer.mesh!.points[2][2].x - flat)).toBeLessThan(Math.abs(was - flat));
    // corners never move, a flat mesh does not move at all
    const all = smoothBrush(m, { x: 0.5, y: 0.5 }, 2, 1, 16 / 9);
    expect(all.moved).toHaveLength(0);
    const big = smoothBrush(dented, { x: 0.5, y: 0.5 }, 2, 1, 16 / 9, new Set([pinKey(2, 2)]));
    expect(big.layer.mesh!.points[2][2]).toEqual(dented.mesh!.points[2][2]);
    expect(big.layer.mesh!.points[0][0]).toEqual(dented.mesh!.points[0][0]);
  });
});
