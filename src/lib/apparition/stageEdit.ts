/**
 * Edits to an Apparition Stage layer's objects, as one undoable step each.
 * Every edit migrates a legacy stage into instance records first
 * (forge/apparitionStage.ts), and re-checks the layer at commit time.
 */
import { get } from 'svelte/store';
import { project, recordDiscreteAction } from '$lib/stores/layers';
import {
  BUILT_INS,
  DEFAULT_SLOTS,
  STAGE_SHADER_ID,
  cannotAdd,
  stageInstances,
  uniqueInstanceId,
  writeInstances,
  type StageInstance,
} from '$lib/forge/apparitionStage';

export function stageLayer(layerId: string) {
  const layer = get(project).layers.find((l) => l.id === layerId);
  return layer?.gpuLayerContent?.shaderId === STAGE_SHADER_ID ? layer : undefined;
}

export function instancesOf(layerId: string): StageInstance[] {
  return stageInstances((stageLayer(layerId)?.gpuLayerContent?.params ?? {}) as Record<string, unknown>);
}

/** Can `system` be shown by a Stage at all (built-in or a library bundle)? */
export function stageable(system: string) {
  return Object.hasOwn(BUILT_INS, system) || system.startsWith('apparition:');
}

/** Replace the layer's records (one history step). False if the layer is no longer a Stage. */
export function commitInstances(layerId: string, list: StageInstance[]): boolean {
  if (!stageLayer(layerId)) return false;
  project.updateGPULayerParams(layerId, writeInstances(list));
  recordDiscreteAction();
  return true;
}

/** A free spot: the first default slot position no object stands on. */
export function freeSpot(list: StageInstance[]): [number, number, number] {
  for (const [, x, z] of DEFAULT_SLOTS) {
    if (!list.some((s) => Math.hypot(s.place.position[0] - x, s.place.position[2] - z) < 0.8)) return [x, 0, z];
  }
  return [list.length * 1.2 - 2, 0, 1.2];
}

/** Append an object to a Stage. Never replaces one. */
export function addToStage(
  layerId: string,
  system: string,
  options: { params?: Record<string, unknown>; label?: string } = {},
): { id?: string; reason?: string } {
  if (!stageLayer(layerId)) return { reason: 'The destination is no longer a Stage' };
  if (!stageable(system)) return { reason: 'Only Apparition systems can join a Stage' };
  const list = instancesOf(layerId);
  const why = cannotAdd(list, system);
  if (why) return { reason: why };
  const inst: StageInstance = {
    id: uniqueInstanceId(list),
    system,
    params: options.params ? JSON.parse(JSON.stringify(options.params)) : {},
    place: { position: freeSpot(list), turn: 0, scale: 1 },
    ...(options.label ? { label: options.label } : {}),
  };
  return commitInstances(layerId, [...list, inst]) ? { id: inst.id } : { reason: 'The Stage changed' };
}

/** Point one object at a new system (Update object from Studio). Placement and params stay. */
export function retargetInstance(layerId: string, id: string, expected: string, system: string): boolean {
  const list = instancesOf(layerId);
  const inst = list.find((s) => s.id === id);
  if (!inst || inst.system !== expected) return false;
  inst.system = system;
  return commitInstances(layerId, list);
}
