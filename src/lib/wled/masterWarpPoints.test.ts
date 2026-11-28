import { describe, expect, it } from 'vitest';
import { activeMasterWarp, masterWarpKey, masterWarpPoint, warpSamplePoints } from './masterWarpPoints';
import { buildCoreWLEDPlan } from './corePlan';
import type { WLEDController } from '../types';

const keystone = {
  enabled: true,
  mode: 'corners' as const,
  corners: {
    topLeft: { x: 0.3, y: 0.2 },
    topRight: { x: 0.7, y: 0.2 },
    bottomLeft: { x: 0.25, y: 0.8 },
    bottomRight: { x: 0.75, y: 0.8 },
  },
};

describe('LED points under the Master Warp', () => {
  it('leaves points alone when the warp is off, identity or unset', () => {
    const points = [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }];
    expect(warpSamplePoints(points, null)).toBe(points);
    expect(warpSamplePoints(points, { ...keystone, enabled: false })).toBe(points);
    expect(activeMasterWarp({ enabled: true, mode: 'corners' })).toBeNull();
    // A project can hold corners with missing coordinates: those are identity.
    expect(activeMasterWarp({ enabled: true, mode: 'corners', corners: { topLeft: { x: 0, y: 0 }, topRight: {} as any } })).toBeNull();
    expect(masterWarpKey({ ...keystone, enabled: false })).toBe('');
  });

  it('puts the picture corners and centre where the corners pin them', () => {
    expect(masterWarpPoint({ x: 0, y: 0 }, keystone)).toEqual({ x: 0.3, y: 0.2 });
    expect(masterWarpPoint({ x: 1, y: 1 }, keystone)).toEqual({ x: 0.75, y: 0.8 });
    const centre = masterWarpPoint({ x: 0.5, y: 0.5 }, keystone);
    expect(centre.x).toBeCloseTo(0.5);
    expect(centre.y).toBeCloseTo(0.5);
  });

  it('keeps a strip across the middle inside the warped picture', () => {
    const strip = Array.from({ length: 60 }, (_, i) => ({ x: i / 59, y: 0.5 }));
    const warped = warpSamplePoints(strip, keystone);
    expect(warped[0].x).toBeCloseTo(0.275);
    expect(warped[59].x).toBeCloseTo(0.725);
    for (const p of warped) expect(p.y).toBeCloseTo(0.5);
  });

  it('follows the mesh inside the corners in mesh mode only', () => {
    const meshGrid = {
      rows: 2,
      cols: 2,
      points: [
        [{ x: 0.2, y: 0 }, { x: 1, y: 0 }],
        [{ x: 0, y: 1 }, { x: 1, y: 1 }],
      ],
    };
    const meshWarp = { enabled: true, mode: 'mesh' as const, meshGrid };
    expect(masterWarpPoint({ x: 0, y: 0 }, meshWarp)).toEqual({ x: 0.2, y: 0 });
    // The core reads the mesh only in mesh mode.
    expect(activeMasterWarp({ enabled: true, mode: 'corners', meshGrid })).toBeNull();
    // Mesh points are inside the corner-pinned square.
    const both = { ...meshWarp, corners: keystone.corners };
    expect(masterWarpPoint({ x: 0, y: 0 }, both).x).toBeCloseTo(0.3 + 0.2 * 0.4);
  });

  it('sends the warped points in the render core plan', () => {
    const controller = {
      id: 'c', name: 'Strip', ipAddr: '10.0.0.2', port: 21324, ledCount: 2, enabled: true,
      mapping: { mode: 'strip', axis: 'horizontal' },
    } as unknown as WLEDController;
    const plain = buildCoreWLEDPlan([controller]);
    expect(plain.controllers[0].points).toEqual([0, 0.5, 1, 0.5]);
    const warped = buildCoreWLEDPlan([controller], 16 / 9, false, undefined, keystone);
    const [x0, y0, x1, y1] = warped.controllers[0].points;
    expect(x0).toBeCloseTo(0.275);
    expect(y0).toBeCloseTo(0.5);
    expect(x1).toBeCloseTo(0.725);
    expect(y1).toBeCloseTo(0.5);
  });
});
