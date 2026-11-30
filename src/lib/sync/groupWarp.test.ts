import { describe, expect, it } from 'vitest';
import { childCornersInGroup, groupWarpActive, groupWarpPoint } from './groupWarp';
import { createDefaultCorners, createMeshGrid } from '../types';

const childCorners = {
  topLeft: { x: 0.2, y: 0.8 },
  topRight: { x: 0.4, y: 0.8 },
  bottomLeft: { x: 0.2, y: 0.6 },
  bottomRight: { x: 0.4, y: 0.6 },
};

describe('group warp', () => {
  it('leaves children alone while the group is at rest', () => {
    const group = { corners: createDefaultCorners(), warpMode: 'corners' as const, meshGrid: null };
    expect(groupWarpActive(group)).toBe(false);
    expect(childCornersInGroup({ corners: childCorners }, group)).toBe(childCorners);
    const mesh = { corners: createDefaultCorners(), warpMode: 'mesh' as const, meshGrid: createMeshGrid(3, 3) };
    expect(groupWarpActive(mesh)).toBe(false);
  });

  it('moves children with the group corners', () => {
    // The group shifted right by 0.1 and its right edge pulled out by 0.2 more.
    const group = {
      warpMode: 'corners' as const,
      meshGrid: null,
      corners: {
        topLeft: { x: 0.1, y: 1 },
        topRight: { x: 1.3, y: 1 },
        bottomLeft: { x: 0.1, y: 0 },
        bottomRight: { x: 1.3, y: 0 },
      },
    };
    const out = childCornersInGroup({ corners: childCorners }, group)!;
    expect(out.topLeft.x).toBeCloseTo(0.1 + 0.2 * 1.2);
    expect(out.topLeft.y).toBeCloseTo(0.8);
    expect(out.bottomRight.x).toBeCloseTo(0.1 + 0.4 * 1.2);
    // Same object while nothing changes, so the sync's caches hold.
    expect(childCornersInGroup({ corners: childCorners }, group)).toBe(out);
  });

  it('follows the top edge, not the bottom, for points near the top', () => {
    const group = {
      warpMode: 'corners' as const,
      meshGrid: null,
      corners: { ...createDefaultCorners(), topLeft: { x: 0, y: 0.5 }, topRight: { x: 1, y: 0.5 } },
    };
    expect(groupWarpPoint({ x: 0.5, y: 1 }, group).y).toBeCloseTo(0.5);
    expect(groupWarpPoint({ x: 0.5, y: 0 }, group).y).toBeCloseTo(0);
  });

  it('follows a group mesh', () => {
    const meshGrid = createMeshGrid(3, 3);
    meshGrid.points[1][1] = { x: 0.6, y: 0.5 }; // centre point pushed right
    const group = { corners: createDefaultCorners(), warpMode: 'mesh' as const, meshGrid };
    expect(groupWarpActive(group)).toBe(true);
    expect(groupWarpPoint({ x: 0.5, y: 0.5 }, group).x).toBeCloseTo(0.6);
    expect(groupWarpPoint({ x: 0, y: 1 }, group)).toEqual({ x: 0, y: 1 });
  });
});
