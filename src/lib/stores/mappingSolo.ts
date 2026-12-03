/**
 * Mapping solo: while lining up one surface, show only that layer on the
 * outputs. It is a working view, never saved with the project, and clears
 * itself when the layer goes away.
 */
import { writable } from 'svelte/store';

export const mappingSolo = writable<string | null>(null);

export function toggleMappingSolo(layerId: string): void {
  mappingSolo.update((id) => (id === layerId ? null : layerId));
}

/** Whether a layer is hidden by the solo. A solo on a layer that is not in the list hides nothing. */
export function hiddenBySolo(soloId: string | null, layerId: string, layerIds: readonly string[]): boolean {
  return !!soloId && soloId !== layerId && layerIds.includes(soloId);
}
