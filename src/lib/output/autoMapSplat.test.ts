/// <reference types="node" />
/**
 * A phone run -> the desktop's point cloud, end to end with the desktop's own
 * pieces: the run is a diagnostics bundle of the synthetic box room (as the
 * phone sends it), the PLY goes through the splat layer's loader and packer
 * (plyLoader, packSplatNativePoints) and its camera (splatViewProjection), and
 * every point must land where the true projector puts that point of the room.
 */
import { describe, expect, it } from 'vitest';
import { decodeCaptures } from '../mobile/studio/structuredLight';
import { autoMapSurfaces } from '../mobile/studio/autoMapSurfaces';
import { buildDiagnostics, type AutoMapDiagnostics } from '../mobile/studio/autoMapDiagnostics';
import { cameraToWorld, project, renderDepth, renderScan, twoBoxRoom } from '../mobile/studio/syntheticRoom';
import { parsePLYBuffer, pointCloudBuffersFromPLYData } from '../splat/plyLoader';
import { packSplatNativePoints, splatViewProjection } from '../renderer/splatNative';
import type { SplatContent } from '../types';
import { buildAutoMapSplat, runHasDepth } from './autoMapSplat';

async function syntheticRun() {
  const room = twoBoxRoom();
  const { plan, captures } = renderScan(room);
  const decoded = decodeCaptures(plan, captures);
  const depth = renderDepth(room, { noise: 0.008, holes: 0.02, seed: 4 });
  const { width, height } = room.projector.lens;
  const projector = { id: 'screen-1', name: 'Screen 1', width, height, corners: [], rmsPx: 0, coverage: decoded.coverage, plan, decoded, white: captures[0], captures, timings: { captureMs: 0, decodeMs: 0 } };
  const found = autoMapSurfaces([{ id: 'screen-1', width, height, plan, decoded, white: captures[0] }], depth);
  const bundle = JSON.parse(JSON.stringify(await buildDiagnostics({ projector, depth, found, turn: 0, gravity: [0, 1, 0], device: 'test' }))) as AutoMapDiagnostics;
  return { room, bundle };
}

describe('point cloud from the projector (desktop)', () => {
  it('lands every point where the true projector puts it, through the splat layer’s loader, packer and camera', async () => {
    const { room, bundle } = await syntheticRun();
    expect(runHasDepth(bundle)).toBe(true);
    const { lens, pose } = room.projector;
    // A composition twice the Screen's width: the layer's picture is stretched onto the Screen.
    const renderAspect = (2 * lens.width) / lens.height;
    const built = buildAutoMapSplat(bundle, { renderAspect });
    expect(built.report.trusted).toBe(true);
    // As the splat layer reads it.
    const ply = parsePLYBuffer(built.ply.buffer.slice(built.ply.byteOffset, built.ply.byteOffset + built.ply.byteLength) as ArrayBuffer);
    expect(ply.voxelSizeM).toBeGreaterThan(0);
    const packed = packSplatNativePoints(pointCloudBuffersFromPLYData(ply, { maxPoints: 1_500_000 }));
    expect(packed.pointCount).toBe(built.report.points);
    const content = { ...built.camera } as unknown as SplatContent;
    const vp = splatViewProjection(content, renderAspect, 0);
    const { R, t } = built.pinhole;
    const errors: number[] = [];
    for (let i = 0; i < packed.pointCount; i += 5) {
      const b = i * 8;
      // The packed point is already centred and scaled; the layer adds its position.
      const w = [packed.buffer[b] + content.positionX, packed.buffer[b + 1] + content.positionY, packed.buffer[b + 2] + content.positionZ, 1];
      const clip = [0, 1, 2, 3].map(r => vp[r] * w[0] + vp[4 + r] * w[1] + vp[8 + r] * w[2] + vp[12 + r] * w[3]);
      const u = ((clip[0] / clip[3] + 1) / 2) * lens.width, v = ((1 - clip[1] / clip[3]) / 2) * lens.height;
      // The same point in metres in the projector's frame (undo the packing and the stretch's x scale),
      // back into the phone camera's frame, into the room, and through the true projector.
      const gx = (packed.buffer[b] / packed.norm + packed.frame.center.x) / built.xScale;
      const gy = packed.buffer[b + 1] / packed.norm + packed.frame.center.y;
      const gz = packed.buffer[b + 2] / packed.norm + packed.frame.center.z;
      const q = [gx - t[0], -gy - t[1], -gz - t[2]];
      const c: [number, number, number] = [0, 1, 2].map(a => R[a] * q[0] + R[3 + a] * q[1] + R[6 + a] * q[2]) as [number, number, number];
      const truth = project(lens, pose, cameraToWorld(room, c));
      if (truth.u < 0 || truth.v < 0 || truth.u > lens.width || truth.v > lens.height) continue;
      errors.push(Math.hypot(u - truth.u, v - truth.v));
    }
    errors.sort((a, b) => a - b);
    const rms = Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length);
    console.log(`[autoMapSplat] ${built.report.points} points, ${built.report.planes} planes; through the layer vs the true projector: rms ${rms.toFixed(2)} px, p95 ${errors[Math.floor(errors.length * 0.95)].toFixed(2)} px`);
    expect(errors.length).toBeGreaterThan(5000);
    expect(rms).toBeLessThan(1);
  }, 120_000);
});

// A real run the desktop saved: AUTOMAP_BUNDLE=<…/bundle.json> npx vitest run autoMapSplat
const real = process.env.AUTOMAP_BUNDLE;
describe.skipIf(!real)('point cloud from a saved real run', () => {
  it('builds', async () => {
    const { readFileSync } = await import('node:fs');
    const bundle = JSON.parse(readFileSync(real!, 'utf8')) as AutoMapDiagnostics;
    const built = buildAutoMapSplat(bundle, { renderAspect: (2 * bundle.target.width) / bundle.target.height });
    console.log('[autoMapSplat real]', JSON.stringify(built.report), JSON.stringify(built.camera));
    expect(built.report.trusted).toBe(true);
    expect(built.report.points).toBeGreaterThan(50_000);
  }, 600_000);
});
