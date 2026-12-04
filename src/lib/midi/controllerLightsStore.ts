import { writable, get } from 'svelte/store';
import { controllerProfiles, type ControllerProfileId } from './controllerProfiles';
export interface ControllerLightsSettings {
  enabled: boolean; outputId: string | null; profile: ControllerProfileId | 'auto';
  deck: 'selected' | 'A' | 'B'; columnPage: number; rowPage: number; gridInput: boolean;
  /** Pad colours, as palette velocities (PAD_COLORS). */
  colors: PadColors;
  status: string;
}
export interface PadColors { loadedA: number; playingA: number; loadedB: number; playingB: number; queued: number }
/** Loaded pads light grey, playing pads bright in the deck's colour: easy to tell apart. */
export const DEFAULT_PAD_COLORS: PadColors = { loadedA: 2, playingA: 21, loadedB: 2, playingB: 45, queued: 13 };
function readColors(raw: unknown): PadColors {
  const out = { ...DEFAULT_PAD_COLORS };
  if (raw && typeof raw === 'object') for (const k of Object.keys(out) as (keyof PadColors)[]) {
    const v = (raw as Record<string, unknown>)[k];
    if (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 127) out[k] = v as number;
  }
  return out;
}
const key = 'ghost-arcade-controller-lights';
const defaults: ControllerLightsSettings = { enabled: false, outputId: null, profile: 'auto', deck: 'selected',
  columnPage: 0, rowPage: 0, gridInput: true, colors: DEFAULT_PAD_COLORS, status: 'Off' };
function load(): ControllerLightsSettings {
  try {
    const s = JSON.parse(localStorage.getItem(key) ?? '{}');
    return { ...defaults, outputId: typeof s.outputId === 'string' ? s.outputId : null,
      profile: s.profile in controllerProfiles ? s.profile : 'auto',
      deck: ['A', 'B'].includes(s.deck) ? s.deck : 'selected', gridInput: s.gridInput !== false,
      colors: readColors(s.colors) };
  } catch { return { ...defaults }; }
}
const store = writable(load());
export const controllerLightsStore = { subscribe: store.subscribe,
  configure(patch: Partial<Omit<ControllerLightsSettings, 'status'>>) {
    store.update(s => {
      const next = { ...s, ...patch, colors: readColors({ ...s.colors, ...patch.colors }) };
      for (const key of ['columnPage', 'rowPage'] as const) next[key] = Number.isFinite(next[key]) ? Math.max(0, Math.floor(next[key])) : 0;
      try { localStorage.setItem(key, JSON.stringify({ outputId: next.outputId, profile: next.profile, deck: next.deck, gridInput: next.gridInput, colors: next.colors })); } catch { /* optional storage */ }
      return next;
    });
  },
  status(status: string) { if (get(store).status !== status) store.update(s => ({ ...s, status })); },
};
