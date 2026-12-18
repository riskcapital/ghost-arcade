/**
 * The APPARITION start-up loader's bookkeeping.
 *
 * The first Apparition layer of a session takes the render core a second or
 * two: it builds the engine's pipelines (and later systems' own) before the
 * layer's first frame, and until then the layer shows nothing. The sync tells
 * this module which layers Apparition draws each frame
 * (`noteApparitionLayers`); the core's status says how many frames each has
 * drawn (`forge_layer_frames`). A layer is warming from when it is first
 * routed until its first frame. The loader shows only when that takes longer
 * than `SHOW_AFTER_MS`, so a layer on a warm engine never flashes it.
 */
import { writable, type Readable } from 'svelte/store';

/** Below this, start-up reads as instant: no loader. */
export const SHOW_AFTER_MS = 300;
/** A layer that never reports a frame stops showing the loader after this. */
export const GIVE_UP_MS = 30_000;
/** Frames an older core (no per-layer counts) must present after the layer appears. */
const FALLBACK_FRAMES = 3;

export interface WarmupEntry {
  /** performance.now() when the layer was first routed to Apparition. */
  since: number;
  /** Its first frame has been drawn. */
  ready: boolean;
  /** Core frames presented when it appeared (fallback signal for an older core). */
  baseline: number | null;
}

export type WarmupMap = Record<string, WarmupEntry>;

/** One status reading: per-layer frame counts (null on a core without them) and frames presented. */
export interface WarmupReading {
  frames: Record<string, number> | null;
  presented: number | null;
}

/**
 * The next map after the sync reports the layers Apparition draws now.
 * New ids start warming, ids no longer drawn are forgotten. Returns the same
 * object when nothing changed.
 */
export function routeWarmup(current: WarmupMap, routed: ReadonlySet<string>, now: number, presented: number | null): WarmupMap {
  let changed = false;
  const next: WarmupMap = {};
  for (const id of routed) {
    const entry = current[id];
    if (entry) next[id] = entry;
    else {
      next[id] = { since: now, ready: false, baseline: presented };
      changed = true;
    }
  }
  if (!changed && Object.keys(current).length !== routed.size) changed = true;
  return changed ? next : current;
}

/** Marks layers whose first frame the reading shows. Same object when nothing changed. */
export function readWarmup(current: WarmupMap, reading: WarmupReading): WarmupMap {
  let next: WarmupMap | null = null;
  for (const [id, entry] of Object.entries(current)) {
    if (entry.ready) continue;
    let ready = false;
    if (reading.frames) ready = (Number(reading.frames[id]) || 0) >= 1;
    else if (reading.presented != null) {
      if (entry.baseline == null) {
        next ??= { ...current };
        next[id] = { ...entry, baseline: reading.presented };
        continue;
      }
      ready = reading.presented - entry.baseline >= FALLBACK_FRAMES;
    }
    if (ready) {
      next ??= { ...current };
      next[id] = { ...entry, ready: true };
    }
  }
  return next ?? current;
}

/** Whether the loader shows for this entry at `now`. */
export function loaderShows(entry: WarmupEntry | undefined, now: number): boolean {
  if (!entry || entry.ready) return false;
  const elapsed = now - entry.since;
  return elapsed >= SHOW_AFTER_MS && elapsed < GIVE_UP_MS;
}

export type WarmupStage = 'compile' | 'warm' | 'light';

/** The stage label for how long start-up has run. The core builds in one
 *  go, so the stages follow its usual order and timing, not live reports. */
export function warmupStage(elapsedMs: number): WarmupStage {
  if (elapsedMs < 900) return 'compile';
  if (elapsedMs < 1700) return 'warm';
  return 'light';
}

export const WARMUP_STAGE_LABELS: Record<WarmupStage, string> = {
  compile: 'Compiling shaders',
  warm: 'Warming up',
  light: 'Lighting the room',
};

/** The progress line: eases toward (never reaches) the end until the frame arrives. */
export function warmupProgress(elapsedMs: number, ready = false): number {
  if (ready) return 1;
  return Math.min(0.94, 1 - Math.exp(-Math.max(0, elapsedMs) / 1400));
}

// ─── Live state ──────────────────────────────────────────────────────────

const store = writable<WarmupMap>({});
let state: WarmupMap = {};
let lastPresented: number | null = null;
let poll: ReturnType<typeof setInterval> | null = null;
let reading = false;
type StatusReader = () => Promise<{ forge_layer_frames?: unknown; frames_presented?: unknown } | null>;
let readStatus: StatusReader | null = null;

