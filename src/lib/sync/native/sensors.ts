// Sensor inputs: depth cameras, camera and hand tracking, interactive zones, performer world input.
// Split out of nativeRendererSync.ts, which re-exports what it always exported.

import { type InteractiveLiveInput } from '../../renderer/nativeInteractiveGraph';
import { handFxNeedsCamera } from '$lib/dancer/dancerSource';
import type { Layer } from '$lib/types';
import { project } from '$lib/stores/layers';
import { mediaPipeSource } from '$lib/mediapipe/mediaPipeSource';
import { handFxTrackingNeeds } from '$lib/renderer/nativePluginGraphs';
import { type RendererCommand } from '$lib/api/native-renderer';
import { addLiveBursts, liveInteractiveInputs, liveWorldInput, liveWorldView } from '$lib/interactive/interactiveLive';
import { type FiredZone } from '$lib/interactive/interactiveRuntime';
import { type InteractiveScene } from '$lib/mobile/studio/interactive';
import { fireShowAction } from '$lib/show/showActions';
import { runAsAutomation } from '$lib/stores/historyHooks';

/** A depth camera source (`live://depth/<device>/<view>`): which device and
 *  which picture (depth, body mask or colour). */
export function depthSourceTarget(src: NonNullable<Layer['source']>): { device: number; view: 'depth' | 'mask' | 'color' } {
  const match = /^live:\/\/depth\/(\d+)(?:\/([a-z]+))?/i.exec(String(src.src ?? '').trim());
  const device = match ? Number(match[1]) : Number((src as any).depthDevice ?? 0);
  const raw = String(match?.[2] ?? (src as any).depthView ?? 'depth').toLowerCase();
  const view = raw === 'mask' || raw === 'body' ? 'mask' : raw === 'color' || raw === 'colour' || raw === 'rgb' ? 'color' : 'depth';
  return { device: Number.isFinite(device) && device >= 0 ? device : 0, view };
}

const handFxTracking = { ownsBody: false, ownsFace: false, bodyNeededAt: 0, faceNeededAt: 0 };

/**
 * Start the camera tracker for a live HandFX layer with only the trackers its
 * mode needs. Body and face tracking each cost camera frame rate, so they are
 * switched on for the body and face modes and off again a moment after the
 * last layer stops needing them. A tracker someone else switched on is left alone.
 * Each call renews a one-second hold on the camera; once no live HandFX layer
 * renews it, the hold lapses and the camera stops.
 */
export function ensureHandFxTracking(params: Record<string, any> | null | undefined): void {
  if (!params || !handFxNeedsCamera(params)) return;
  ensureCameraTracking('handfx-layers', handFxTrackingNeeds(params));
}

/** Where a zone acts on the world: the middle of its outline. */
export function zoneMiddle(points: { x: number; y: number }[]): { x: number; y: number } {
  const n = Math.max(1, points.length);
  return { x: points.reduce((s, p) => s + p.x, 0) / n, y: points.reduce((s, p) => s + p.y, 0) / n };
}

/**
 * What a touched zone does. Show actions go through `fireShowAction`, like
 * every controller. A burst raises the burst count of each effect aimed at
 * the zone, as the editor's Trigger burst button does. Live control: not an
 * undo step.
 */
export function fireInteractiveZones(layerId: string, fired: FiredZone[], liveScene: InteractiveScene | null): void {
  const bursts = new Set<string>();
  for (const zone of fired) {
    for (const action of zone.actions) {
      if (action.kind === 'show') fireShowAction(action.action);
      else if (action.kind === 'burst') bursts.add(zone.surfaceId);
      // World actions are the layer runtime's (stepInteractiveLayer).
    }
  }
  if (!bursts.size) return;
  // A core with in-place value updates gets the burst as a live value
  // (interactiveLive.ts), for each enabled effect aimed at the zone.
  if (liveScene) {
    addLiveBursts(layerId, (liveScene.effects ?? []).filter((e) => e?.enabled && bursts.has(e.target)).map((e) => e.id));
    return;
  }
  runAsAutomation(() => project.update((p) => ({
    ...p,
    layers: p.layers.map((l) => {
      const effectSource = l.id === layerId ? l.source?.effectSource : undefined;
      const scene = effectSource?.interactiveScene as InteractiveScene | undefined;
      if (!effectSource || !scene?.effects?.some((e) => bursts.has(e.target))) return l;
      return {
        ...l,
        source: {
          ...l.source!,
          effectSource: {
            ...effectSource,
            interactiveScene: {
              ...scene,
              effects: scene.effects.map((e) => (bursts.has(e.target) ? { ...e, burst: e.burst + 1 } : e)),
            },
          },
        },
      };
    }),
  })));
}

