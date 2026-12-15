/**
 * The baked cloud through the splat layer's real camera (renderer/
 * splatNative.ts splatViewProjection) lands where the true projector puts
 * the same points of the synthetic room.
 */
import { describe, expect, it } from 'vitest';
import { decodeCaptures } from './structuredLight';
import { sampleScan } from './meshMap';
import { findPlanes, fitProjectorTrusted } from './projectorTrusted';
import { bakeProjectorCloud, projectorPinhole, projectorPixel, splatProjectorCamera, writePointCloudPly } from './projectorSplat';
import { cameraToWorld, project, renderDepth, renderScan, twoBoxRoom } from './syntheticRoom';
import { splatViewProjection } from '../../renderer/splatNative';
import type { SplatContent } from '../../types';

/** The framing box the layer uses, simplified to the plain bounding box (the desktop passes its robust one). */
function boxFrame(positions: Float32Array) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], positions[i + a]); hi[a] = Math.max(hi[a], positions[i + a]); }
  return { center: { x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2 }, size: Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
}

describe('LiDAR cloud in the projector frame for the splat layer', () => {
  const room = twoBoxRoom();
  const { lens, pose } = room.projector;
  const screen = { width: lens.width, height: lens.height };
  const { plan, captures } = renderScan(room);
  const decoded = decodeCaptures(plan, captures);
  const depth = renderDepth(room, { noise: 0.008, holes: 0.02, seed: 4 });
  const grid = sampleScan(decoded, depth, plan.cell);
  const model = fitProjectorTrusted(grid, decoded, depth)!;
  const k = projectorPinhole(model)!;
  const planes = findPlanes(grid);
  const cloud = bakeProjectorCloud(depth, k, screen, { planes, density: 2, photo: { width: captures[0].width, height: captures[0].height, channels: 1, data: captures[0].luma as Uint8Array } });
  const frame = boxFrame(cloud.positions);
  const camera = splatProjectorCamera(k, screen, frame);

  it('sets a camera the splat panel can show', () => {
    expect(cloud.count).toBeGreaterThan(50_000);
    expect(camera.cameraFov).toBeGreaterThan(10);
    expect(camera.cameraFov).toBeLessThan(120);
    expect(Math.abs(camera.cameraPanX)).toBeLessThanOrEqual(100);
    expect(Math.abs(camera.cameraPanY)).toBeLessThanOrEqual(100);
    expect(camera.cameraDistance).toBeGreaterThanOrEqual(1.5);
    // The synthetic projector's picture rises above its lens axis (cy = 0.85 H): a downward pan.
    expect(camera.cameraPanY).toBeLessThan(0);
  });

  it('draws every point on the projector pixel that lands on it, through the layer’s own camera math', () => {
    const vp = splatViewProjection({ ...camera } as unknown as SplatContent, screen.width / screen.height, 0);
    const norm = 4 / frame.size;
    let exact = 0, truth: number[] = [];
    for (let i = 0; i < cloud.count; i += 7) {
      const g: [number, number, number] = [cloud.positions[i * 3], cloud.positions[i * 3 + 1], cloud.positions[i * 3 + 2]];
      // The layer: centred, scaled, moved; then its view-projection (column-major) and the viewport (y down).
      const w = [(g[0] - frame.center.x) * norm + camera.positionX, (g[1] - frame.center.y) * norm + camera.positionY, (g[2] - frame.center.z) * norm + camera.positionZ, 1];
      const clip = [0, 1, 2, 3].map(r => vp[r] * w[0] + vp[4 + r] * w[1] + vp[8 + r] * w[2] + vp[12 + r] * w[3]);
      const u = ((clip[0] / clip[3] + 1) / 2) * screen.width, v = ((1 - clip[1] / clip[3]) / 2) * screen.height;
      const want = projectorPixel(k, g);
      exact = Math.max(exact, Math.hypot(u - want.u, v - want.v));
      // Against the true projector: the camera point back from the projector frame, into the room.
      const q = [g[0], -g[1], -g[2]].map((x, a) => x - k.t[a]);
      const c: [number, number, number] = [0, 1, 2].map(a => k.R[a] * q[0] + k.R[3 + a] * q[1] + k.R[6 + a] * q[2]) as [number, number, number];
      const t = project(lens, pose, cameraToWorld(room, c));
      if (t.u >= 0 && t.v >= 0 && t.u <= lens.width && t.v <= lens.height) truth.push(Math.hypot(u - t.u, v - t.v));
    }
    truth = truth.sort((a, b) => a - b);
    const rms = Math.sqrt(truth.reduce((s, e) => s + e * e, 0) / truth.length);
    console.log(`[projectorSplat] ${cloud.count} points; layer camera vs pinhole max ${exact.toExponential(1)} px; vs true projector rms ${rms.toFixed(2)} px, p95 ${truth[Math.floor(truth.length * 0.95)].toFixed(2)} px`);
    expect(exact).toBeLessThan(0.05);
    expect(rms).toBeLessThan(1);
  });

  it('still lines up when the layer renders at another aspect and is stretched onto the Screen', () => {
    // A composition twice as wide as the Screen (two projectors side by side).
    const renderAspect = (2 * screen.width) / screen.height;
    const wide = bakeProjectorCloud(depth, k, screen, { planes, density: 1, renderAspect });
    const f = boxFrame(wide.positions);
    const cam = splatProjectorCamera(k, screen, f);
    const vp = splatViewProjection({ ...cam } as unknown as SplatContent, renderAspect, 0);
    const norm = 4 / f.size;
    let worst = 0;
    for (let i = 0; i < wide.count; i += 11) {
      const g: [number, number, number] = [wide.positions[i * 3], wide.positions[i * 3 + 1], wide.positions[i * 3 + 2]];
      const w = [(g[0] - f.center.x) * norm + cam.positionX, (g[1] - f.center.y) * norm + cam.positionY, (g[2] - f.center.z) * norm + cam.positionZ, 1];
      const clip = [0, 1, 2, 3].map(r => vp[r] * w[0] + vp[4 + r] * w[1] + vp[8 + r] * w[2] + vp[12 + r] * w[3]);
      // Stretched onto the Screen: the layer's picture spans the Screen whatever its own aspect.
      const u = ((clip[0] / clip[3] + 1) / 2) * screen.width, v = ((1 - clip[1] / clip[3]) / 2) * screen.height;
      const want = projectorPixel(k, g, renderAspect / (screen.width / screen.height));
      worst = Math.max(worst, Math.hypot(u - want.u, v - want.v));
    }
    expect(worst).toBeLessThan(0.05);
  });

  it('writes a PLY the splat layer reads', () => {
    const ply = writePointCloudPly(cloud);
    const text = new TextDecoder().decode(ply.subarray(0, 400));
    expect(text).toContain(`element vertex ${cloud.count}`);
    expect(text).toMatch(/comment voxel_size_m 0\.0\d+/);
    const body = text.indexOf('end_header\n') + 'end_header\n'.length;
    expect(ply.length).toBe(body + cloud.count * 15);
    expect(new DataView(ply.buffer, body).getFloat32(8, true)).toBeCloseTo(cloud.positions[2], 5);
  });
});