/** Layers warming or warmed, by id. */
export const apparitionWarmup: Readable<WarmupMap> = { subscribe: store.subscribe };

function set(next: WarmupMap) {
  if (next === state) return;
  state = next;
  store.set(next);
  wakeShowing();
  const waiting = Object.values(next).some((e) => !e.ready && performance.now() - e.since < GIVE_UP_MS);
  if (waiting && !poll) poll = setInterval(() => void pollOnce(), 90);
  if (!waiting && poll) { clearInterval(poll); poll = null; }
}

function readingFrom(status: { forge_layer_frames?: unknown; frames_presented?: unknown } | null): WarmupReading {
  const raw = status?.forge_layer_frames;
  const frames = raw && typeof raw === 'object' ? (raw as Record<string, number>) : null;
  const presented = Number(status?.frames_presented);
  return { frames, presented: Number.isFinite(presented) ? presented : null };
}

async function pollOnce() {
  if (reading) return;
  reading = true;
  try {
    if (!readStatus) {
      const api = await import('$lib/api/native-renderer');
      readStatus = () => api.getNativeRendererStatus().catch(() => null) as ReturnType<StatusReader>;
    }
    const r = readingFrom(await readStatus());
    lastPresented = r.presented ?? lastPresented;
    set(readWarmup(state, r));
    // Past the give-up time the poll stops even without a frame.
    if (poll && !Object.values(state).some((e) => !e.ready && performance.now() - e.since < GIVE_UP_MS)) {
      clearInterval(poll);
      poll = null;
    }
  } finally {
    reading = false;
  }
}

// ─── What shows now ──────────────────────────────────────────────────────

export interface LoaderShowing { since: number; active: boolean }
const LINGER_MS = 1200;

/**
 * The loaders on screen, by layer id: `active` while the loader shows, then
 * kept (inactive) a moment so it can fade out. Pure, for the tests.
 */
export function showingAt(map: WarmupMap, previous: Record<string, LoaderShowing & { lastActive: number }>, now: number) {
  const next: Record<string, LoaderShowing & { lastActive: number }> = {};
  for (const [id, entry] of Object.entries(map)) {
    if (loaderShows(entry, now)) next[id] = { since: entry.since, active: true, lastActive: now };
    else if (previous[id] && now - previous[id].lastActive < LINGER_MS) next[id] = { ...previous[id], active: false };
  }
  return next;
}

const showingStore = writable<Record<string, LoaderShowing>>({});
let showingState: Record<string, LoaderShowing & { lastActive: number }> = {};
let showingTimer: ReturnType<typeof setInterval> | null = null;

/** Loaders to draw now (the preview overlay and the layer thumbnails). */
export const apparitionLoaders: Readable<Record<string, LoaderShowing>> = { subscribe: showingStore.subscribe };

function tickShowing() {
  const now = performance.now();
  const next = showingAt(state, showingState, now);
  const key = (m: Record<string, LoaderShowing>) => Object.entries(m).map(([id, e]) => `${id}:${e.active}`).join();
  if (key(next) !== key(showingState)) showingStore.set(next);
  showingState = next;
  const busy = Object.keys(next).length > 0 || Object.values(state).some((e) => !e.ready && now - e.since < GIVE_UP_MS);
  if (!busy && showingTimer) { clearInterval(showingTimer); showingTimer = null; }
}

function wakeShowing() {
  if (!showingTimer) showingTimer = setInterval(tickShowing, 50);
  tickShowing();
}

/** Called by the sync each frame with the layers Apparition draws. */
export function noteApparitionLayers(ids: ReadonlySet<string>): void {
  if (ids.size === 0 && Object.keys(state).length === 0) return;
  set(routeWarmup(state, ids, performance.now(), lastPresented));
}

/** Tests and stills: read the status from here instead of the core. */
export function setWarmupStatusReader(reader: StatusReader | null): void {
  readStatus = reader;
}

/** Tests: start over. */
export function resetApparitionWarmup(): void {
  if (poll) clearInterval(poll);
  poll = null;
  state = {};
  lastPresented = null;
  store.set({});
  if (showingTimer) clearInterval(showingTimer);
  showingTimer = null;
  showingState = {};
  showingStore.set({});
}
