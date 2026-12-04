import { writable } from 'svelte/store';
import type { LookParams } from '../types';
import { normalizeLookParams } from '../looks/edgeLooks';

/**
 * The Looks tray at the bottom of the mapping canvas (LooksTray.svelte):
 * whether it is open, and the settings the user last gave each Look, so
 * picking a Look again brings back how it was tuned. The settings that are
 * actually playing live on the shapes (EdgeLookRef.params) and in saved
 * files; this is only the tray's memory, kept in the browser.
 */

export const looksTrayOpen = writable(false);

const PARAMS_KEY = 'ghost-arcade_look_params';

function readParams(): Record<string, LookParams> {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(PARAMS_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, LookParams> = {};
    for (const [id, value] of Object.entries(raw ?? {})) {
      const params = normalizeLookParams(value);
      if (params) out[id] = params;
    }
    return out;
  } catch {
    return {};
  }
}

export const lookTrayParams = writable<Record<string, LookParams>>(readParams());

lookTrayParams.subscribe((value) => {
  try {
    globalThis.localStorage?.setItem(PARAMS_KEY, JSON.stringify(value));
  } catch {
    // Not remembered this time.
  }
});
