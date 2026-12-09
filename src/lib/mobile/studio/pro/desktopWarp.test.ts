import { describe, expect, it } from 'vitest';
import { diffMessages, hitHandle, meshFromCorners, messageFor, outline, readDesktopLayer, warpBrush, withPoint } from './desktopWarp';

const raw = { id: 'L', name: 'Wall', warpMode: 'corners', corners: { topLeft: { x: 0.1, y: 0.9 }, topRight: { x: 0.9, y: 0.9 }, bottomLeft: { x: 0.1, y: 0.1 }, bottomRight: { x: 0.9, y: 0.1 } }, meshGrid: null };

describe('desktop warp', () => {
  it('reads a desktop layer with y down, and writes y up', () => {
    const l = readDesktopLayer(raw)!;
    expect(l.corners.topLeft).toEqual({ x: 0.1, y: expect.closeTo(0.1, 6) });
    expect(messageFor(l, { kind: 'corner', corner: 'topLeft' })).toEqual({ type: 'control_point', layerId: 'L', corner: 'topLeft', position: { x: 0.1, y: 0.9 } });
    expect(readDesktopLayer({ id: 'x' })).toBeNull();
    expect(readDesktopLayer({ ...raw, corners: { ...raw.corners, topLeft: { x: NaN, y: 0 } } })).toBeNull();
  });
  it('hits the nearest point and moves it', () => {
    const l = readDesktopLayer(raw)!;
    const h = hitHandle(l, { x: 0.12, y: 0.12 }, 0.05, 16 / 9)!;
    expect(h).toEqual({ kind: 'corner', corner: 'topLeft' });
    expect(hitHandle(l, { x: 0.5, y: 0.5 }, 0.05, 16 / 9)).toBeNull();
    const moved = withPoint(l, h, { x: 0.2, y: 0.2 });
    expect(diffMessages(l, moved)).toEqual([{ type: 'control_point', layerId: 'L', corner: 'topLeft', position: { x: 0.2, y: 0.8 } }]);
  });
  it('lays a mesh on the corners and pushes it like clay', () => {
    const m = meshFromCorners(readDesktopLayer(raw)!, 5, 5);
    expect(m.mesh!.points[0][0]).toEqual(m.corners.topLeft);
    expect(m.mesh!.points[4][4].x).toBeCloseTo(0.9, 6);
    expect(m.mesh!.points[2][2]).toEqual({ x: expect.closeTo(0.5, 6), y: expect.closeTo(0.5, 6) });
    expect(outline(m)).toHaveLength(16);
    const { layer, moved } = warpBrush(m, { x: 0.5, y: 0.5 }, { x: 0.1, y: 0 }, 0.1, 1, 16 / 9);
    expect(moved).toEqual([{ kind: 'mesh', row: 2, col: 2 }]);
    expect(layer.mesh!.points[2][2].x).toBeCloseTo(0.6, 6);
    const msgs = diffMessages(m, layer);
    expect(msgs).toEqual([{ type: 'mesh_point', layerId: 'L', row: 2, col: 2, position: { x: 0.6, y: 0.5 } }]);
  });
});
