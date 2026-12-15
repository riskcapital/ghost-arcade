/**
 * A phone auto-map run with LiDAR -> a point cloud for the splat layer that
 * sits on the room as the projector sees it.
 *
 * The run is the diagnostics bundle every auto map sends (photos, LiDAR
 * depth, which Screen it was shown on): its stripes are decoded again here,
 * the projector is solved on trusted depth (mobile/studio/projectorTrusted.ts),
 * and the depth is baked into the projector's frame with the splat camera
 * that makes the layer's view the projector's (mobile/studio/projectorSplat.ts).
 *
 * No stores and no DOM: autoMapSplatLayer.ts saves the PLY and makes the layer.
 */
import { inflateSync } from 'fflate';
import { decodeCaptures, planPatterns } from '../mobile/studio/structuredLight';
import { unpackDiagnostics, type AutoMapDiagnostics } from '../mobile/studio/autoMapDiagnostics';
import { fitProjector, sampleScan } from '../mobile/studio/meshMap';
import { findPlanes, fitProjectorTrusted } from '../mobile/studio/projectorTrusted';
import { bakeProjectorCloud, projectorPinhole, splatProjectorCamera, writePointCloudPly, type CloudPhoto, type SplatProjectorCamera } from '../mobile/studio/projectorSplat';
import type { Pinhole } from '../mobile/studio/projectorTrusted';
import { robustFrameFromPositions } from '../splat/robustBounds';

export type AutoMapSplat = {
  ply: Uint8Array;
  camera: SplatProjectorCamera;
  /** The Screen the stripes were shown on (the layer must fill it). */
  screen: { id: string; name: string; width: number; height: number };
  report: { points: number; planes: number; trusted: boolean; rmsPx: number; f: number; cx: number; cy: number };
  /** The solved projector (phone camera frame -> projector frame and pixels). */
  pinhole: Pinhole;
  /** x of the cloud was multiplied by this for the layer's stretch. */
  xScale: number;
};

/** True when a received run can make a point cloud: it has LiDAR depth and its photos. */
export function runHasDepth(bundle: unknown): bundle is AutoMapDiagnostics {
  const b = bundle as Partial<AutoMapDiagnostics> | null;
  return !!b && b.schema === 'ghost-automap-diagnostics' && !!b.depth && Array.isArray(b.frames) && b.frames.length > 2
    && Number.isFinite(b.target?.width) && Number.isFinite(b.target?.height) && Number.isFinite(b.cell);
}

/**
 * The cloud, its PLY and the splat camera from one run. `renderAspect` is the
 * width over height the splat layer renders at (the composition's).
 * Throws a plain message when the run cannot be used.
 */
export function buildAutoMapSplat(bundle: AutoMapDiagnostics, options: { renderAspect: number; photo?: CloudPhoto }): AutoMapSplat {
  if (!runHasDepth(bundle)) throw new Error('This scan has no LiDAR depth. Scan again with an iPhone or iPad Pro that has LiDAR.');
  const { captures, depth } = unpackDiagnostics(bundle, bytes => (bundle.encoding === 'deflate-raw' ? inflateSync(bytes) : bytes));
  if (!depth) throw new Error('This scan has no LiDAR depth.');
  const { width, height } = bundle.target;
  const decoded = decodeCaptures(planPatterns(width, height, bundle.cell), captures);
  const grid = sampleScan(decoded, depth, bundle.cell);
  const trusted = fitProjectorTrusted(grid, decoded, depth);
  const model = trusted ?? fitProjector(grid, bundle.cell);
  const k = model && projectorPinhole(model);
  if (!model || !k) throw new Error('The projector could not be solved from this scan: it needs the wall and the floor (or two surfaces at an angle) in the light.');
  const planes = findPlanes(grid);
  const screen = { width, height };
  const cloud = bakeProjectorCloud(depth, k, screen, { planes, density: 2, renderAspect: options.renderAspect, ...(options.photo ? { photo: options.photo } : {}) });
  if (cloud.count < 1000) throw new Error('Too little of the room is both in the LiDAR and in the projector’s light.');
  const frame = robustFrameFromPositions(cloud.positions, cloud.count);
  return {
    ply: writePointCloudPly(cloud),
    camera: splatProjectorCamera(k, screen, frame),
    screen: { id: bundle.target.id, name: bundle.target.name, width, height },
    report: { points: cloud.count, planes: planes.length, trusted: !!trusted, rmsPx: model.rmsPx, f: k.f, cx: k.cx, cy: k.cy },
    pinhole: k,
    xScale: options.renderAspect / (width / height),
  };
}
