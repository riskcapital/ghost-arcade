import { get, writable } from 'svelte/store';
import { selectedLayerId } from './layers';
import type { MappingPointRef } from '../utils/mappingNudge';
import type { WarpCorners } from '../types';

/**
 * The mapping point the arrow keys move: the handle pressed last on the
 * selected layer (see utils/mappingNudge.ts). Every handle overlay sets it
 * on press and reads it for its "selected" look; the canvas's one arrow-key
 * handler moves it. Escape, a click on empty canvas, or selecting another
 * layer lets go of it.
 */
export const mappingPointSelection = writable<MappingPointRef | null>(null);

/**
 * Corners Shift-clicked on the selected layer besides the one pressed last:
 * a corner drag or an arrow key moves all of them by the same amount.
 */
export const mappingCornerGroup = writable<Array<keyof WarpCorners>>([]);

export function selectMappingPoint(ref: MappingPointRef | null): void {
  // Pressing a corner of the group keeps the group (so it drags as one);
  // pressing anything else lets go of it.
  const group = get(mappingCornerGroup);
  const current = get(mappingPointSelection);
  const keep = ref?.kind === 'corner' && current?.layerId === ref.layerId && group.includes(ref.corner);
  if (!keep && group.length) mappingCornerGroup.set([]);
  mappingPointSelection.set(ref);
}

/** Shift-click on a corner: add it to the group (with the corner selected
 *  before it), or take it out if it is in already. */
export function toggleCornerInGroup(layerId: string, corner: keyof WarpCorners): void {
  const current = get(mappingPointSelection);
  const group = new Set(get(mappingCornerGroup));
  if (current?.kind === 'corner' && current.layerId === layerId) group.add(current.corner);
  if (group.has(corner) && group.size > 1) {
    group.delete(corner);
    const rest = [...group];
    mappingCornerGroup.set(rest.length > 1 ? rest : []);
    mappingPointSelection.set({ kind: 'corner', layerId, corner: rest[rest.length - 1] });
    return;
  }
  group.add(corner);
  mappingCornerGroup.set(group.size > 1 ? [...group] : []);
  mappingPointSelection.set({ kind: 'corner', layerId, corner });
}

export function clearMappingPointSelection(): void {
  mappingPointSelection.set(null);
  mappingCornerGroup.set([]);
}

let lastLayerId: string | null | undefined;
selectedLayerId.subscribe((id) => {
  if (lastLayerId !== undefined && id !== lastLayerId) {
    mappingPointSelection.set(null);
    mappingCornerGroup.set([]);
  }
  lastLayerId = id;
});
