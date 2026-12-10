// A room scan from a paired iPad or iPhone, kept for Light Bounce relief.
//
// The phone's "Scan room for Depth mode" sends the real room as measured
// points, each with where it lands on the output. Nothing is changed when one
// arrives: the scan waits here until someone picks "iPad / iPhone LiDAR scan
// (Auto Map)" under Light Bounce's "Relief from", which turns it into a
// height image (utils/lidarRelief.ts) on a hidden image layer, saved with
// the project like any picture.
import { get, writable } from 'svelte/store';
import type { DepthCapture } from '../scene3d/roomPhone';
import type { Layer } from '../types';
import { reliefFromCapture } from '../utils/lidarRelief';
import { createAssetRefFromGeneratedBlob } from '../storage/assetRegistry';
import { project } from './layers';

/** The latest room scan this session, and when it came. */
export const roomScanForRelief = writable<{ capture: DepthCapture; at: number } | null>(null);

/** The relief layer this makes carries this, so a newer scan replaces its picture. */
export const LIDAR_RELIEF_TAG = 'lidar-relief';
export const isLidarReliefLayer = (layer: Pick<Layer, 'autoMap'> | null | undefined) => layer?.autoMap === LIDAR_RELIEF_TAG;

export function keepRoomScanForRelief(capture: DepthCapture, now = Date.now()) {
  roomScanForRelief.set({ capture, at: now });
}

/**
 * The relief layer from the latest room scan: made, or its picture replaced.
 * Returns its id; throws with a message for the panel when there is no
 * usable scan.
 */
export async function makeLidarReliefLayer(outputAspect: number): Promise<string> {
  const scan = get(roomScanForRelief);
  if (!scan) throw new Error('No room scan yet. On the iPad or iPhone: Auto Map, then Scan room for Depth mode, then Send to desktop.');
  const relief = reliefFromCapture(scan.capture, outputAspect);
  if (!relief) throw new Error('The room scan has too few points. Scan again with the projector lighting the room.');
  const canvas = document.createElement('canvas');
  canvas.width = relief.width;
  canvas.height = relief.height;
  canvas.getContext('2d')!.putImageData(new ImageData(relief.data as Uint8ClampedArray<ArrayBuffer>, relief.width, relief.height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The relief image could not be made.');
  const name = `LiDAR relief ${new Date(scan.at).toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`;
  const { runtimeUrl } = await createAssetRefFromGeneratedBlob(blob, name, 'image/png', undefined, { preferFile: true });

  const p = get(project);
  const selected = p.selectedLayerId;
  let id = p.layers.find(isLidarReliefLayer)?.id ?? null;
  if (!id) {
    id = project.addLayer('LiDAR relief (room scan)', 'media') ?? null;
    if (!id) throw new Error('The relief layer could not be added.');
    project.updateLayer(id, { opacity: 0, autoMap: LIDAR_RELIEF_TAG });
  }
  project.setLayerSource(id, { id: `lidar-relief-${id}-${scan.at}`, type: 'image', src: runtimeUrl, name });
  // Adding a layer picks it; the desktop's own pick stays.
  project.update((cur) => ({ ...cur, selectedLayerId: selected }));
  return id;
}
