/**
 * Copies of layers that are their own: a pasted or duplicated Lines layer
 * gets new ids for its lines, so nothing that finds a line by its id (the
 * Timeline's line clips, step and order state, the selection) reaches the
 * original's line through the copy, or the copy's through the original.
 */
import { get } from 'svelte/store';
import type { Layer } from '../types';
import { project } from '../stores/layers';
import { generateUUID } from './uuid';

/** The layer with fresh ids for its lines (other layers unchanged). */
export function withOwnLineIds<T extends Pick<Layer, 'type' | 'linesContent'>>(layer: T): T {
  const content = layer.linesContent;
  if (layer.type !== 'lines' || !content?.elements?.length) return layer;
  const ids = new Map<string, string>();
  const elements = content.elements.map((element) => {
    const id = generateUUID();
    ids.set(element.id, id);
    return { ...element, id };
  });
  const selected = content.selectedElementId ? ids.get(content.selectedElementId) ?? null : content.selectedElementId;
  return { ...layer, linesContent: { ...content, elements, selectedElementId: selected } };
}

/** Duplicate a layer (project.duplicateLayer) and give the copy's lines
 *  their own ids. The copy is the layer duplicateLayer selects. */
export function duplicateLayerOwnLines(layerId: string | null | undefined): void {
  if (!layerId) return;
  const before = new Set(get(project).layers.map((layer) => layer.id));
  project.duplicateLayer(layerId);
  const made = get(project).layers.filter((layer) => !before.has(layer.id) && layer.type === 'lines');
  if (made.length === 0) return;
  const ids = new Set(made.map((layer) => layer.id));
  project.update((p) => ({ ...p, layers: p.layers.map((layer) => (ids.has(layer.id) ? withOwnLineIds(layer) : layer)) }));
}
