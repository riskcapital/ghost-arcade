/**
 * The projector solve against the truth: a synthetic room (two boxes on a
 * floor against a wall) rendered with the phone's real decode, LiDAR with
 * millimetres to centimetres of noise. The error is where the fitted
 * projector puts points of the room against where the true projector does.
 */
import { describe, expect, it } from 'vitest';
import { decodeCaptures } from './structuredLight';
import { fitProjector, projectPoint, sampleScan } from './meshMap';
import { decomposeProjector, fitProjectorTrusted } from './projectorTrusted';
import { cameraToWorld, project, renderDepth, renderScan, twoBoxRoom, type Room } from './syntheticRoom';

function truthError(room: Room, P: ArrayLike<number>) {
  // Noise-free depth: every point of the room the camera sees, in its frame.
  const clean = renderDepth(room, { noise: 0, holes: 0, seed: 3 });
  const { lens, pose } = room.projector;
  const errors: number[] = [];
  for (let j = 0; j < clean.height; j += 2) for (let i = 0; i < clean.width; i += 2) {
    const z = clean.meters[j * clean.width + i];
    if (!(z > 0)) continue;
    const k = clean.intrinsics;
    const p: [number, number, number] = [((i + 0.5) / clean.width - k.cx) / k.fx * z, ((j + 0.5) / clean.height - k.cy) / k.fy * z, z];
    const t = project(lens, pose, cameraToWorld(room, p));
    if (!(t.z > 0) || t.u < 0 || t.v < 0 || t.u > lens.width || t.v > lens.height) continue;
    const q = projectPoint(P, p[0], p[1], p[2]);
    errors.push(Math.hypot(q.u - t.u, q.v - t.v));
  }
  errors.sort((a, b) => a - b);
  return { rms: Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length), p95: errors[Math.floor(errors.length * 0.95)], n: errors.length };
}

describe('projector on trusted depth (synthetic truth)', () => {
  const room = twoBoxRoom();
  const { plan, captures } = renderScan(room);
  const decoded = decodeCaptures(plan, captures);

  for (const noise of [0.006, 0.02]) {
    it(`lands within a pixel of the true projector with ${noise * 1000} mm LiDAR noise, and beats the per-cell fit`, () => {
      const depth = renderDepth(room, { noise, holes: 0.03, seed: 5 });
      const grid = sampleScan(decoded, depth, plan.cell);
      const old = fitProjector(grid, plan.cell)!;
      const trusted = fitProjectorTrusted(grid, decoded, depth)!;
      expect(trusted).not.toBeNull();
      const before = truthError(room, old.P), after = truthError(room, trusted.P);
      console.log(`[projectorTrusted] noise ${noise * 1000} mm: per-cell fit rms ${before.rms.toFixed(2)} px p95 ${before.p95.toFixed(2)} | trusted rms ${after.rms.toFixed(2)} px p95 ${after.p95.toFixed(2)} (${trusted.planes} planes, ${trusted.inliers}/${trusted.observations} edges, edge rms ${trusted.edgeRmsPx.toFixed(2)})`);
      expect(after.rms).toBeLessThan(1);
      expect(after.rms).toBeLessThan(before.rms);
      // A real lens: the solved focal length and principal point are the true ones.
      const k = decomposeProjector(trusted.P)!;
      const lens = room.projector.lens;
      expect(Math.abs(k.fx - lens.fx) / lens.fx).toBeLessThan(0.01);
      expect(Math.abs(k.cy - lens.cy)).toBeLessThan(0.01 * lens.height);
    }, 120_000);
  }

  it('declines when only one plane is lit (a bare wall cannot pin a projector)', () => {
    const wallOnly = twoBoxRoom({ boxes: [], projector: { ...room.projector, pose: { position: [0, 0.9, 0.2], target: [0, 0.9, -1.4] } } });
    const scan = renderScan(wallOnly);
    const d = decodeCaptures(scan.plan, scan.captures);
    const depth = renderDepth(wallOnly);
    expect(fitProjectorTrusted(sampleScan(d, depth, scan.plan.cell), d, depth)).toBeNull();
  }, 120_000);
});
