/**
 * Plugins the host's watchdog paused (electron/js-source-host.js): too slow,
 * not responding, or keeping a processor core busy. Their layers hold the
 * last good frame. The editor shows a card for each, with Resume; in Show
 * mode nothing is shown (no card, no dialog over a show), only logged.
 */
import { writable } from 'svelte/store';
import { onElectronEvent } from '../bridge';
import { promptsSuppressed } from '../show/showStartup';

export type PluginPauseReason = 'too-slow' | 'not-responding' | 'too-much-cpu' | string;

export interface PausedPlugin {
  id: string;
  name: string;
  reason: PluginPauseReason;
  at: number;
}

export const pausedPlugins = writable<PausedPlugin[]>([]);
const dismissed = new Set<string>();
const names = new Map<string, string>();

export function pauseReasonText(reason: PluginPauseReason): string {
  switch (reason) {
    case 'too-slow': return 'it was too slow to keep up';
    case 'not-responding': return 'it stopped responding';
    case 'too-much-cpu': return 'it kept a processor core busy';
    default: return 'it was not running well';
  }
}

/** Show mode keeps the screen clear: no cards. */
function quiet(): boolean {
  try {
    return promptsSuppressed();
  } catch {
    return false;
  }
}

/** The name a paused plugin's card shows (known when its host opens). */
export function rememberPluginName(id: string, name: string): void {
  names.set(id, name);
}

export function notePluginPaused(info: { id: string; reason: string; name?: string }): void {
  if (info.name) names.set(info.id, info.name);
  if (dismissed.has(info.id)) return;
  if (quiet()) {
    console.warn(`[plugins] paused ${info.name ?? info.id}: ${info.reason} (Show mode: holding the last frame)`);
    return;
  }
  pausedPlugins.update((list) => (list.some((p) => p.id === info.id)
    ? list.map((p) => (p.id === info.id && info.name ? { ...p, name: info.name } : p))
    : [...list, { id: info.id, name: info.name ?? names.get(info.id) ?? 'A plugin', reason: info.reason, at: Date.now() }]));
}

export function notePluginRunning(id: string): void {
  dismissed.delete(id);
  pausedPlugins.update((list) => list.filter((p) => p.id !== id));
}

/** Hide the card; the plugin stays paused (holding its frame) until resumed. */
export function dismissPausedPlugin(id: string): void {
  dismissed.add(id);
  pausedPlugins.update((list) => list.filter((p) => p.id !== id));
}

let installed = false;
export function installPluginWatch(): () => void {
  if (installed) return () => {};
  installed = true;
  const off = onElectronEvent('js-plugin-paused', (info: { id?: unknown; reason?: unknown }) => {
    if (typeof info?.id !== 'string') return;
    notePluginPaused({ id: info.id, reason: String(info.reason ?? '') });
  });
  return () => {
    off?.();
    installed = false;
  };
}
