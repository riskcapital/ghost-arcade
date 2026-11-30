/**
 * Opening Screens on their displays, and knowing which are open.
 *
 * Which Screen windows are open and which displays are connected is
 * main-process state. The main process announces both as they change
 * (`slice-windows-changed` with the open ids, `displays-changed`), so the
 * Screens panel and the render-core sync share one copy here instead of each
 * polling get_displays and output_list_slice_windows. A slow poll stays as a
 * safety net for a missed event.
 *
 * Opening goes through one batch IPC (output_open_screens): the windows are
 * created in parallel and the core is asked once whether it can present
 * them. Before the call, the Screens being opened are published in
 * `openingScreenIds`; the render-core sync sends their outputs to the core
 * right away, so the core is already compositing them when the windows come
 * up and the presenter binds on the core's first frame.
 */

import { get, writable } from 'svelte/store';
import { invoke, isDesktopApp, onElectronEvent } from '../bridge';
import { screens } from '../stores/screens';
import { screenOutputError } from '../stores/screenOutputStatus';
import type { OutputSlice } from '../stores/settings';
import { displayFingerprint, resolveStoredDisplay, type DisplayFingerprint, type DisplayInfo } from './displayAssignment';

/** Connected displays, as get_displays reports them. */
export const connectedDisplays = writable<DisplayInfo[]>([]);
/** Screens with a window open on their display. */
export const openScreenWindowIds = writable<string[]>([]);
/** Screens whose windows are being opened right now: the core draws them
 *  already, so the first frame is ready when the window is. */
export const openingScreenIds = writable<string[]>([]);

const SAFETY_POLL_MS = 5000;

function sameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function publishOpenIds(ids: unknown): string[] {
  const next = Array.isArray(ids) ? ids.map(String) : [];
  if (!sameList(next, get(openScreenWindowIds))) openScreenWindowIds.set(next);
  return next;
}

function publishDisplays(displays: unknown): DisplayInfo[] {
  const next = Array.isArray(displays) ? (displays as DisplayInfo[]) : [];
  if (JSON.stringify(next) !== JSON.stringify(get(connectedDisplays))) connectedDisplays.set(next);
  return get(connectedDisplays);
}

let displaysInFlight: Promise<DisplayInfo[]> | null = null;
/** Event tracking is on and no display changed since the last read. */
let displaysFresh = false;

/** Read the displays from the main process. Calls made while one is in
 *  flight share it. */
export function refreshConnectedDisplays(): Promise<DisplayInfo[]> {
  if (!isDesktopApp) return Promise.resolve(get(connectedDisplays));
  if (!displaysInFlight) {
    displaysInFlight = invoke<DisplayInfo[]>('get_displays')
      .then((displays) => {
        if (tracking > 0) displaysFresh = true;
        return publishDisplays(displays);
      })
      .catch(() => get(connectedDisplays))
      .finally(() => { displaysInFlight = null; });
  }
  return displaysInFlight;
}

/** The connected displays: the copy kept current by display events when
 *  something tracks them, else read now. */
export function getConnectedDisplays(): Promise<DisplayInfo[]> {
  if (displaysFresh && tracking > 0) return Promise.resolve(get(connectedDisplays));
  return refreshConnectedDisplays();
}

let openInFlight: Promise<string[]> | null = null;

/** Read which Screen windows are open. Calls in flight share one IPC. */
export function refreshOpenScreenWindows(): Promise<string[]> {
  if (!isDesktopApp) return Promise.resolve(get(openScreenWindowIds));
  if (!openInFlight) {
    openInFlight = invoke<string[]>('output_list_slice_windows')
      .then(publishOpenIds)
      .catch(() => get(openScreenWindowIds))
      .finally(() => { openInFlight = null; });
  }
  return openInFlight;
}

let tracking = 0;
let stopTracking: (() => void) | null = null;

/** Keep `connectedDisplays` and `openScreenWindowIds` current while the
 *  returned function has not been called. Several callers share one set of
 *  listeners and one safety poll. */
export function trackScreenWindows(): () => void {
  if (!isDesktopApp) return () => {};
  tracking++;
  if (tracking === 1) {
    const offWindows = onElectronEvent('slice-windows-changed', (ids: unknown) => { publishOpenIds(ids); });
    const offDisplays = onElectronEvent('displays-changed', () => {
      displaysFresh = false;
      void refreshConnectedDisplays();
    });
    // A Screen closes on its own (Esc, its display gone) and the main
    // process says so; the poll only covers an event that never arrived.
    const poll = setInterval(() => { void refreshOpenScreenWindows(); }, SAFETY_POLL_MS);
    stopTracking = () => {
      clearInterval(poll);
      offWindows?.();
      offDisplays?.();
      displaysFresh = false;
    };
    void refreshConnectedDisplays();
    void refreshOpenScreenWindows();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    tracking = Math.max(0, tracking - 1);
    if (tracking === 0) {
      stopTracking?.();
      stopTracking = null;
    }
  };
}

// ── Planning ─────────────────────────────────────────────────────────────

type PlannableScreen = Pick<OutputSlice, 'id' | 'enabled' | 'targetType' | 'displayId' | 'displayFingerprint'> & { name?: string };

/** A Screen that is shown on a physical display. A Screen saved before the
 *  field existed is a sender, as it always was. */
export function isDisplayScreen(screen: PlannableScreen): boolean {
  return screen.enabled !== false && (screen.targetType ?? 'sender') === 'display' && screen.displayId != null;
}

export interface ScreenOpenRequest {
  sliceId: string;
  displayId: number;
}

