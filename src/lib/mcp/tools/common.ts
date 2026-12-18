import { get } from 'svelte/store';
import { project } from '../../stores/layers';
import { recordDiscreteAction, runAsOneStep } from '../../stores/historyHooks';
import { noteAgentStep } from '../mcpAudit';
import { currentHistoryStep } from '../mcpHistory';
import type { Layer } from '../../types';
import type { McpToolResult } from '../mcpTools';

/** Shared helpers for the domain handlers in this folder. */

export const ok = (data: unknown): McpToolResult => ({ text: JSON.stringify(data, null, 1) });

/** A refusal the model can act on: what was wrong, and (optionally) the details by field. */
export function fail(message: string, details?: Record<string, unknown> | unknown[]): McpToolResult {
  return { text: details ? JSON.stringify({ error: message, details }, null, 1) : message, isError: true };
}

export function layerById(id: unknown): Layer | null {
  if (typeof id !== 'string' || !id) return null;
  return get(project).layers.find((l) => l.id === id) ?? null;
}

export const UNKNOWN_LAYER = 'Unknown layerId. Call list_surfaces (or get_state) for the ids.';

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A number in [lo, hi], or the reason it is not. */
export function inRange(name: string, v: unknown, lo: number, hi: number): string | null {
  if (!finite(v)) return `${name} must be a number`;
  if (v < lo || v > hi) return `${name} ${v} is outside ${lo}..${hi}`;
  return null;
}

/** The id of the layer an adder created, found by what is new in the stack. */
export function newLayerIdSince(before: ReadonlySet<string>): string | null {
  return get(project).layers.find((l) => !before.has(l.id))?.id ?? null;
}

export function layerIds(): Set<string> {
  return new Set(get(project).layers.map((l) => l.id));
}

/**
 * One agent call, one undo step. Some store actions record their own step
 * and some (GPU content, Stage params) leave it to the caller; marking the
 * step here covers both, and runAsOneStep folds everything into one.
 */
export function oneStep(fn: () => void): void {
  try {
    runAsOneStep(() => {
      fn();
      recordDiscreteAction();
    });
  } finally {
    // The step this call made is the agent's (the activity pill's batch undo).
    noteAgentStep(currentHistoryStep());
  }
}
