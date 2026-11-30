/**
 * The one place the Outputs button, Rig setup and the Screens panel open and
 * close Screen windows and read the displays.
 *
 * MERGE NOTE (feat/ms-connect): that branch adds `src/lib/output/screenConnect.ts`
 * with the same names exported here (connectedDisplays, openScreenWindowIds,
 * refreshConnectedDisplays, refreshOpenScreenWindows, trackScreenWindows,
 * openScreens({ only, retarget, reportErrors }), openAllScreens,
 * closeScreenWindow), backed by the batch IPC `output_open_screens` and the
 * main→renderer events `slice-windows-changed` / `displays-changed`. At merge
 * this file becomes re-exports of that module:
 *
 *   export { connectedDisplays, openScreenWindowIds, refreshConnectedDisplays,
 *     refreshOpenScreenWindows, trackScreenWindows, openScreens, openAllScreens,
 *     closeScreenWindow } from '../output/screenConnect';
 *
 * Until then it does the same through `output_open_screens` when the main
 * process has it, falling back to one `output_open_slice_window` per Screen
 * (in parallel), and polls instead of listening for events.
 */

import { get, writable } from 'svelte/store';
import { invoke, isDesktopApp, onElectronEvent } from '../bridge';
import { screens, screenActions } from '../stores/screens';
import { screenOutputError } from '../stores/screenOutputStatus';
import {
  displayFingerprint,
  resolveStoredDisplay,
  type DisplayInfo,
} from '../output/displayAssignment';

/** Connected displays, as get_displays reports them. */
export const connectedDisplays = writable<DisplayInfo[]>([]);
/** Screens with a window open on their display. */
export const openScreenWindowIds = writable<string[]>([]);

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export async function refreshConnectedDisplays(): Promise<DisplayInfo[]> {
  if (!isDesktopApp) return get(connectedDisplays);
  try {
    const next = ((await invoke<DisplayInfo[]>('get_displays')) ?? []) as DisplayInfo[];
    if (!sameJson(next, get(connectedDisplays))) connectedDisplays.set(next);
  } catch { /* keep the last list */ }
  return get(connectedDisplays);
}

export async function refreshOpenScreenWindows(): Promise<string[]> {
  if (!isDesktopApp) return get(openScreenWindowIds);
  try {
    const ids = await invoke<string[]>('output_list_slice_windows');
    const next = Array.isArray(ids) ? ids.map(String) : [];
    if (!sameJson(next, get(openScreenWindowIds))) openScreenWindowIds.set(next);
  } catch { /* keep */ }
  return get(openScreenWindowIds);
}

let tracking = 0;
let stopTracking: (() => void) | null = null;

/** Keep the two stores current while the returned function is not called. */
export function trackScreenWindows(): () => void {
  if (!isDesktopApp) return () => {};
  tracking++;
  if (tracking === 1) {
    const offWindows = onElectronEvent?.('slice-windows-changed', (ids: unknown) => {
      if (Array.isArray(ids)) openScreenWindowIds.set(ids.map(String));
    });
    const offDisplays = onElectronEvent?.('displays-changed', () => { void refreshConnectedDisplays(); });
    const poll = setInterval(() => { void refreshOpenScreenWindows(); void refreshConnectedDisplays(); }, 2000);
    void refreshConnectedDisplays();
    void refreshOpenScreenWindows();
    stopTracking = () => { clearInterval(poll); offWindows?.(); offDisplays?.(); };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    tracking = Math.max(0, tracking - 1);
    if (tracking === 0) { stopTracking?.(); stopTracking = null; }
  };
}

export interface ScreenOpenResult { sliceId: string; ok: boolean; error?: string; displayId?: number }
export interface OpenScreensOutcome { results: ScreenOpenResult[]; missing: string[] }

/** `output_open_screens` is not in this build's main process: use the single call. */
let batchUnavailable = false;

