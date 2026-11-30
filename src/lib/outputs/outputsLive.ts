/**
 * The live outputs session: which Screens should be on, which are waiting
 * for an unplugged display, and their telemetry.
 *
 * A Screen whose display is unplugged waits for it. Its window is closed
 * (macOS would otherwise slide it onto the laptop panel), it is marked
 * Missing, and it reopens on the same display by itself when that display
 * comes back -- never on another one. The operator can Reassign it or turn
 * it off. Session-only: nothing here is saved.
 */

import { derived, get, writable } from 'svelte/store';
import { isDesktopApp } from '../bridge';
import { getNativeRendererStatus } from '../api/native-renderer';
import { screens } from '../stores/screens';
import {
  closeScreenWindow,
  connectedDisplays,
  identifyDisplays,
  openScreenWindowIds,
  openScreens,
  trackScreenWindows,
} from './outputsActions';
import { readScreenStats, rigFps, type ScreenStats } from './screenStats';
import { outputsPill, rigDisplayScreens } from './outputsStatus';
import { setScreenAlignmentGrid, screenAlignmentGridIds } from '../stores/screenOutputStatus';
import { reconcileOutputs } from './outputsReconcile';

/** Screens that should be open (Go Live, or switched on in the menu). */
export const wantedScreenIds = writable<string[]>([]);
/** When each waiting Screen lost its display (ms epoch). */
export const missingSince = writable<Record<string, number>>({});
/** Per-Screen telemetry from the core (see screenStats.ts). */
export const screenStats = writable<Record<string, ScreenStats>>({});
/** The single main output (no rig) is open. Set by App. */
export const mainOutputOpen = writable(false);
/** The Rig setup window is open. */
export const rigSetupOpen = writable(false);
/** Which step Rig setup opens on (Reassign… opens the displays step). */
export const rigSetupStep = writable<1 | 2>(1);

interface MainOutputHooks { open: () => Promise<void> | void; close: () => void }
let mainOutput: MainOutputHooks | null = null;
/** App hands over how to open and close the single main output (the old Fullscreen). */
export function registerMainOutput(hooks: MainOutputHooks | null) { mainOutput = hooks; }

const seenOpen = new Set<string>();
const inFlight = new Set<string>();

async function reconcile() {
  const displays = get(connectedDisplays);
  const openIds = get(openScreenWindowIds);
  for (const id of openIds) seenOpen.add(id);
  const plan = reconcileOutputs({
    screens: get(screens), displays, openIds, wantedIds: get(wantedScreenIds),
    seenOpenIds: [...seenOpen], inFlightIds: [...inFlight],
  });
  if (plan.drop.length) {
    wantedScreenIds.update((ids) => ids.filter((id) => !plan.drop.includes(id)));
    for (const id of plan.drop) seenOpen.delete(id);
  }
  const now = Date.now();
  missingSince.update((current) => {
    const next: Record<string, number> = {};
    for (const id of plan.missing) next[id] = current[id] ?? now;
    return next;
  });
  for (const id of plan.close) {
    // Keep it wanted: it reopens when the display is back.
    wantedScreenIds.update((ids) => (ids.includes(id) ? ids : [...ids, id]));
    seenOpen.delete(id);
    await closeScreenWindow(id);
  }
  if (plan.reopen.length) {
    for (const id of plan.reopen) inFlight.add(id);
    try {
      await openScreens({ only: plan.reopen, reportErrors: false });
    } finally {
      for (const id of plan.reopen) inFlight.delete(id);
    }
    for (const id of get(openScreenWindowIds)) seenOpen.add(id);
  }
}

let statsTimer: ReturnType<typeof setInterval> | null = null;
async function pollStats() {
  try {
    const status = await getNativeRendererStatus();
    const next = readScreenStats(status);
    if (JSON.stringify(next) !== JSON.stringify(get(screenStats))) screenStats.set(next);
  } catch { /* core not running */ }
}

let watcherCount = 0;
let stopWatcher: (() => void) | null = null;

