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
export const stageGizmoKind = writable<Record<string, 'object' | 'light' | 'camera'>>({});
/** Layer ID currently open in the full-screen 3D Stage Editor workspace, or null. */
export const stageEditorLayerId = writable<string | null>(null);
/** Initial tab when opening the full-screen 3D Editor ('stage' or 'creator'). */
export const stageEditorInitialMode = writable<'stage' | 'creator'>('stage');

export function openStageEditor(layerId: string, mode: 'stage' | 'creator' = 'stage'): void {
  stageEditorInitialMode.set(mode);
  stageEditorLayerId.set(layerId);
}

export function closeStageEditor(): void {
  stageEditorLayerId.set(null);
}

export function selectStageCamera(layerId: string): void {
  stageGizmoKind.update((map) => (map[layerId] === 'camera' ? map : { ...map, [layerId]: 'camera' }));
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

type Vec3 = [number, number, number];
type Mat3 = [number, number, number, number, number, number, number, number, number]; // column-major

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

function mul3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array(9).fill(0) as Mat3;
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) {
      for (let k = 0; k < 3; k++) out[c * 3 + r] += a[k * 3 + r] * b[c * 3 + k];
    }
  }
  return out;
}

/** Rotation matrix R_y(turn) * R_x(pitch) * R_z(roll), matching apparitionStage.ts verbatim. */
export function stageEulerToMat3(turnDeg: number, pitchDeg: number, rollDeg: number): Mat3 {
  const [sy, cy] = [Math.sin(rad(turnDeg)), Math.cos(rad(turnDeg))];
  const [sx, cx] = [Math.sin(rad(pitchDeg)), Math.cos(rad(pitchDeg))];
  const [sz, cz] = [Math.sin(rad(rollDeg)), Math.cos(rad(rollDeg))];
  const ry: Mat3 = [cy, 0, -sy, 0, 1, 0, sy, 0, cy];
  const rx: Mat3 = [1, 0, 0, 0, cx, sx, 0, -sx, cx];
  const rz: Mat3 = [cz, sz, 0, -sz, cz, 0, 0, 0, 1];
  return mul3(ry, mul3(rx, rz));
}

/** Decompose a proper rotation matrix back to (turn, pitch, roll) degrees for R_y * R_x * R_z. */
export function mat3ToStageEuler(m: Mat3): { turn: number; pitch: number; roll: number } {
  const sinPitch = clamp(-m[7], -1, 1);
  const pitch = Math.asin(sinPitch);
  const cosPitch = Math.cos(pitch);
  let turn: number;
  let roll: number;
  if (Math.abs(cosPitch) > 1e-4) {
    turn = Math.atan2(m[6], m[8]);
    roll = Math.atan2(m[1], m[4]);
  } else {
    roll = 0;
    turn = Math.atan2(-m[2], m[0]);
  }
  return {
    turn: round(wrapDeg(deg(turn)), 1),
    pitch: round(wrapDeg(deg(pitch)), 1),
    roll: round(wrapDeg(deg(roll)), 1),
  };
}

/** Rodrigues axis-angle rotation matrix (column-major). */
function axisAngleMat3(axis: Vec3, angleDeg: number): Mat3 {
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  if (len < 1e-6 || Math.abs(angleDeg) < 1e-6) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [x, y, z] = [axis[0] / len, axis[1] / len, axis[2] / len];
  const a = rad(angleDeg);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  // Column-major: col0, col1, col2
  return [
    t * x * x + c, t * x * y + s * z, t * x * z - s * y,
    t * x * y - s * z, t * y * y + c, t * y * z + s * x,
    t * x * z + s * y, t * y * z - s * x, t * z * z + c,
  ];
}

