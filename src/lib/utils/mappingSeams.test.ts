import { describe, expect, it } from 'vitest';
import { createLayer, type Layer, type WarpCorners } from '../types';
import { followCornerMove, layersAtPoint, moveSharedCorners, sharedCornerRefs } from './mappingSeams';

function quad(id: string, x0: number, y0: number, x1: number, y1: number, extra: Partial<Layer> = {}): Layer {
  const layer = createLayer(id, id, 'media');
  layer.corners = {
    topLeft: { x: x0, y: y1 },
    topRight: { x: x1, y: y1 },
    bottomRight: { x: x1, y: y0 },
    bottomLeft: { x: x0, y: y0 },
  };
  return { ...layer, ...extra };
}

const W = 1920;
const H = 1080;

describe('shared corners', () => {
  // Two walls meeting at x = 0.5: left's right side is right's left side.
  const left = quad('left', 0.1, 0.2, 0.5, 0.8);
  const right = quad('right', 0.5, 0.2, 0.9, 0.8);
  const apart = quad('apart', 0.52, 0.2, 0.9, 0.8);

  it('finds the other surface corner on the same spot', () => {
    expect(sharedCornerRefs([left, right], 'left', 'topRight', W, H)).toEqual([{ layerId: 'right', corner: 'topLeft' }]);
    expect(sharedCornerRefs([left, right], 'left', 'topLeft', W, H)).toEqual([]);
  });

  it('measures in output pixels: 1 px apart is shared, 38 px is not', () => {
    const near = quad('near', 0.5 + 1 / W, 0.2, 0.9, 0.8);
    expect(sharedCornerRefs([left, near], 'left', 'topRight', W, H)).toHaveLength(1);
    expect(sharedCornerRefs([left, apart], 'left', 'topRight', W, H)).toEqual([]);
  });

  it('leaves out hidden, locked, mesh and excluded layers', () => {
    for (const other of [
      { ...right, visible: false },
      { ...right, locked: true },
      { ...right, warpMode: 'mesh' as const },
    ]) {
      expect(sharedCornerRefs([left, other], 'left', 'topRight', W, H)).toEqual([]);
    }
    expect(sharedCornerRefs([left, right], 'left', 'topRight', W, H, new Set(['right']))).toEqual([]);
  });

  it('moves every shared corner onto the new point', () => {
    const moved = moveSharedCorners([left, right], [{ layerId: 'right', corner: 'topLeft' }], { x: 0.55, y: 0.85 });
    expect(moved.get('right')!.topLeft).toEqual({ x: 0.55, y: 0.85 });
    expect(moved.get('right')!.bottomLeft).toEqual(right.corners.bottomLeft);
  });
});

describe('followCornerMove (arrow keys)', () => {
  const left = quad('left', 0.1, 0.2, 0.5, 0.8);
  const right = quad('right', 0.5, 0.2, 0.9, 0.8);
  const step = (c: WarpCorners, key: keyof WarpCorners, dx: number): WarpCorners => ({ ...c, [key]: { x: c[key].x + dx, y: c[key].y } });

  it('takes the shared corner along when linked, and not when unlinked', () => {
    const after = step(left.corners, 'topRight', 0.01);
    const linked = followCornerMove([left, right], 'left', 'topRight', left.corners, after, [], true, W, H);
    expect(linked.get('right')!.topLeft.x).toBeCloseTo(0.51);
    const unlinked = followCornerMove([left, right], 'left', 'topRight', left.corners, after, [], false, W, H);
    expect(unlinked.has('right')).toBe(false);
  });

  it('moves the rest of the corner group by the same amount, with their shared corners', () => {
    const after = step(left.corners, 'topRight', 0.01);
    const out = followCornerMove([left, right], 'left', 'topRight', left.corners, after, ['topRight', 'bottomRight'], true, W, H);
    expect(out.get('left')!.bottomRight.x).toBeCloseTo(0.51);
    expect(out.get('left')!.topLeft).toEqual(left.corners.topLeft);
    expect(out.get('right')!.topLeft.x).toBeCloseTo(0.51);
    expect(out.get('right')!.bottomLeft.x).toBeCloseTo(0.51);
  });
});

describe('layersAtPoint', () => {
  it('lists the visible surfaces under the point, topmost first, groups left out', () => {
    const top = quad('top', 0, 0, 0.6, 0.6);
    const under = quad('under', 0.2, 0.2, 1, 1, { locked: true });
    const hidden = quad('hidden', 0, 0, 1, 1, { visible: false });
    const group = quad('group', 0, 0, 1, 1, { type: 'group' });
    const ids = layersAtPoint([top, under, hidden, group], { x: 0.4, y: 0.4 }).map((l) => l.id);
    expect(ids).toEqual(['top', 'under']);
    expect(layersAtPoint([top, under], { x: 0.9, y: 0.9 }).map((l) => l.id)).toEqual(['under']);
  });
});
