/**
 * Put a clip on the VJ deck from outside VJ mode (a Mapping layer's "Send to
 * VJ deck"): the first empty cell, row by row, on the deck being edited (A,
 * or the selected deck while the crossfader is on). A full deck grows a
 * column on the first row rather than refusing.
 */
import { get } from 'svelte/store';
import { MAX_VJ_COLUMNS, vjClipLauncher, type VJClip, type VJDeck } from '../stores/vjClipLauncher';

export interface DeckPlace { deck: VJDeck; layer: number; column: number }

export function sendClipToDeck(clip: VJClip, deck?: VJDeck): DeckPlace | null {
  const state = get(vjClipLauncher);
  const target: VJDeck = deck ?? (state.crossfaderEnabled ? state.selectedDeck : 'A');
  const grid = target === 'B' ? state.bankBClipGrid : state.clipGrid;
  let place: DeckPlace | null = null;
  for (let layer = 0; layer < state.numLayers && !place; layer++) {
    for (let column = 0; column < state.numColumns; column++) {
      if (!grid[layer]?.[column]) { place = { deck: target, layer, column }; break; }
    }
  }
  if (!place) {
    if (state.numColumns >= MAX_VJ_COLUMNS) return null;
    vjClipLauncher.addColumn();
    place = { deck: target, layer: 0, column: state.numColumns };
  }
  vjClipLauncher.setClip(place.layer, place.column, clip, target);
  return get(vjClipLauncher)[target === 'B' ? 'bankBClipGrid' : 'clipGrid'][place.layer]?.[place.column]?.id === clip.id ? place : null;
}