/** Start the watcher (App does this once). Returns its stop function. */
export function startOutputsWatcher(): () => void {
  if (!isDesktopApp) return () => {};
  watcherCount++;
  if (watcherCount === 1) {
    const untrack = trackScreenWindows();
    let pending = false;
    const kick = () => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => { pending = false; void reconcile(); });
    };
    const unsubs = [connectedDisplays.subscribe(kick), openScreenWindowIds.subscribe(kick), wantedScreenIds.subscribe(kick)];
    const unOpen = openScreenWindowIds.subscribe((ids) => {
      if (ids.length && !statsTimer) {
        void pollStats();
        statsTimer = setInterval(() => { void pollStats(); }, 2000);
      } else if (!ids.length && statsTimer) {
        clearInterval(statsTimer);
        statsTimer = null;
        screenStats.set({});
      }
    });
    stopWatcher = () => {
      untrack();
      unsubs.forEach((u) => u());
      unOpen();
      if (statsTimer) clearInterval(statsTimer);
      statsTimer = null;
    };
  }
  return () => {
    watcherCount = Math.max(0, watcherCount - 1);
    if (watcherCount === 0) { stopWatcher?.(); stopWatcher = null; }
  };
}

// ─── Actions ────────────────────────────────────────────────────────────

/** Go Live: every rig Screen on its display, or the single main output when there is no rig. */
export async function goLive(): Promise<void> {
  const rig = rigDisplayScreens(get(screens));
  if (!rig.length) {
    await mainOutput?.open();
    return;
  }
  // Screens with no display picked yet: ask where they go first.
  if (!rig.some((s) => s.displayId != null)) {
    rigSetupStep.set(2);
    rigSetupOpen.set(true);
    return;
  }
  const ids = rig.map((s) => s.id);
  wantedScreenIds.set(ids);
  for (const id of ids) { seenOpen.delete(id); inFlight.add(id); }
  try {
    await openScreens({ only: ids });
  } finally {
    for (const id of ids) inFlight.delete(id);
  }
  for (const id of get(openScreenWindowIds)) seenOpen.add(id);
  void reconcile();
}

/** Close every output: rig Screens and the main output. */
export async function closeAllOutputs(): Promise<void> {
  wantedScreenIds.set([]);
  missingSince.set({});
  const ids = get(openScreenWindowIds);
  seenOpen.clear();
  await Promise.all(ids.map((id) => closeScreenWindow(id)));
  if (get(mainOutputOpen)) mainOutput?.close();
}

/** Switch one Screen on or off without touching the others. */
export async function setScreenLive(id: string, on: boolean): Promise<void> {
  if (on) {
    wantedScreenIds.update((ids) => (ids.includes(id) ? ids : [...ids, id]));
    seenOpen.delete(id);
    inFlight.add(id);
    try { await openScreens({ only: [id] }); } finally { inFlight.delete(id); }
    for (const open of get(openScreenWindowIds)) seenOpen.add(open);
  } else {
    wantedScreenIds.update((ids) => ids.filter((x) => x !== id));
    missingSince.update((m) => { const next = { ...m }; delete next[id]; return next; });
    seenOpen.delete(id);
    await closeScreenWindow(id);
  }
}

/** Stop waiting for a Screen's display (the Missing row's Turn off). */
export function stopWaiting(id: string) {
  void setScreenLive(id, false);
}

export function toggleAlignmentGridAll() {
  const ids = get(screens).filter((s) => s.enabled).map((s) => s.id);
  const on = !(ids.length && ids.every((id) => get(screenAlignmentGridIds).includes(id)));
  setScreenAlignmentGrid(ids, on);
}

export const alignmentGridAllOn = derived([screens, screenAlignmentGridIds], ([$screens, $grid]) => {
  const ids = $screens.filter((s) => s.enabled).map((s) => s.id);
  return ids.length > 0 && ids.every((id) => $grid.includes(id));
});

export { identifyDisplays };

/** Everything the Outputs button shows. */
export const outputsPillState = derived(
  [screens, connectedDisplays, openScreenWindowIds, wantedScreenIds, screenStats, mainOutputOpen],
  ([$screens, $displays, $open, $wanted, $stats, $main]) =>
    outputsPill($screens, {
      displays: $displays, openIds: $open, wantedIds: $wanted, stats: $stats,
      mainOutputOpen: $main, rigFps: rigFps($stats, $open),
    }),
);
