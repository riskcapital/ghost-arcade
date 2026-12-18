/**
 * Apparition's copy of a Splat layer's scan, as the core reports it
 * (`forge_splat_loads` in the core status, by layer id).
 *
 * Switching a layer to Apparition reads the file a second time in the core
 * (as Gaussians, with surfels estimated for a plain point cloud), which takes
 * seconds on a large scan. The layer keeps its point renderer picture until
 * the core says this file is ready, then hands over in one frame; the panel
 * and the layer row show the progress meanwhile.
 */
import { writable } from 'svelte/store';

export type ForgeSplatStage = 'read' | 'surfels' | 'upload';

export type ForgeSplatLoad =
  | { state: 'loading'; path: string; stage: ForgeSplatStage; progress: number }
  | { state: 'ready'; path: string; points: number }
  | { state: 'failed'; path: string; reason: string };

export const forgeSplatLoads = writable<Record<string, ForgeSplatLoad>>({});

let lastKey = '';

/** One entry of the core's map, or null when it is not one. */
export function parseForgeSplatLoad(raw: unknown): ForgeSplatLoad | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const path = typeof r.path === 'string' ? r.path : '';
  if (!path) return null;
  if (r.state === 'ready') return { state: 'ready', path, points: Math.max(0, Number(r.points) || 0) };
  if (r.state === 'failed') return { state: 'failed', path, reason: String(r.reason ?? 'Could not read the file') };
  if (r.state === 'loading') {
    const stage: ForgeSplatStage = r.stage === 'surfels' || r.stage === 'upload' ? r.stage : 'read';
    const progress = Math.min(1, Math.max(0, Number(r.progress) || 0));
    return { state: 'loading', path, stage, progress };
  }
  return null;
}

/** From the core status. Writes only when something changed. */
export function setForgeSplatLoads(raw: unknown): void {
  const entries = raw && typeof raw === 'object' ? Object.entries(raw as Record<string, unknown>) : [];
  const key = JSON.stringify(entries);
  if (key === lastKey) return;
  lastKey = key;
  const next: Record<string, ForgeSplatLoad> = {};
  for (const [layerId, value] of entries) {
    const load = parseForgeSplatLoad(value);
    if (load) next[layerId] = load;
  }
  forgeSplatLoads.set(next);
}

/** This layer's load, if it is for `path` (a report for the file it had before is not). */
export function forgeSplatLoadFor(loads: Record<string, ForgeSplatLoad>, layerId: string, path: string | null | undefined): ForgeSplatLoad | null {
  const load = loads[layerId];
  return load && path && load.path === path ? load : null;
}

/**
 * Which renderer draws a Splat layer in Apparition mode this frame:
 * - `forge`: Apparition (its cloud is read, or it already draws this layer:
 *   a new file then loads behind the old cloud);
 * - `preload`: the point graph, while the core reads the file (ask for it);
 * - `points`: the point graph, the read having failed (the panel says why).
 * A core without preloads goes straight to Apparition, as it used to.
 */
export function forgeSplatHandoff(input: { preloads: boolean; onForge: boolean; load: ForgeSplatLoad | null }): 'forge' | 'preload' | 'points' {
  if (!input.preloads || input.onForge || input.load?.state === 'ready') return 'forge';
  return input.load?.state === 'failed' ? 'points' : 'preload';
}

/**
 * Whether to (keep) asking the core to read the file ahead: only while it is
 * on its way. A read that failed is not asked for again every frame (the core
 * would start it over each time, and the status would flicker); the layer
 * stays on the point renderer.
 */
export function forgeSplatWantsPreload(handoff: 'forge' | 'preload' | 'points'): boolean {
  return handoff === 'preload';
}
