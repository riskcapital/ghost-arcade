/**
 * "Point cloud from the projector": a received auto-map run with LiDAR
 * becomes a splat layer that fills the Screen the scan was shown on, with the
 * room's point cloud seen exactly from the projector (autoMapSplat.ts). The
 * PLY is kept in the Phone Scans folder (the same folder and checks as a scan
 * sent from the phone), so the project reopens with it.
 */
import { get } from 'svelte/store';
import { getRawElectronApi } from '../bridge';
import { project } from '../stores/layers';
import { screens, screenActions } from '../stores/screens';
import { MAIN_OUTPUT_ID } from '../stores/screenOutputStatus';
import { settings, masterWarpIsActive, type OutputSlice } from '../stores/settings';
import { recordDiscreteAction } from '../stores/historyHooks';
import { pathToFileUrl } from '../storage/assetRegistry';
import { rasterToComposition, placementCaveats, type OutputPath } from './autoMapPlacement';
import { buildAutoMapSplat, runHasDepth } from './autoMapSplat';
import type { ReceivedRun } from './autoMapDiagnostics';
import type { CloudPhoto } from '../mobile/studio/projectorSplat';
import type { SplatContent } from '../types';

/** Layers this makes carry this tag. */
export const PROJECTOR_CLOUD_TAG = 'phone-projector-cloud';

export const canMakeProjectorCloud = (run: ReceivedRun | null): boolean => !!run && runHasDepth(run.bundle);

async function call(channel: string, args?: unknown) {
  const invoke = getRawElectronApi()?.invoke;
  if (!invoke) throw new Error('The point cloud can be made in the desktop app only.');
  const result = await invoke(channel, args);
  if (!result?.success) throw new Error(result?.error || 'The point cloud could not be saved.');
  return result;
}

/** Into the Phone Scans folder, through the same begin / write / finish checks as a phone's scan. */
async function savePly(name: string, bytes: Uint8Array): Promise<{ path: string; name: string; bytes: number }> {
  const begun = await call('phone_scan_begin', { name, bytes: bytes.length });
  try {
    for (let offset = 0; offset < bytes.length; offset += 1 << 20) {
      await call('phone_scan_write', { id: begun.id, offset, bytes: bytes.subarray(offset, Math.min(bytes.length, offset + (1 << 20))) });
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
    const sha256 = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    const done = await call('phone_scan_finish', { id: begun.id, sha256 });
    return { path: done.path, name: done.name, bytes: done.bytes };
  } catch (e) {
    await call('phone_scan_abort', { id: begun.id }).catch(() => {});
    throw e;
  }
}

async function photoPixels(dataUrl: string | undefined): Promise<CloudPhoto | undefined> {
  if (!dataUrl || !/^data:image\/(jpeg|png);base64,/.test(dataUrl)) return undefined;
  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const g = canvas.getContext('2d');
    if (!g) return undefined;
    g.drawImage(bitmap, 0, 0);
    const image = g.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: image.width, height: image.height, channels: 4, data: image.data };
  } catch {
    return undefined;
  }
}

/** The Screen the run was shown on, as the picture reaches its projector (as DesktopCalibrationImport places surfaces). */
function outputPathFor(screenId: string, screenName: string): { path: OutputPath; screen?: OutputSlice } {
  const out = get(settings).output;
  const all = get(screens);
  const masterWarp = out?.masterWarp && masterWarpIsActive(out.masterWarp)
    ? { enabled: true, mode: out.masterWarp.mode ?? 'corners', corners: out.masterWarp.corners ?? null, meshGrid: out.masterWarp.meshGrid ?? null }
    : null;
  const screen = screenId === MAIN_OUTPUT_ID ? undefined : all.find(s => s.id === screenId) ?? all.find(s => s.name === screenName) ?? (all.length === 1 ? all[0] : undefined);
  if (!screen) return { path: { crop: { x: out?.outputCropX ?? 0, y: out?.outputCropY ?? 0, w: out?.outputCropWidth ?? 1, h: out?.outputCropHeight ?? 1 }, rotation: out?.outputRotation ?? 0, masterWarp } };
  return { screen, path: { crop: { x: screen.cropX ?? 0, y: screen.cropY ?? 0, w: screen.cropW ?? 1, h: screen.cropH ?? 1 }, rotation: screen.rotation ?? 0, warpMode: screen.warpMode ?? 'rect', corners: screen.corners ?? null, meshGrid: screen.meshGrid ?? null, masterWarp } };
}

