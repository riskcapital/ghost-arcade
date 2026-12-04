import type { Layer } from '../types';
import { runAsOneStep } from '../stores/historyHooks';

const MEDIA_TARGET_LAYER_TYPES = new Set(['media', 'screen', 'group']);

/**
 * The layers a picked shader, video or image goes to: every selected layer
 * that takes media when several are selected (each gets its own copy, so
 * their settings stay separate), else the active layer.
 */
export function activeMediaTargetLayerIds(
  selectedLayerId: string | null | undefined,
  layers: readonly Layer[],
  selectedLayerIds: readonly string[] = [],
): string[] {
  const takesMedia = (id: string) => {
    const layer = layers.find((candidate) => candidate.id === id);
    return !!layer && MEDIA_TARGET_LAYER_TYPES.has(layer.type);
  };
  if (selectedLayerIds.length > 1) {
    const picked = new Set(selectedLayerIds);
    return layers.filter((layer) => picked.has(layer.id) && takesMedia(layer.id)).map((layer) => layer.id);
  }
  if (!selectedLayerId) return [];
  return takesMedia(selectedLayerId) ? [selectedLayerId] : [];
}

/**
 * Apply a pick to each target layer as ONE undo step, however many layers
 * it goes to (and whatever else each apply sets, such as render quality).
 * Every apply starts at once, so the edits all land inside the one step.
 */
export async function applyToMediaTargets(
  layerIds: readonly string[],
  apply: (layerId: string) => Promise<void> | void,
): Promise<void> {
  const pending = runAsOneStep(() => layerIds.map((layerId) => apply(layerId)));
  await Promise.all(pending);
}
