// Specters in Mapping: put one (on a Look) on a GPU layer, keeping its
// warp, mask, blend and opacity, or add a new GPU layer for it; and read a
// Specter dragged from the Media Tray onto the canvas or a layer row.
import { hasShaderContent } from '$lib/types';
import { get } from 'svelte/store';
import { STAGE_SHADER_ID } from '$lib/forge/apparitionStage';
import { addToStage, stageable } from '$lib/apparition/stageEdit';
import { selectStageInstance } from '$lib/apparition/stageSelection';
import { project, recordDiscreteAction } from '$lib/stores/layers';
import { getShaderDef, layerTypeForShader } from '$lib/renderer/gpuShaderCatalog';
import { lookEffects, specterContent, type SpecterPayload } from './specters';

/** The Specter a drag carries, if it carries one. */
export function specterFromDrag(dataTransfer: DataTransfer | null): SpecterPayload | null {
  const raw = dataTransfer?.getData('application/x-ghost-media-source');
  if (!raw) return null;
  try {
    const payload = JSON.parse(raw);
    return hasShaderContent(payload?.type) && typeof payload.shaderId === 'string' && String(payload.id).startsWith('specter:')
      ? payload as SpecterPayload
      : null;
  } catch {
    return null;
  }
}

/** Whether a drag might carry a Specter (types only: data is hidden until drop). */
export function dragMayCarrySpecter(dataTransfer: DataTransfer | null): boolean {
  return !!dataTransfer?.types?.includes('application/x-ghost-media-source');
}

/** Swap a GPU Shader or Apparition 3D layer onto the Specter/Look. Only the content changes (and
 *  the effect stack, when the Look brings one). */
export function putSpecterOnLayer(layerId: string, payload: Pick<SpecterPayload, 'shaderId' | 'lookId' | 'params' | 'name'>): boolean {
  const layer = get(project).layers.find((l) => l.id === layerId);
  if (!layer || !hasShaderContent(layer.type) || !layer.gpuLayerContent) return false;
  // A 3D Specter only replaces an Apparition 3D layer's content, a 2D shader
  // only a GPU Shader layer's; otherwise the caller makes a layer of the right kind.
  if (layer.type !== layerTypeForShader(payload.shaderId)) return false;
  // A Stage is never replaced: an Apparition system joins it as a new
  // object; anything else (or a full Stage) goes on a layer of its own.
  if (layer.gpuLayerContent.shaderId === STAGE_SHADER_ID) {
    if (!stageable(payload.shaderId)) return false;
    const added = addToStage(layerId, payload.shaderId, { params: payload.params });
    if (added.id) selectStageInstance(layerId, added.id);
    return !!added.id;
  }
  const { content, look } = specterContent(payload.shaderId, payload.lookId, payload.params);
  // A layer still named after the Specter (and Look) it showed takes the new name.
  const was = layer.gpuLayerContent;
  const wasLabel = getShaderDef(was.shaderId)?.label;
  if (wasLabel && (layer.name === wasLabel || layer.name === `${wasLabel} · ${was.lookLabel}`)) {
    const label = getShaderDef(content.shaderId)?.label ?? layer.name;
    project.renameLayer(layerId, payload.params && payload.name ? payload.name : look ? `${label} · ${look.label}` : label);
  }
  project.updateGPULayerContent(layerId, {
    shaderId: content.shaderId, params: content.params, lookId: content.lookId, lookLabel: content.lookLabel,
  });
  const effects = lookEffects(look);
  if (effects.length) {
    for (const effect of [...layer.effects]) project.removeEffect(layerId, effect.id);
    for (const effect of effects) project.addEffect(layerId, effect.type, effect.params);
  }
  recordDiscreteAction();
  return true;
}

/** A new GPU layer on the Specter/Look, selected. Returns its id. */
export function addSpecterLayer(payload: Pick<SpecterPayload, 'shaderId' | 'lookId' | 'name' | 'params'>): string | null {
  project.addGPULayer(payload.name, payload.shaderId);
  const id = get(project).selectedLayerId ?? null;
  if (id) putSpecterOnLayer(id, payload);
  return id;
}

/** A Specter dropped on a layer row: a GPU row changes Specter (warp, masks
 *  and blend stay); any other row gets a new Specter layer right above it. */
export function dropSpecterOnLayerRow(targetId: string, dataTransfer: DataTransfer | null): boolean {
  const payload = specterFromDrag(dataTransfer);
  if (!payload) return false;
  if (putSpecterOnLayer(targetId, payload)) return true;
  const id = addSpecterLayer(payload);
  const order = get(project).layers;
  const from = order.findIndex((l) => l.id === id);
  const to = order.findIndex((l) => l.id === targetId);
  // Layers are listed top first: "above" is the index just before the target.
  if (from >= 0 && to >= 0 && from !== to - 1) project.reorderLayers(from, from < to ? to - 1 : to);
  return true;
}

/** Svelte action: dropping a Specter on the node adds it as a new layer. */
export function specterDropTarget(node: HTMLElement) {
  const over = (e: DragEvent) => {
    if (!dragMayCarrySpecter(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const drop = (e: DragEvent) => {
    const payload = specterFromDrag(e.dataTransfer);
    if (!payload) return;
    e.preventDefault();
    e.stopPropagation();
    addSpecterLayer(payload);
  };
  node.addEventListener('dragover', over);
  node.addEventListener('drop', drop);
  return {
    destroy() {
      node.removeEventListener('dragover', over);
      node.removeEventListener('drop', drop);
    },
  };
}
