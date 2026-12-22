/**
 * Shared selection for Apparition Stage objects: keeps the Stage outliner
 * (StageObjects.svelte) and the on-canvas 3D transform gizmo
 * (Object3DTransformGizmo.svelte) pointing at the same object on each Stage.
 */
import { writable } from 'svelte/store';
import type { StageInstance, StagePlace } from '../forge/apparitionStage';
import type { StageLight } from '../forge/stageLighting';

/** Maps Stage layerId -> selected StageInstance.id (or null). */
export const stageSelection = writable<Record<string, string | null>>({});
/** Maps Stage layerId -> selected StageLight.id (or null). */
export const stageLightSelection = writable<Record<string, string | null>>({});
/** Which kind of Stage entity the 3D gizmo is currently driving per layer. */
export const stageGizmoKind = writable<Record<string, 'object' | 'light'>>({});
/** Layer ID currently open in the full-screen 3D Stage Editor workspace, or null. */
export const stageEditorLayerId = writable<string | null>(null);

export function openStageEditor(layerId: string): void {
  stageEditorLayerId.set(layerId);
}

export function closeStageEditor(): void {
  stageEditorLayerId.set(null);
}

export function selectStageInstance(layerId: string, instanceId: string | null): void {
  stageSelection.update((map) => (map[layerId] === instanceId ? map : { ...map, [layerId]: instanceId }));
  if (instanceId !== null) {
    stageGizmoKind.update((map) => (map[layerId] === 'object' ? map : { ...map, [layerId]: 'object' }));
  }
}

export function selectStageLight(layerId: string, lightId: string | null): void {
  stageLightSelection.update((map) => (map[layerId] === lightId ? map : { ...map, [layerId]: lightId }));
  stageGizmoKind.update((map) => {
    const next = lightId !== null ? 'light' : 'object';
    return map[layerId] === next ? map : { ...map, [layerId]: next };
  });
}

export function resolveStageLightSelection(
  list: readonly StageLight[],
  preferredId: string | null | undefined,
): StageLight | null {
  if (!list.length) return null;
  if (preferredId) {
    const exact = list.find((l) => l.id === preferredId);
    if (exact) return exact;
  }
  return list.find((l) => l.enabled) ?? list[0] ?? null;
}

/**
 * Pick which Stage object the canvas gizmo should drive:
 * the explicitly selected one when present, otherwise the first visible
 * readable object (falling back to the first readable object if all are hidden).
 */
export function resolveStageSelection(
  list: readonly StageInstance[],
  preferredId: string | null | undefined,
): StageInstance | null {
  if (!list.length) return null;
  if (preferredId) {
    const exact = list.find((s) => s.id === preferredId && !s.broken);
    if (exact) return exact;
  }
  return list.find((s) => !s.hidden && !s.broken) ?? list.find((s) => !s.broken) ?? null;
}

export const STAGE_POS_MIN = -8;
export const STAGE_POS_MAX = 8;
export const STAGE_SCALE_MIN = 0.15;
export const STAGE_SCALE_MAX = 4;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wrapDeg = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const round = (v: number, digits = 3) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

/** Clamp & normalize a StagePlace patch coming from the 3D gizmo. */
export function clampStagePlacePatch(
  current: StagePlace,
  updates: {
    positionX?: number;
    positionY?: number;
    positionZ?: number;
    rotationX?: number;
    rotationY?: number;
    rotationZ?: number;
    scaleUniform?: number;
  },
): Partial<StagePlace> {
  const patch: Partial<StagePlace> = {};
  if (updates.positionX !== undefined || updates.positionY !== undefined || updates.positionZ !== undefined) {
    patch.position = [
      round(clamp(updates.positionX ?? current.position[0], STAGE_POS_MIN, STAGE_POS_MAX)),
      round(clamp(updates.positionY ?? current.position[1], STAGE_POS_MIN, STAGE_POS_MAX)),
      round(clamp(updates.positionZ ?? current.position[2], STAGE_POS_MIN, STAGE_POS_MAX)),
    ];
  }
  if (updates.rotationY !== undefined) patch.turn = round(wrapDeg(updates.rotationY), 1);
  if (updates.rotationX !== undefined) patch.pitch = round(wrapDeg(updates.rotationX), 1);
  if (updates.rotationZ !== undefined) patch.roll = round(wrapDeg(updates.rotationZ), 1);
  if (updates.scaleUniform !== undefined) patch.scale = round(clamp(updates.scaleUniform, STAGE_SCALE_MIN, STAGE_SCALE_MAX));
  return patch;
}