export interface ScreenOpenPlan {
  /** Screens to open, on the display each resolves to now. */
  requests: ScreenOpenRequest[];
  /** Screens whose display is not connected. */
  missing: string[];
  /** Screens whose display is connected under another id (Windows
   *  renumbers on a re-plug) or has no fingerprint yet. */
  retarget: Array<{ sliceId: string; displayId: number; fingerprint: DisplayFingerprint }>;
}

/**
 * Which Screens to open, and where. `only` limits it to those ids (an
 * explicit open, which also reopens one that is open); without it every
 * display Screen that is not open yet.
 */
export function planScreenOpens(
  slices: readonly PlannableScreen[],
  displays: readonly DisplayInfo[],
  openIds: readonly string[],
  only?: readonly string[],
): ScreenOpenPlan {
  const plan: ScreenOpenPlan = { requests: [], missing: [], retarget: [] };
  const open = new Set(openIds);
  const wanted = only ? new Set(only) : null;
  for (const screen of slices) {
    if (!screen?.id || !isDisplayScreen(screen)) continue;
    if (wanted ? !wanted.has(screen.id) : open.has(screen.id)) continue;
    const target = resolveStoredDisplay(displays as DisplayInfo[], screen.displayId ?? null, screen.displayFingerprint ?? null);
    if (!target) {
      plan.missing.push(screen.id);
      continue;
    }
    plan.requests.push({ sliceId: screen.id, displayId: target.id });
    if (target.id !== screen.displayId || !screen.displayFingerprint) {
      plan.retarget.push({ sliceId: screen.id, displayId: target.id, fingerprint: displayFingerprint(target) });
    }
  }
  return plan;
}

// ── Opening ──────────────────────────────────────────────────────────────

export interface ScreenOpenResult {
  sliceId: string;
  ok: boolean;
  error?: string;
  displayId?: number;
}

export interface OpenScreensOptions {
  /** Only these Screens (and reopen them if open). Default: every display
   *  Screen that is not open yet. */
  only?: readonly string[];
  /** Point a Screen at its display's current id and fingerprint. Default true. */
  retarget?: boolean;
  /** Show the first failure in the Screens panel. Default true. */
  reportErrors?: boolean;
}

export interface OpenScreensOutcome {
  results: ScreenOpenResult[];
  /** Screens not opened because their display is not connected. */
  missing: string[];
}

/** The batch IPC, with the Screens it asks for published as opening first. */
export async function requestScreenOpens(requests: readonly ScreenOpenRequest[]): Promise<ScreenOpenResult[]> {
  if (requests.length === 0) return [];
  const ids = requests.map((request) => request.sliceId);
  openingScreenIds.update((current) => [...new Set([...current, ...ids])]);
  let results: ScreenOpenResult[];
  try {
    const reply = await invoke<{ ok: boolean; results?: ScreenOpenResult[] }>('output_open_screens', {
      screens: requests.map((request) => ({ sliceId: request.sliceId, displayId: request.displayId })),
    });
    const byId = new Map((reply?.results ?? []).map((result) => [String(result?.sliceId ?? ''), result]));
    results = requests.map((request) => {
      const result = byId.get(request.sliceId);
      return result
        ? { sliceId: request.sliceId, ok: !!result.ok, ...(result.error ? { error: String(result.error) } : {}), ...(typeof result.displayId === 'number' ? { displayId: result.displayId } : {}) }
        : { sliceId: request.sliceId, ok: false, error: 'Screen output could not open.' };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results = requests.map((request) => ({ sliceId: request.sliceId, ok: false, error: message }));
  }
  // Open now, without waiting for the main process's announcement; then no
  // longer "opening" (in this order, so the core never drops one between).
  const opened = results.filter((result) => result.ok).map((result) => result.sliceId);
  if (opened.length) publishOpenIds([...new Set([...get(openScreenWindowIds), ...opened])]);
  openingScreenIds.update((current) => current.filter((id) => !ids.includes(id)));
  return results;
}

/** Open Screens on their displays in one batch. */
export async function openScreens(options: OpenScreensOptions = {}): Promise<OpenScreensOutcome> {
  if (!isDesktopApp) return { results: [], missing: [] };
  const [displays, openIds] = await Promise.all([
    // A Screen is opened against the displays connected now.
    refreshConnectedDisplays(),
    options.only ? Promise.resolve(get(openScreenWindowIds)) : refreshOpenScreenWindows(),
  ]);
  const plan = planScreenOpens(get(screens) as PlannableScreen[], displays, openIds, options.only);
  if (options.retarget !== false && plan.retarget.length) {
    const { screenActions } = await import('../stores/screens');
    for (const entry of plan.retarget) {
      screenActions.update(entry.sliceId, { displayId: entry.displayId, displayFingerprint: entry.fingerprint });
    }
  }
  const results = await requestScreenOpens(plan.requests);
  if (options.reportErrors !== false) {
    const failed = results.find((result) => !result.ok);
    if (failed) screenOutputError.set(failed.error || 'Screen output could not open.');
    else if (results.length) screenOutputError.set(null);
  }
  return { results, missing: plan.missing };
}

/** Open every display Screen that is not open yet: the Screens panel's
 *  "Open all screens". */
export function openAllScreens(): Promise<OpenScreensOutcome> {
  return openScreens();
}

/** Close one Screen's window. */
export async function closeScreenWindow(sliceId: string): Promise<void> {
  if (!isDesktopApp) return;
  await invoke('output_close_slice_window', { sliceId }).catch(() => {});
  publishOpenIds(get(openScreenWindowIds).filter((id) => id !== sliceId));
}