export interface CameraBasis {
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

/**
 * Rotate a Stage object in camera space so dragging right ALWAYS turns the
 * camera-facing side right, dragging down ALWAYS pitches it down, and dragging
 * clockwise ALWAYS rolls it clockwise — even after arbitrary prior turns.
 */
export function rotateStagePlaceInCameraSpace(
  start: { turn: number; pitch: number; roll: number },
  basis: CameraBasis,
  delta: { yawDeg?: number; pitchDeg?: number; rollDeg?: number },
): { turn: number; pitch: number; roll: number } {
  let r = stageEulerToMat3(start.turn, start.pitch, start.roll);
  if (delta.yawDeg) r = mul3(axisAngleMat3(basis.up, delta.yawDeg), r);
  if (delta.pitchDeg) r = mul3(axisAngleMat3(basis.right, delta.pitchDeg), r);
  // Clockwise on screen = positive angle around camera forward (into the screen).
  if (delta.rollDeg) r = mul3(axisAngleMat3(basis.forward, delta.rollDeg), r);
  return mat3ToStageEuler(r);
}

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

export interface StageCameraSnapshot {
  orbit: number;
  distance: number;
  height: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  roll: number;
  lens: number;
}

export function stageCameraSnapshot(p: Record<string, unknown> = {}): StageCameraSnapshot {
  const n = (v: unknown, fb: number, lo: number, hi: number) => {
    const x = Number(v ?? fb);
    return Number.isFinite(x) ? clamp(x, lo, hi) : fb;
  };
  return {
    orbit: n(p.orbit, 0.25, -Math.PI, Math.PI),
    distance: n(p.distance, 7.5, 2, 14),
    height: n(p.height, 1.1, -1, 5),
    targetX: n(p.cameraTargetX, 0, -8, 8),
    targetY: n(p.cameraTargetY, 1, -3, 6),
    targetZ: n(p.cameraTargetZ, 0, -8, 8),
    roll: n(p.cameraRoll, 0, -360, 360),
    lens: n(p.lens, 35, 18, 135),
  };
}

/** Move the Stage camera in camera-aligned space: X trucks right/left, Y pedestals up/down, Z dollies in/out. */
export function moveStageCameraInCameraSpace(
  start: StageCameraSnapshot,
  basis: CameraBasis,
  delta: { rightM?: number; upM?: number; dollyM?: number },
): Record<string, number> {
  const rx = delta.rightM ?? 0;
  const uy = delta.upM ?? 0;
  const dz = delta.dollyM ?? 0;
  const out: Record<string, number> = {};
  if (rx !== 0 || uy !== 0) {
    out.cameraTargetX = round(clamp(start.targetX + basis.right[0] * rx + basis.up[0] * uy, -8, 8));
    out.cameraTargetY = round(clamp(start.targetY + basis.right[1] * rx + basis.up[1] * uy, -3, 6));
    out.cameraTargetZ = round(clamp(start.targetZ + basis.right[2] * rx + basis.up[2] * uy, -8, 8));
  }
  if (dz !== 0) {
    out.distance = round(clamp(start.distance - dz, 2, 14));
  }
  return out;
}

/** Rotate the Stage camera smoothly: yaw orbits horizontally, pitch raises/lowers height, roll tilts horizon. */
export function rotateStageCamera(
  start: StageCameraSnapshot,
  delta: { yawRad?: number; elevM?: number; rollDeg?: number },
): Record<string, number> {
  const out: Record<string, number> = {};
  if (delta.yawRad) {
    const raw = start.orbit - delta.yawRad;
    const wrapped = ((((raw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    out.orbit = round(wrapped);
  }
  if (delta.elevM) {
    out.height = round(clamp(start.height + delta.elevM, -1, 5));
  }
  if (delta.rollDeg) {
    out.cameraRoll = round(wrapDeg(start.roll + delta.rollDeg), 1);
  }
  return out;
}

/** Zoom the Stage camera focal length (mm) smoothly via the Scale/Lens gizmo mode. */
export function zoomStageCameraLens(startLens: number, expFactor: number): Record<string, number> {
  return { lens: Math.round(clamp(startLens * expFactor, 18, 135)) };
}

export const DEFAULT_STAGE_CAMERA_RESET: Record<string, number> = {
  orbit: 0.25,
  distance: 7.5,
  height: 1.1,
  cameraTargetX: 0,
  cameraTargetY: 1,
  cameraTargetZ: 0,
  cameraRoll: 0,
  lens: 35,
};