async function requestOpens(requests: { sliceId: string; displayId: number }[]): Promise<ScreenOpenResult[]> {
  if (!requests.length) return [];
  if (!batchUnavailable) {
    try {
      const reply = await invoke<{ ok: boolean; results?: ScreenOpenResult[] }>('output_open_screens', { screens: requests });
      if (!reply || !Array.isArray(reply.results)) throw new Error('No handler registered for output_open_screens');
      const byId = new Map((reply?.results ?? []).map((r) => [String(r?.sliceId ?? ''), r]));
      return requests.map((r) => byId.get(r.sliceId) ?? { sliceId: r.sliceId, ok: false, error: 'Screen output could not open.' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/not allowed|No handler registered/i.test(message)) {
        return requests.map((r) => ({ sliceId: r.sliceId, ok: false, error: message }));
      }
      batchUnavailable = true;
    }
  }
  return Promise.all(requests.map(async (r) => {
    try {
      const result = await invoke<{ ok: boolean; error?: string; displayId?: number }>('output_open_slice_window', r);
      return { sliceId: r.sliceId, ok: !!result?.ok, ...(result?.error ? { error: result.error } : {}), ...(typeof result?.displayId === 'number' ? { displayId: result.displayId } : {}) };
    } catch (error) {
      return { sliceId: r.sliceId, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }));
}

/**
 * Open Screens on their displays. `only` limits it to those ids (and reopens
 * them); without it, every enabled display Screen not open yet. A Screen
 * whose display is not connected is never opened elsewhere: it is listed in
 * `missing`.
 */
export async function openScreens(options: { only?: readonly string[]; retarget?: boolean; reportErrors?: boolean } = {}): Promise<OpenScreensOutcome> {
  if (!isDesktopApp) return { results: [], missing: [] };
  const [displays, openIds] = await Promise.all([refreshConnectedDisplays(), refreshOpenScreenWindows()]);
  const wanted = options.only ? new Set(options.only) : null;
  const open = new Set(openIds);
  const requests: { sliceId: string; displayId: number }[] = [];
  const missing: string[] = [];
  for (const s of get(screens)) {
    if (!s.enabled || (s.targetType ?? 'sender') !== 'display' || s.displayId == null) continue;
    if (wanted ? !wanted.has(s.id) : open.has(s.id)) continue;
    const target = resolveStoredDisplay(displays, s.displayId, s.displayFingerprint ?? null);
    if (!target) { missing.push(s.id); continue; }
    requests.push({ sliceId: s.id, displayId: target.id });
    if (options.retarget !== false && (target.id !== s.displayId || !s.displayFingerprint)) {
      screenActions.update(s.id, { displayId: target.id, displayFingerprint: displayFingerprint(target, displays) });
    }
  }
  const results = await requestOpens(requests);
  if (options.reportErrors !== false) {
    const failed = results.find((r) => !r.ok);
    if (failed) screenOutputError.set(failed.error || 'Screen output could not open.');
    else if (results.length) screenOutputError.set(null);
  }
  if (results.some((r) => r.ok) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ghost:slice-windows-changed'));
  }
  await refreshOpenScreenWindows();
  return { results, missing };
}

export function openAllScreens(): Promise<OpenScreensOutcome> {
  return openScreens();
}

export async function closeScreenWindow(sliceId: string): Promise<void> {
  if (!isDesktopApp) return;
  await invoke('output_close_slice_window', { sliceId }).catch(() => {});
  openScreenWindowIds.update((ids) => ids.filter((id) => id !== sliceId));
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ghost:slice-windows-changed'));
}

/**
 * Flash a big number on every display a Screen can go to, before anything
 * opens. Returns the numbers by display id; empty outside the desktop app.
 */
export async function identifyDisplays(ms = 4000): Promise<{ id: number; number: number }[]> {
  if (!isDesktopApp) return [];
  try {
    const result = await invoke<{ id: number; number: number }[]>('identify_displays', { ms });
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}
