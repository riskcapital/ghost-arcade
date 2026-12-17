import { get, writable } from 'svelte/store';
import { settings } from '../stores/settings';
import { liveOutput } from '../stores/liveOutput';
import {
  coreNdiScreensActive, coreSliceSendersActive, mainOutputRaster, openScreenOutputList,
} from '../stores/screenOutputStatus';
import { DEFAULT_GROUPS, normalizeGroups, type McpGroup } from './toolGroups';

/**
 * What an AI client may do: the permission groups turned on, and whether
 * structural edits are refused while the show is live. Chosen in Settings >
 * AI control and kept on this computer.
 */
export interface McpPolicy {
  groups: McpGroup[];
  /** Refuse structural edits (toolGroups.isStructuralCall) while any output is live. */
  lockWhileLive: boolean;
}

const STORAGE_KEY = 'ghost-arcade_mcp_policy';

function load(): McpPolicy {
  const fallback: McpPolicy = { groups: [...DEFAULT_GROUPS], lockWhileLive: true };
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object') return fallback;
    return {
      groups: normalizeGroups(saved.groups),
      lockWhileLive: typeof saved.lockWhileLive === 'boolean' ? saved.lockWhileLive : true,
    };
  } catch {
    return fallback;
  }
}

export const mcpPolicy = writable<McpPolicy>(load());

mcpPolicy.subscribe((p) => {
  if (typeof localStorage === 'undefined') return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); } catch { /* full or blocked: keep it for this run */ }
});

export function setMcpGroup(group: McpGroup, on: boolean): void {
  if (group === 'observe') return;
  mcpPolicy.update((p) => ({
    ...p,
    groups: normalizeGroups(on ? [...p.groups, group] : p.groups.filter((g) => g !== group)),
  }));
}

export function setMcpLockWhileLive(on: boolean): void {
  mcpPolicy.update((p) => ({ ...p, lockWhileLive: on }));
}

/** Test seam: what counts as live, when a test needs to say so. */
let liveOverride: boolean | null = null;
export function setLiveOutputOverrideForTest(value: boolean | null): void { liveOverride = value; }

/**
 * Is the picture going out to an audience right now: an output window or
 * fullscreen, a screen output, or a Syphon / Spout / NDI sender.
 */
export function liveOutputActive(): boolean {
  if (liveOverride !== null) return liveOverride;
  try {
    if (get(mainOutputRaster)) return true;
    if (get(openScreenOutputList).length > 0) return true;
    if (get(coreSliceSendersActive) || get(coreNdiScreensActive)) return true;
    if (get(liveOutput).mode !== 'embedded') return true;
    return !!get(settings).output?.outputWindowOpen;
  } catch {
    return false;
  }
}
