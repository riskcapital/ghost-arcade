/**
 * How far the Flux panel is pulled out beside the VJ output preview. 0 is
 * collapsed (Flux takes whatever room the preview leaves). Pulled out, the
 * preview gives up that much width and scales down to fit beside it, so a
 * wide composition (a 32:9 wall) still leaves room to play Flux.
 * Kept per user in this browser profile.
 */
import { writable } from 'svelte/store';

export const FLUX_SNAP_CLOSED = 60;
export const FLUX_MAX_WIDTH = 640;
export const FLUX_DEFAULT_OPEN = 320;
const KEY = 'ga.vj.fluxWidth';

/** A dragged width as kept: closed below the snap, at most the panel's widest. */
export function snapFluxWidth(px: number): number {
  if (!Number.isFinite(px) || px < FLUX_SNAP_CLOSED) return 0;
  return Math.round(Math.min(FLUX_MAX_WIDTH, px));
}

function read(): number {
  try {
    return snapFluxWidth(Number(localStorage.getItem(KEY) ?? 0));
  } catch {
    return 0;
  }
}

const store = writable<number>(read());

export const vjFluxWidth = {
  subscribe: store.subscribe,
  /** While dragging: shown, not kept. */
  preview(px: number) { store.set(snapFluxWidth(px)); },
  /** Set and keep. */
  set(px: number) {
    const next = snapFluxWidth(px);
    store.set(next);
    try { localStorage.setItem(KEY, String(next)); } catch { /* storage blocked */ }
  },
};
