/**
 * Saved effect chains for the iPad pro workspace, like the desktop's chain presets: a chain is
 * saved under a name on this iPad and added to, or put in place of, another chain later.
 */
import type { EffectChain } from '../model';
import { MOBILE_EFFECTS } from '../../standaloneEffects';

export type SavedChain = { name: string; effects: { type: string; params: Record<string, number>; enabled: boolean; opacity?: number }[] };

export const CHAINS_KEY = 'ga-pro-effect-chains';
export const MAX_SAVED_CHAINS = 32;
const MAX_CHAIN = 8;

const known = (type: unknown) => typeof type === 'string' && MOBILE_EFFECTS.some((d) => d.type === type && !d.internal);

/** Saved chains read back, with anything damaged or unknown left out. */
export function parseChains(raw: unknown): SavedChain[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c) => c && typeof c.name === 'string' && c.name.trim() && Array.isArray(c.effects))
    .slice(0, MAX_SAVED_CHAINS)
    .map((c) => ({
      name: String(c.name).trim().slice(0, 60),
      effects: (c.effects as unknown[])
        .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && known((e as Record<string, unknown>).type))
        .slice(0, MAX_CHAIN)
        .map((e) => {
          const params: Record<string, number> = {};
          for (const [k, v] of Object.entries((e.params as Record<string, unknown>) ?? {})) if (typeof v === 'number' && Number.isFinite(v)) params[k] = v;
          const out: SavedChain['effects'][number] = { type: String(e.type), params, enabled: e.enabled !== false };
          if (typeof e.opacity === 'number' && Number.isFinite(e.opacity)) out.opacity = Math.max(0, Math.min(1, e.opacity));
          return out;
        }),
    }))
    .filter((c) => c.effects.length);
}

/** The list with `chain` saved under `name` (replacing one of the same name, newest first). */
export function saveChain(list: SavedChain[], name: string, chain: EffectChain): SavedChain[] {
  const clean = name.trim().slice(0, 60);
  if (!clean || !chain.length) return list;
  const entry: SavedChain = { name: clean, effects: chain.slice(0, MAX_CHAIN).map(({ type, params, enabled, opacity }) => ({ type, params: { ...params }, enabled, ...(typeof opacity === 'number' ? { opacity } : {}) })) };
  return [entry, ...list.filter((c) => c.name.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_SAVED_CHAINS);
}

/** A saved chain's effects as new effects of a chain (fresh ids), added after `chain` or in its place, up to eight. */
export function applyChain(chain: EffectChain, saved: SavedChain, mode: 'add' | 'replace', id: () => string): EffectChain {
  const fresh = saved.effects.map((e) => ({ ...e, params: { ...e.params }, id: id() }));
  return (mode === 'replace' ? fresh : [...chain, ...fresh]).slice(0, MAX_CHAIN);
}

export function loadChains(): SavedChain[] {
  try {
    return parseChains(JSON.parse(localStorage.getItem(CHAINS_KEY) || '[]'));
  } catch {
    return [];
  }
}
export function storeChains(list: SavedChain[]): boolean {
  try {
    localStorage.setItem(CHAINS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
