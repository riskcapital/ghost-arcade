import { describe, expect, it } from 'vitest';
import type { DepthCapture } from '../scene3d/roomPhone';
import { reliefFromCapture } from './lidarRelief';

const ASPECT = 16 / 9;
const T = Math.tan((30 * Math.PI) / 180 / 2);

/** A projector at the origin looking down -Z at a wall it meets at an angle, with a box 1 m proud of it in the middle. */
function scan(step = 0.02): DepthCapture {
  const samples = [];
  for (let v = step / 2; v < 1; v += step) for (let u = step / 2; u < 1; u += step) {
    const wall = 4 + 0.6 * (u - 0.5);
    const box = Math.abs(u - 0.5) < 0.1 && Math.abs(v - 0.5) < 0.15;
    const z = box ? wall - 1 : wall;
    samples.push({ p: [(2 * u - 1) * T * ASPECT * z, (1 - 2 * v) * T * z, -z] as [number, number, number], uv: { x: u, y: v } });
  }
  return { down: [0, -1, 0], surfaces: [{ id: 'room', name: 'Room', outline: [], samples }] };
}

describe('Light Bounce relief from a room scan', () => {
  it('makes a height image of the output: the box stands out, the angled wall reads flat', () => {
    const relief = reliefFromCapture(scan(), ASPECT, 160)!;
    expect(relief.width).toBe(160);
    expect(relief.height).toBe(90);
    const at = (u: number, v: number) => relief.data[(Math.floor(v * relief.height) * relief.width + Math.floor(u * relief.width)) * 4];
    expect(at(0.5, 0.5)).toBeGreaterThan(200);
    for (const [u, v] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9], [0.2, 0.5], [0.8, 0.5]]) expect(at(u, v), `${u},${v}`).toBeLessThan(40);
    // Opaque everywhere, holes between the scan's points filled.
    for (let k = 3; k < relief.data.length; k += 4) expect(relief.data[k]).toBe(255);
  });

  it('needs enough points', () => {
    expect(reliefFromCapture({ down: [0, -1, 0], surfaces: [] }, ASPECT)).toBeNull();
    expect(reliefFromCapture(scan(0.2), ASPECT)).toBeNull();
  });
});