/**
 * Keep the camera tracker running for `owner` (renewed each frame, lapsing a
 * second after the last call) with the body and face trackers it needs.
 * Shared by HandFX and interactive layers.
 */
export function ensureCameraTracking(owner: string, needs: { trackBody: boolean; trackFace: boolean }): void {
  mediaPipeSource.acquire(owner, 1000);
  const now = performance.now();
  if (needs.trackBody) handFxTracking.bodyNeededAt = now;
  if (needs.trackFace) handFxTracking.faceNeededAt = now;
  if (mediaPipeSource.isStarting()) return;
  let next: Parameters<typeof mediaPipeSource.start>[0] | null = null;
  if (!mediaPipeSource.isRunning()) {
    next = { useGesture: false, targetFps: 60, numHands: 2, trackBody: needs.trackBody, trackFace: needs.trackFace };
    // Wait after a failed start, or while the camera is turned off in the panel.
    if (!mediaPipeSource.canAutoStart(next)) return;
    handFxTracking.ownsBody = needs.trackBody;
    handFxTracking.ownsFace = needs.trackFace;
  } else {
    const opts = mediaPipeSource.getOpts();
    const addBody = needs.trackBody && !opts.trackBody;
    const addFace = needs.trackFace && !opts.trackFace;
    const dropBody = handFxTracking.ownsBody && opts.trackBody && now - handFxTracking.bodyNeededAt > 2500;
    const dropFace = handFxTracking.ownsFace && opts.trackFace && now - handFxTracking.faceNeededAt > 2500;
    if (!addBody && !addFace && !dropBody && !dropFace) return;
    if (addBody) handFxTracking.ownsBody = true;
    if (addFace) handFxTracking.ownsFace = true;
    if (dropBody) handFxTracking.ownsBody = false;
    if (dropFace) handFxTracking.ownsFace = false;
    next = { ...opts, trackBody: (opts.trackBody || addBody) && !dropBody, trackFace: (opts.trackFace || addFace) && !dropFace };
  }
  void mediaPipeSource.start(next).catch((error) => {
    console.warn('[NativeRendererSync] HandFX MediaPipe input failed to start', error);
  });
}

/**
 * This frame's live input on an Interactive layer: tracked hands and body
 * with the pointer, the Studio's Orbit view of its 3D world, and the throws
 * and pushes on its balls. Kept out of the layer's graph params: it moves
 * every frame and reaches the core as a few small value buffers
 * (`interactive.live` in nativeInteractiveGraph.ts), not a graph rebuild.
 */
export function performerWorldLiveInput(layerId: string): InteractiveLiveInput | null {
  const interactiveInputs = liveInteractiveInputs(layerId);
  const interactiveView = liveWorldView(layerId);
  const interactiveWorld = liveWorldInput(layerId);
  if (!interactiveInputs && !interactiveView && !interactiveWorld) return null;
  const live: InteractiveLiveInput = {};
  if (interactiveInputs) live.interactiveInputs = interactiveInputs;
  if (interactiveView) live.interactiveView = interactiveView;
  if (interactiveWorld) live.interactiveWorld = interactiveWorld;
  return live;
}

/** Feed a layer source from a depth camera the render core runs. */
export function buildNativeDepthBindCommand(args: {
  sourceId: string;
  device: number;
  view: 'depth' | 'mask' | 'color';
  seq: number;
}): RendererCommand {
  return { type: 'bind_depth_source', source_id: args.sourceId, device: args.device, view: args.view, seq: args.seq };
}
