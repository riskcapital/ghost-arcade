import { get, writable, type Writable } from 'svelte/store';

/**
 * Mapping precision switches (the canvas toolbar):
 * - Linked corners: dragging or nudging a corner also moves every other
 *   surface's corner sitting on the same spot (utils/mappingSeams.ts).
 * - All outlines: every surface's outline and name drawn over the canvas,
 *   not only the selected one's.
 * - Test cards: surfaces showing a test card in the output in place of
 *   their content (utils/surfaceTestCard.ts). Runtime only, never saved.
 */

function remembered(key: string, fallback: boolean): Writable<boolean> {
  let initial = fallback;
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (raw === '1') initial = true;
    else if (raw === '0') initial = false;
  } catch {
    // Storage blocked: the default stands.
  }
  const store = writable(initial);
  store.subscribe((value) => {
    try {
      globalThis.localStorage?.setItem(key, value ? '1' : '0');
    } catch {
      // Not remembered this time.
    }
  });
  return store;
}

export const linkSharedCorners = remembered('ghost-arcade_mapping_link_corners', true);
export const showAllOutlines = remembered('ghost-arcade_mapping_all_outlines', false);
/** With Outlines on: each surface's number and name tag too. */
export const showOutlineNames = remembered('ghost-arcade_mapping_outline_names', true);

export const surfaceTestCards = writable<ReadonlySet<string>>(new Set());

export function toggleSurfaceTestCard(layerId: string): void {
  surfaceTestCards.update((ids) => {
    const next = new Set(ids);
    if (next.has(layerId)) next.delete(layerId);
    else next.add(layerId);
    return next;
  });
}

export function clearSurfaceTestCards(): void {
  if (get(surfaceTestCards).size > 0) surfaceTestCards.set(new Set());
}
