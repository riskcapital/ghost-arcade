/**
 * Matching Map Sim's projectors to the rig the project actually drives.
 *
 * Map Sim used to open with one 16:9 projector showing the whole master
 * picture, whatever the Screens were. On two 1920x1080 Screens (a 3840x1080
 * canvas) that one projector squeezed both screens into one beam, and Auto-map
 * laid faces out for a rig that does not exist. Here: the shape each
 * projector's picture really has, a placement that frames the model, and a
 * check for when the projectors no longer match the Screens.
 */
import type { ProjectionSimObject, ProjectionSimProjector, ProjectionSimVec3 } from './types';

export type Crop = readonly [number, number, number, number];
export type Size = { width: number; height: number };
export type Bounds = { min: ProjectionSimVec3; max: ProjectionSimVec3 };

/** Width / height in pixels of a crop of the composition. */
export function cropAspect(crop: Crop, composition: Size): number {
  const w = Math.max(1e-6, crop[2]) * Math.max(1, composition.width);
  const h = Math.max(1e-6, crop[3]) * Math.max(1, composition.height);
  return w / h;
}

/** Rough world bounds of what the projectors light (primitives by their scale; models by a unit box at their scale). */
export function sceneBounds(objects: readonly ProjectionSimObject[]): Bounds {
  const lit = objects.filter((o) => o.visible && o.receiveProjection && o.finish !== 'glass');
  if (!lit.length) return { min: [-4, 0, -1], max: [4, 4.5, 1] };
  const min: ProjectionSimVec3 = [Infinity, Infinity, Infinity];
  const max: ProjectionSimVec3 = [-Infinity, -Infinity, -Infinity];
  for (const o of lit) {
    for (let k = 0; k < 3; k++) {
      const half = Math.abs(o.scale[k] || 1) / 2;
      min[k] = Math.min(min[k], o.position[k] - half);
      max[k] = Math.max(max[k], o.position[k] + half);
    }
  }
  return { min, max };
}

/**
 * Where a projector should sit to throw `crop` of the picture onto its share of
 * the model: aimed at that share's centre, far enough back that the share fits
 * the lens (vertical field of view `fovDeg`, picture shape `aspect`), with a
 * little spill so edges are not lost.
 */
export function framedPose(crop: Crop, bounds: Bounds, fovDeg: number, aspect: number): { position: ProjectionSimVec3; target: ProjectionSimVec3 } {
  const [x0, y0, z0] = bounds.min, [x1, y1, z1] = bounds.max;
  const w = Math.max(0.5, x1 - x0), h = Math.max(0.5, y1 - y0);
  // Picture y runs down, world y up.
  const tx = x0 + (crop[0] + crop[2] / 2) * w;
  const ty = y1 - (crop[1] + crop[3] / 2) * h;
  const shareW = crop[2] * w * 1.08, shareH = crop[3] * h * 1.08;
  const half = Math.tan(((Math.min(170, Math.max(1, fovDeg)) * Math.PI) / 180) / 2);
  const dist = Math.max(shareH / 2 / half, shareW / 2 / (half * Math.max(0.1, aspect)), 2);
  const front = z1;
  return { position: [tx, ty, front + dist], target: [tx, ty, (z0 + z1) / 2] };
}

/** Why the projectors no longer match the Screens, or null when they do. */
export function rigMismatch(
  projectors: readonly ProjectionSimProjector[],
  slices: ReadonlyArray<{ id: string; enabled?: boolean; cropX: number; cropY: number; cropW: number; cropH: number }>,
  composition: Size,
): string | null {
  const on = projectors.filter((p) => p.enabled);
  const screens = slices.filter((s) => s.enabled !== false);
  if (!on.length) return null;
  if (screens.length > 1) {
    const bound = new Set(on.filter((p) => p.source === 'slice' && p.sliceId).map((p) => p.sliceId));
    const missing = screens.filter((s) => !bound.has(s.id)).length;
    if (missing) return `${missing} of your ${screens.length} Screens ${missing === 1 ? 'has' : 'have'} no projector here.`;
  }
  for (const p of on) {
    if (p.calibration?.imageSize) continue;
    const slice = p.source === 'slice' ? screens.find((s) => s.id === p.sliceId) : null;
    const crop: Crop = slice ? [slice.cropX, slice.cropY, slice.cropW, slice.cropH] : (p.crop ?? [0, 0, 1, 1]);
    const want = cropAspect(crop, composition);
    if (Math.abs(p.aspect / want - 1) > 0.02) return `${p.name} is ${p.aspect.toFixed(2)}:1 but its picture is ${want.toFixed(2)}:1.`;
  }
  return null;
}