/** Makes the layer; returns what to tell the user. Throws a plain message when it cannot. */
export async function makeProjectorCloudLayer(run: ReceivedRun): Promise<string> {
  if (!canMakeProjectorCloud(run)) throw new Error('This scan has no LiDAR depth. Scan again with a LiDAR iPhone or iPad.');
  const p = get(project) as { width?: number; height?: number };
  const renderAspect = (Number(p.width) || 1920) / (Number(p.height) || 1080);
  const built = buildAutoMapSplat(run.bundle as never, { renderAspect, photo: await photoPixels(run.photo) });
  const { path, screen } = outputPathFor(built.screen.id, built.screen.name);
  const corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }].map(c => rasterToComposition(c, path));
  if (corners.some(c => !c)) throw new Error('The Screen the scan was shown on is not where the output shows the composition.');
  const saved = await savePly(`Projector view ${run.stamp}`, built.ply);

  const before = new Set(get(project).layers.map(l => l.id));
  project.addSplatLayer(`Room from ${built.screen.name}`);
  const layer = get(project).layers.find(l => !before.has(l.id) && l.type === 'splat');
  if (!layer) throw new Error('A point cloud layer could not be added.');
  project.updateSplatContent(layer.id, {
    filePath: pathToFileUrl(saved.path),
    dataType: 'pointcloud',
    pointCount: 0, activePointCount: 0, sourcePointCount: 0, pointDensity: 1,
    _originalFileName: saved.name,
    _assetRef: { kind: 'local-file', originalPath: saved.path, name: saved.name, size: saved.bytes },
    ...built.camera,
    // The view is the projector's: no orbiting it by hand or by itself, and nothing moving the points.
    cameraOrbitEnabled: false,
    autoLevelRotationX: 0, autoLevelRotationY: 0, autoLevelRotationZ: 0,
    animationType: 'none', displacementType: 'none', physicsEnabled: false,
    useOriginalColors: true, solidPoints: true,
  } as Partial<SplatContent>);
  const [topLeft, topRight, bottomRight, bottomLeft] = corners as { x: number; y: number }[];
  // The layer is the projector's whole picture; its own picture is stretched onto it (autoMapSplat pre-scales for that).
  project.updateLayer(layer.id, { warpMode: 'corners', corners: { topLeft, topRight, bottomRight, bottomLeft }, cornerPerspective: true, contentFit: 'stretch', autoMap: PROJECTOR_CLOUD_TAG });
  // Measured in the projector's own picture: a whole-Screen corner correction would move it off.
  let straightened = false;
  if (screen?.projectorCalibration?.enabled) { screenActions.update(screen.id, { projectorCalibration: { ...screen.projectorCalibration, enabled: false } }); straightened = true; }
  recordDiscreteAction();
  const caveats = placementCaveats(path);
  const r = built.report;
  console.log(`[AutoMap] projector cloud: ${r.points} points, ${r.planes} planes, ${r.trusted ? 'trusted' : 'per-cell'} solve ${r.rmsPx.toFixed(2)} px, f ${r.f.toFixed(0)} cx ${r.cx.toFixed(0)} cy ${r.cy.toFixed(0)} -> ${saved.path}`);
  return `A point cloud of the room (${r.points.toLocaleString()} points) is on a new layer, seen from ${built.screen.name}’s projector: it should sit on the real objects.`
    + (r.trusted ? '' : ' The wall and floor were not both in the light, so the fit is rougher than usual.')
    + (straightened ? ' The Screen’s own corner correction was turned off so the layer sits where it was measured.' : '')
    + (caveats.length ? ` Approximate: ${caveats.join('; ')}.` : '')
    + ' Changing the composition size later moves it off: make it again.';
}
