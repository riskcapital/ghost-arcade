/**
 * Apparition Stage: several Apparition systems in one layer, in one 3D
 * space, sharing one camera, one depth buffer, the shadow maps, the haze and
 * the shared fluid (docs/APPARITION.md). It is a GPU layer of its own
 * (`apparition-stage`), so every saved single-system layer opens exactly as
 * before.
 *
 * A stage is a list of systems, each with its own params and a placement
 * (`place`: position, turn, scale). The scene is built from each system's
 * own scene description: their producers are placed (the core applies the
 * placement to the kinetic meshes and their lamps), their lights are placed
 * and merged, and the stage's camera rig frames them all. Built-in systems
 * now; `.apparition` bundles go through the same path (`apparition:<id>`),
 * and Apparition Studio can author `systems` directly later.
 *
 * The first volume defines the local frame. Additional gyroid-glass
 * cores share the render passes. Only the first liquid solver is supported.
 */
import type { GpuShaderDef, ParamControl } from '$lib/renderer/gpuShaderTypes';
import { deriveDefaults } from '$lib/renderer/gpuShaderTypes';
import type { LiveEmitterSet } from '../control/liveEmitters';
import { isInk } from './inkIds';
import { APPARITION_CATEGORY } from './apparition';
import { apparitionControls, apparitionFinish, apparitionOptics } from './apparitionLook';
import { getApparitionSystem } from '../apparition/registry';
import { apparitionParams } from '../apparition/scene';
import { millParams } from './moltingMill';
import { loomParams } from './cathedralLoom';
import { orreryParams } from './chronoOrrery';
import { opticalLensParams } from './opticalLens';
import { eternalBloomParams } from './eternalBloom';
import { lumenFloraParams } from './lumenFlora';
import { floraParams } from './obsidianFlora';
import { tectonicParams } from './fractureEngine';
import {
  MAX_STAGE_AREAS,
  MAX_STAGE_SPOTS,
  stageAtmosphereOf,
  stageCameraModeOf,
  stageEnvironmentOf,
  stageLightingModeOf,
  stageLightsOf,
} from './stageLighting';

export const STAGE_SHADER_ID = 'apparition-stage';
export const STAGE_SLOTS = 4;
export const STAGE_MAX_OBJECTS = 8;

/** Built-in Specters that can be placed multiple independent times on the same Stage. */
const MULTI_INSTANCE_BUILT_INS = new Set(['forge-lens']);

type Vec3 = [number, number, number];
type Scene = { forge: Record<string, any> };

export const BUILT_INS: Record<
  string,
  { label: string; scene: (values: Record<string, unknown>, live?: LiveEmitterSet | null) => Scene }
> = {
  'forge-mill': { label: 'Molting Mill', scene: (v) => millParams(v) as Scene },
  'forge-loom': { label: 'Cathedral Loom', scene: (v, l) => loomParams(v, l) as Scene },
  'forge-orrery': { label: 'Chrono Orrery', scene: (v, l) => orreryParams(v, l) as Scene },
  'forge-lens': { label: 'Optical Lens', scene: (v, l) => opticalLensParams(v, l, undefined, { inStage: true }) as Scene },
  'forge-eternal-bloom': { label: 'Eternal Bloom', scene: (v, l) => eternalBloomParams(v, l) as Scene },
  'forge-lumen-flora': { label: 'Lumen Flora', scene: (v, l) => lumenFloraParams(v, l) as Scene },
  'forge-bloom': { label: 'Obsidian Flora', scene: (v, l) => floraParams(v, l) as Scene },
  'forge-tectonic': { label: 'Fracture Engine', scene: (v, l) => tectonicParams(v, l) as Scene },
};

/** Kinds the core places (their meshes and lamp follow `place`). */
const PLACED_KINDS = new Set(['mill', 'loom', 'orrery', 'flora', 'tectonic', 'apparition', 'cloth']);

export interface StagePlace {
  position: Vec3;
  /** Degrees about Y (yaw). */
  turn: number;
  scale: number;
  /** Degrees about X, then Z (applied after `turn`, as the core does). */
  pitch?: number;
  roll?: number;
}
export interface StageSystem {
  /** Stable slot identity so hiding/reordering duplicate systems preserves glass caches & clocks. */
  id?: string;
  system: string;
  params?: Record<string, unknown>;
  place: StagePlace;
}

/**
 * One object on a Stage: the ordered `systems` records a Stage layer stores
 * once it has been edited (or created) through the Stage outliner or Studio.
 * Old layers keep their flat `stageN*` keys; they read the same way and are
 * migrated into records on the first structural edit (migrateStage).
 */
export interface StageInstance extends StageSystem {
  id: string;
  label?: string;
  hidden?: boolean;
  /**
   * The legacy slot this object came from. Its position, turn and scale stay
   * on the slot's keys (`stageNX` …) so saved automation keeps driving it, and
   * the outliner edits those keys: one store, never two.
   */
  slot?: number;
  /** Set when the record could not be read; kept so nothing is silently lost. */
  broken?: string;
}

const slider = (
  group: string,
  key: string,
  label: string,
  min: number,
  max: number,
  value: number,
  step = 0.01,
): ParamControl => ({ kind: 'slider', group, key, label, min, max, step, default: value });

const SYSTEM_OPTIONS = [
  { value: '', label: 'Empty' },
  ...Object.entries(BUILT_INS).map(([value, s]) => ({ value, label: s.label })),
];
export const DEFAULT_SLOTS: [string, number, number][] = [
  ['forge-orrery', 0, 0],
  ['forge-tectonic', 2.2, -0.4],
  ['', -2.2, -0.4],
  ['', 0, -2.4],
];

function slotControls(i: number): ParamControl[] {
  const group = `System ${i + 1}`;
  const [system, x, z] = DEFAULT_SLOTS[i];
  const shown = { [`stage${i}System`]: Object.keys(BUILT_INS) };
  return [
    { kind: 'select', group, key: `stage${i}System`, label: 'System', default: system, options: SYSTEM_OPTIONS },
    { ...slider(group, `stage${i}X`, 'Position X', -5, 5, x), showWhen: shown },
    { ...slider(group, `stage${i}Y`, 'Position Y', -5, 5, 0), showWhen: shown },
    { ...slider(group, `stage${i}Z`, 'Position Z', -5, 5, z), showWhen: shown },
    { ...slider(group, `stage${i}Turn`, 'Turn (°)', -180, 180, 0, 1), showWhen: shown },
    { ...slider(group, `stage${i}Scale`, 'Scale', 0.25, 2, 1), showWhen: shown },
  ];
}

const RIGS = [
  { value: 'orbit', label: 'Orbit' },
  { value: 'dolly', label: 'Spline dolly' },
  { value: 'look', label: 'Follow the lamp' },
  { value: 'handheld', label: 'Handheld' },
];

export const stageControls: ParamControl[] = [
  ...Array.from({ length: STAGE_SLOTS }, (_, i) => slotControls(i)).flat(),
  {
    kind: 'select', group: 'Performance', key: 'secondaryGlass', label: 'Secondary glass resolution',
    default: 'full', options: [
      { value: 'full', label: '100%' }, { value: 'medium', label: '75%' },
      { value: 'low', label: '50%' }, { value: 'auto', label: 'Auto' },
    ],
  },
  {
    kind: 'select', group: 'Camera', key: 'stageCameraMode', label: 'Camera mode',
    default: 'single', options: [
      { value: 'single', label: 'Single camera' },
      { value: 'switcher', label: '4-angle switcher' },
    ],
  },
  { kind: 'select', group: 'Camera', key: 'rig', label: 'Camera rig', default: 'orbit', options: RIGS },
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.1),
  slider('Camera', 'orbit', 'Orbit', -3.14, 3.14, 0.25),
  slider('Camera', 'distance', 'Distance (m)', 2, 14, 7.5),
  slider('Camera', 'height', 'Height (m)', -1, 5, 1.1),
  slider('Camera', 'cameraTargetX', 'Look X (m)', -8, 8, 0),
  slider('Camera', 'cameraTargetY', 'Look Y (m)', -3, 6, 1),
  slider('Camera', 'cameraTargetZ', 'Look Z (m)', -8, 8, 0),
  slider('Camera', 'lens', 'Lens', 18, 135, 35, 1),
  slider('Camera', 'sensorWidth', 'Sensor width (mm)', 12, 70, 36, 1),
  slider('Camera', 'aperture', 'Aperture (f-stop)', 0.7, 16, 4, 0.1),
  { kind: 'toggle', group: 'Camera', key: 'rackFocus', label: 'Auto focus', default: true },
  { ...slider('Camera', 'focusDistance', 'Manual focus (m)', 0.4, 24, 7.5, 0.05), showWhen: { rackFocus: false } },
  slider('Camera', 'maxCoc', 'Bokeh blur (px)', 0, 48, 16, 1),
  slider('Camera', 'catsEye', "Cat's-eye bokeh", 0, 1, 0, 0.02),
  slider('Camera', 'shutter', 'Motion blur', 0, 1, 0, 0.02),
  slider('Camera', 'dispersion', 'Lens dispersion', 0, 0.03, 0.002, 0.001),
  slider('Camera', 'vignette', 'Vignette', 0, 1.5, 0.25, 0.02),
  slider('Camera', 'streak', 'Anamorphic streak', 0, 1, 0, 0.02),
  slider('Camera', 'halation', 'Film halation', 0, 1.5, 0, 0.02),
  slider('Camera', 'starburst', 'Starburst', 0, 1.5, 0, 0.02),
  { ...slider('Camera', 'handheld', 'Handheld amount', 0, 1, 0.35), showWhen: { rig: 'handheld' } },
  { ...slider('Camera', 'dollyPeriod', 'Dolly period (s)', 4, 120, 24, 1), showWhen: { rig: 'dolly' } },
  // The 4-camera switcher: only active when Camera mode = 4-angle switcher.
  { ...slider('Camera', 'cameraAngle', 'Camera angle', 0, 3, 0), showWhen: { stageCameraMode: 'switcher' } },
  slider('Camera', 'exposure', 'Exposure', 0.1, 3, 1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.6, 0.04),
  ...apparitionControls.filter((c) => c.key !== 'halation' && c.key !== 'starburst'),
];

export const stageDef: GpuShaderDef = {
  id: STAGE_SHADER_ID,
  label: 'Apparition Stage',
  description:
    'Several Apparition systems in one 3D space: one camera rig, shared light, shadows, haze and smoke. Place up to four systems and cut between camera angles.',
  category: APPARITION_CATEGORY,
  paramSchema: stageControls,
  defaultParams: deriveDefaults(stageControls),
  needsSource: false,
  nativeOnly: true,
  create: () => {
    throw new Error('Apparition Stage is drawn by the native Apparition engine');
  },
};

const num = (v: unknown, fallback: number, lo = -1e6, hi = 1e6) => {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

function supported(id: string, draft?: string) {
  return (!!draft && draft === id) || Object.hasOwn(BUILT_INS, id) || !!getApparitionSystem(id)?.bundle;
}

const SLOT_AXES = ['X', 'Y', 'Z', 'Turn', 'Scale'] as const;

function slotPlace(p: Record<string, unknown>, i: number): StagePlace {
  const [, x, z] = DEFAULT_SLOTS[i];
  return {
    position: [num(p[`stage${i}X`], x), num(p[`stage${i}Y`], 0), num(p[`stage${i}Z`], z)],
    turn: num(p[`stage${i}Turn`], 0),
    scale: num(p[`stage${i}Scale`], 1, 0.25, 2),
  };
}

function readPlace(v: unknown): StagePlace | null {
  const place = v as Partial<StagePlace> | null;
  const position = place?.position;
  if (!Array.isArray(position) || position.length !== 3 || !position.every((c) => Number.isFinite(Number(c))))
    return null;
  const angle = (a: unknown) => num(a, 0, -720, 720);
  return {
    position: position.map((c) => num(c, 0, -50, 50)) as Vec3,
    turn: angle(place?.turn),
    scale: num(place?.scale, 1, 0.05, 20),
    ...(place?.pitch ? { pitch: angle(place.pitch) } : {}),
    ...(place?.roll ? { roll: angle(place.roll) } : {}),
  };
}

/**
 * Every object a stage layer holds, in order, hidden and unreadable ones
 * included (for the outliner). From `systems` records when present,
 * otherwise from the legacy slot keys.
 */
export function stageInstances(p: Record<string, unknown> = {}): StageInstance[] {
  if (Array.isArray(p.systems)) {
    const seen = new Set<string>();
    return (p.systems as unknown[]).map((raw, idx) => {
      const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StageInstance>;
      let id = typeof r.id === 'string' && r.id ? r.id : `sys-${idx}`;
      while (seen.has(id)) id += '-copy';
      seen.add(id);
      const slot = Number.isInteger(r.slot) && r.slot! >= 0 && r.slot! < STAGE_SLOTS ? r.slot : undefined;
      const place = slot !== undefined ? { ...slotPlace(p, slot), pitch: r.place?.pitch, roll: r.place?.roll } : readPlace(r.place);
      const system = typeof r.system === 'string' ? r.system : '';
      const inst: StageInstance = {
        id,
        system,
        params: r.params && typeof r.params === 'object' ? r.params : {},
        place: place ?? { position: [0, 0, 0], turn: 0, scale: 1 },
        ...(r.label ? { label: String(r.label).slice(0, 60) } : {}),
        ...(r.hidden ? { hidden: true } : {}),
        ...(slot !== undefined ? { slot } : {}),
      };
      if (!system) inst.broken = 'No system named';
      else if (!place) inst.broken = 'Unreadable placement';
      return inst;
    });
  }
  const out: StageInstance[] = [];
  for (let i = 0; i < STAGE_SLOTS; i++) {
    const system = String(p[`stage${i}System`] ?? DEFAULT_SLOTS[i][0]);
    if (!system) continue;
    out.push({
      id: `slot-${i}`,
      system,
      params: (p[`stage${i}Params`] as Record<string, unknown>) ?? {},
      place: slotPlace(p, i),
      slot: i,
      ...(p[`stage${i}Hidden`] ? { hidden: true } : {}),
    });
  }
  return out;
}

/**
 * The params update that turns a legacy stage into instance records. The
 * slot keys stay as they are (automation and recovery); records point at
 * them through `slot`. Already-migrated stages return null.
 */
export function migrateStage(p: Record<string, unknown> = {}): { systems: StageInstance[] } | null {
  if (Array.isArray(p.systems)) return null;
  return { systems: stageInstances(p) };
}

/** Params update writing `place` for an instance: to its slot keys when slot-bound. */
export function placeUpdate(p: Record<string, unknown>, id: string, place: Partial<StagePlace>): Record<string, unknown> {
  const list = stageInstances(p);
  const inst = list.find((s) => s.id === id);
  if (!inst) return {};
  const next = { ...inst.place, ...place };
  const update: Record<string, unknown> = {};
  if (inst.slot !== undefined) {
    const i = inst.slot;
    const values = [next.position[0], next.position[1], next.position[2], next.turn, next.scale];
    SLOT_AXES.forEach((axis, k) => (update[`stage${i}${axis}`] = values[k]));
  }
  update.systems = list.map((s) =>
    s.id === id
      ? { ...strip(s), place: s.slot !== undefined ? { pitch: next.pitch ?? 0, roll: next.roll ?? 0 } : next }
      : strip(s),
  );
  return update;
}

/** A record as stored: slot-bound places keep only what the slot keys cannot hold. */
function strip(s: StageInstance): Record<string, unknown> {
  const { broken: _broken, ...rest } = s;
  if (s.slot === undefined) return rest;
  return { ...rest, place: { pitch: s.place.pitch ?? 0, roll: s.place.roll ?? 0 } };
}

/** Params update replacing the records (outliner add, reorder, delete, rename …). */
export function writeInstances(list: StageInstance[]): { systems: Record<string, unknown>[] } {
  return { systems: list.map(strip) };
}

export function uniqueInstanceId(list: { id: string }[], base = 'obj'): string {
  const taken = new Set(list.map((s) => s.id));
  for (let n = list.length + 1; ; n++) {
    const id = `${base}-${n.toString(36)}`;
    if (!taken.has(id)) return id;
  }
}

/** Duplicate an object next to the original, with its own copy of every setting. */
export function duplicateInstance(list: StageInstance[], id: string): StageInstance[] | null {
  const i = list.findIndex((s) => s.id === id);
  if (i < 0 || list.length >= STAGE_MAX_OBJECTS) return null;
  const src = list[i];
  const x = src.place.position[0];
  const copy: StageInstance = {
    ...(JSON.parse(JSON.stringify(src)) as StageInstance),
    id: uniqueInstanceId(list),
    label: (src.label ?? '') ? `${src.label} copy` : undefined,
    place: { ...src.place, position: [x + (x > 3.5 ? -1.5 : 1.5), src.place.position[1], src.place.position[2]] },
  };
  delete copy.slot;
  delete copy.broken;
  if (!copy.label) delete copy.label;
  return [...list.slice(0, i + 1), copy, ...list.slice(i + 1)];
}

/** Why an object cannot join this stage, or null. */
export function cannotAdd(list: StageInstance[], system: string): string | null {
  if (list.length >= STAGE_MAX_OBJECTS) return `This Stage already holds ${STAGE_MAX_OBJECTS} objects`;
  if (isInk(system) || getApparitionSystem(system)?.bundle?.manifest.stage.inkPlate)
    return 'Ink worlds fill the frame. Add one as its own layer.';
  if (system === STAGE_SHADER_ID) return 'A Stage cannot hold another Stage';
  if (Object.hasOwn(BUILT_INS, system) && !MULTI_INSTANCE_BUILT_INS.has(system) && list.some((s) => s.system === system))
    return `${BUILT_INS[system].label} runs once per Stage; duplicate a Studio system instead`;
  return null;
}

/** The systems a stage layer renders, in order (visible, readable, supported). */
export function stageSystems(p: Record<string, unknown>, draft?: string): StageSystem[] {
  const list = stageInstances(p);
  // Solo (outliner): show one object without touching anyone's visibility.
  const solo = typeof p.stageSolo === 'string' && list.some((s) => s.id === p.stageSolo) ? p.stageSolo : null;
  return list
    .filter((s) => (solo ? s.id === solo : !s.hidden) && !s.broken && supported(s.system, draft))
    .slice(0, STAGE_MAX_OBJECTS);
}

// ── Transforms: uniform-scale similarity, rotation applied Y, X, Z ──────
type Mat3 = [number, number, number, number, number, number, number, number, number]; // column-major
const rad = (d: number) => (d * Math.PI) / 180;
function rotation(place: StagePlace): Mat3 {
  const [sy, cy] = [Math.sin(rad(place.turn)), Math.cos(rad(place.turn))];
  const [sx, cx] = [Math.sin(rad(place.pitch ?? 0)), Math.cos(rad(place.pitch ?? 0))];
  const [sz, cz] = [Math.sin(rad(place.roll ?? 0)), Math.cos(rad(place.roll ?? 0))];
  const ry: Mat3 = [cy, 0, -sy, 0, 1, 0, sy, 0, cy];
  const rx: Mat3 = [1, 0, 0, 0, cx, sx, 0, -sx, cx];
  const rz: Mat3 = [cz, sz, 0, -sz, cz, 0, 0, 0, 1];
  return mul3(ry, mul3(rx, rz));
}
function mul3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array(9).fill(0) as Mat3;
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) out[c * 3 + r] += a[k * 3 + r] * b[c * 3 + k];
  return out;
}
const apply3 = (m: Mat3, v: Vec3): Vec3 => [0, 1, 2].map((r) => m[r] * v[0] + m[3 + r] * v[1] + m[6 + r] * v[2]) as Vec3;
const transpose3 = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-6 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
};
const wrapDeg = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/**
 * When the stage renders in a pitched/rolled volume owner's local frame, the
 * render core still builds `look_at(eye_local, target_local, [0, 1, 0])`.
 * Adding this roll (degrees) cancels the tilt of `[0, 1, 0]` so every sibling
 * stays locked in world orientation while only the owner rotates.
 */
function frameCompensatingRollDeg(toLocalRot: Mat3, eyeWorld: Vec3, targetWorld: Vec3): number {
  const fW = norm3(sub3(targetWorld, eyeWorld));
  const sW = norm3(cross3(fW, [0, 1, 0]));
  if (Math.hypot(sW[0], sW[1], sW[2]) < 1e-5) return 0;
  const fL = apply3(toLocalRot, fW);
  const sWant = apply3(toLocalRot, sW);
  const s0 = norm3(cross3(fL, [0, 1, 0]));
  if (Math.hypot(s0[0], s0[1], s0[2]) < 1e-5) return 0;
  const u0 = cross3(s0, fL);
  return (Math.atan2(dot3(sWant, u0), dot3(sWant, s0)) * 180) / Math.PI;
}

/** A similarity transform: world = position + scale · R · local. */
interface Similarity {
  r: Mat3;
  s: number;
  t: Vec3;
}
const fromPlace = (place: StagePlace): Similarity => ({ r: rotation(place), s: place.scale, t: place.position });
const IDENT: Similarity = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], s: 1, t: [0, 0, 0] };
const point = (m: Similarity, v: Vec3): Vec3 => apply3(m.r, v).map((c, i) => m.t[i] + m.s * c) as Vec3;
const invert = (m: Similarity): Similarity => {
  const r = transpose3(m.r);
  return { r, s: 1 / m.s, t: apply3(r, m.t).map((c) => -c / m.s) as Vec3 };
};
const compose = (a: Similarity, b: Similarity): Similarity => ({ r: mul3(a.r, b.r), s: a.s * b.s, t: point(a, b.t) });
/** Column-major 4x4, as the core's `place.matrix` reads it. */
const matrix4 = (m: Similarity): number[] => [
  ...m.r.slice(0, 3).map((c) => c * m.s), 0,
  ...m.r.slice(3, 6).map((c) => c * m.s), 0,
  ...m.r.slice(6, 9).map((c) => c * m.s), 0,
  ...m.t, 1,
].map((x) => Math.round(x * 1e6) / 1e6);

function placePoint(place: StagePlace, v: Vec3): Vec3 {
  return point(fromPlace(place), v);
}

/** The forge scene for a stage layer. */
export function stageParams(
  values?: Record<string, unknown> | null,
  live?: LiveEmitterSet | null,
  draft?: { id: string; scene: Scene },
): Scene {
  const p = values ?? {};
  const systems = stageSystems(p, draft?.id);
  const lightingMode = stageLightingModeOf(p);
  const storedStageLights = stageLightsOf(p);
  const stageSoloLight =
    typeof p.stageLightSolo === 'string' && storedStageLights.some((l) => l.id === p.stageLightSolo)
      ? p.stageLightSolo
      : null;
  const activeStageLights =
    lightingMode === 'specters'
      ? []
      : storedStageLights.filter((l) => (stageSoloLight ? l.id === stageSoloLight : l.enabled));
  const includeSpecterLights = lightingMode !== 'stage';
  const stageEnv = stageEnvironmentOf(p);
  const stageAtmos = stageAtmosphereOf(p);

  const lights: Record<string, any>[] = [];
  const areaLights: Record<string, any>[] = [];
  const producers: Record<string, any>[] = [];
  let first: Record<string, any> | null = null;
  const cores = new Map<string, number>();
  const kinds = new Set<string>();
  const entries = systems.map((s) => {
    const bundle = getApparitionSystem(s.system)?.bundle;
    const scene =
      draft && draft.id === s.system
        ? draft.scene.forge
        : bundle
          ? (apparitionParams(bundle, s.params, live).forge as Scene['forge'])
          : BUILT_INS[s.system].scene(s.params ?? {}, live).forge;
    return { s, scene, own: scene.producers as Record<string, any>[] };
  });
  // Render in the volume's local frame. Inverting its similarity transform
  // on the camera and every sibling keeps the voxel cache and mesh roots
  // aligned, so moving the owner never rebuilds the field. Only the primary
  // matter volume can simulate a pour. Preserve the stage's camera and light
  // order even if the user adds liquid after a glass rig.
  const pour = entries.flatMap((e) => e.own).find((q) => q.kind === 'matter' && Array.isArray(q.nozzle));
  const ownerPlace = entries.find((e) => e.own.some((q) => (pour ? q === pour : q.kind === 'matter')))?.s.place;
  const toLocal = ownerPlace ? invert(fromPlace(ownerPlace)) : IDENT;
  const local = (v: Vec3): Vec3 => point(toLocal, v);
  const ownerScale = ownerPlace?.scale ?? 1;

  // Stage-owned lights come first (transforming world -> volume-local frame)
  // so every Specter in the Stage is lit by one cohesive cinematography rig.
  for (const l of activeStageLights) {
    if (l.kind === 'spot') {
      if (lights.length >= MAX_STAGE_SPOTS) continue;
      lights.push({
        position: local(l.position),
        target: local(l.target),
        intensity: l.intensity,
        ...(l.kelvin !== undefined ? { kelvin: l.kelvin } : {}),
        ...(l.gel && l.gel !== 'none' ? { gel: l.gel } : {}),
        ...(l.color ? { color: l.color } : {}),
        angle: l.angle ?? 0.45,
        innerAngle: l.innerAngle ?? 0.2,
        softness: l.softness ?? 1.4,
        shadow: l.shadow !== false,
        ...(l.iesProfile && l.iesProfile !== 'uniform' ? { iesProfile: l.iesProfile } : {}),
        ...(l.frost ? { frost: l.frost } : {}),
        ...(l.iris !== undefined && l.iris < 0.999 ? { iris: l.iris } : {}),
        ...(l.barnDoors?.some((b) => b > 0) ? { barnDoors: l.barnDoors } : {}),
        ...(l.procGobo
          ? {
              procGobo: l.procGobo,
              goboScale: l.goboScale ?? 1,
              goboSpeed: l.goboSpeed ?? 0.35,
              goboBlur: l.goboBlur ?? 0,
              goboAmount: l.goboAmount ?? 0.85,
            }
          : {}),
      });
    } else {
      if (areaLights.length >= MAX_STAGE_AREAS) continue;
      areaLights.push({
        kind: l.kind,
        position: local(l.position),
        target: local(l.target),
        roll: l.roll ?? 0,
        ...(l.width !== undefined ? { width: l.width / ownerScale } : {}),
        ...(l.height !== undefined ? { height: l.height / ownerScale } : {}),
        ...(l.radius !== undefined ? { radius: l.radius / ownerScale } : {}),
        intensity: l.intensity,
        ...(l.kelvin !== undefined ? { kelvin: l.kelvin } : {}),
        ...(l.gel && l.gel !== 'none' ? { gel: l.gel } : {}),
        ...(l.color ? { color: l.color } : {}),
        twoSided: l.twoSided ?? l.kind === 'tube',
        softFalloff: l.softFalloff ?? 0.3,
        visible: l.visible ?? 0,
      });
    }
  }

  for (const { s, scene, own } of entries) {
    first ??= scene;
    const m = compose(toLocal, fromPlace(s.place));
    // The plain fields stay for older cores; `matrix` carries pitch and roll.
    const placed = {
      position: m.t,
      rotationY: s.place.turn - (ownerPlace?.turn ?? 0),
      scale: m.s,
      matrix: matrix4(m),
    };
    // When Stage Rig mode owns lighting, point heroLight past MAX_LIGHTS so a
    // built-in Specter's internal lamp never hijacks Stage Light #0.
    const hero = includeSpecterLights ? lights.length : 99;
    if (includeSpecterLights) {
      for (const l of (scene.lights as Record<string, any>[]) ?? []) {
        lights.push({ ...l, position: point(m, l.position), target: point(m, l.target ?? [0, 1, 0]) });
      }
      for (const a of (scene.areaLights as Record<string, any>[]) ?? []) {
        if (areaLights.length >= MAX_STAGE_AREAS) break;
        areaLights.push({
          ...a,
          position: point(m, a.position ?? [0, 3, 2]),
          target: point(m, a.target ?? [0, 1, 0]),
          ...(typeof a.width === 'number' ? { width: a.width * m.s } : {}),
          ...(typeof a.height === 'number' ? { height: a.height * m.s } : {}),
          ...(typeof a.radius === 'number' ? { radius: a.radius * m.s } : {}),
        });
      }
    }
    let localCoreIdx = 0;
    for (const q of own) {
      if (q.kind === 'matter') {
        if ((pour ? q !== pour : cores.size > 0) && q.preset !== 'gyroid-glass') continue;
        const occurrence = cores.get(s.system) ?? 0;
        cores.set(s.system, occurrence + 1);
        const coreId = s.id ? (localCoreIdx === 0 ? `${s.id}` : `${s.id}:${localCoreIdx}`) : String(occurrence);
        localCoreIdx++;
        // Preserve a Specter's internal lens offset/rotation when composed onto a Stage!
        let itemPlaced = placed;
        if (q.place && typeof q.place === 'object') {
          const inner: StagePlace = {
            position: Array.isArray(q.place.position) ? (q.place.position as Vec3) : [0, 0, 0],
            turn: Number(q.place.rotationY ?? q.place.turn ?? 0),
            scale: Number(q.place.scale ?? 1),
            pitch: Number(q.place.pitch ?? 0),
            roll: Number(q.place.roll ?? 0),
          };
          const combined = compose(m, fromPlace(inner));
          itemPlaced = {
            position: combined.t,
            rotationY: s.place.turn + inner.turn - (ownerPlace?.turn ?? 0),
            scale: combined.s,
            matrix: matrix4(combined),
          };
        }
        const core = { ...q, stageCore: `${s.system}#${coreId}`, place: itemPlaced };
        if (q === pour) producers.unshift(core);
        else producers.push(core);
      } else if (q.kind === 'mercurial') {
        // A world must not take over the shared stage camera.
        producers.push({ ...q, stageCamera: true });
      } else if (PLACED_KINDS.has(q.kind)) {
        if (q.kind !== 'apparition' && q.kind !== 'cloth' && kinds.has(q.kind)) continue;
        kinds.add(q.kind);
        producers.push({ ...q, place: placed, heroLight: hero });
      } else if (q.kind === 'primitive' && Array.isArray(q.position)) {
        producers.push({
          ...q,
          position: point(m, q.position as Vec3),
          scale: (q.scale ?? [1, 1, 1]).map((c: number) => c * m.s),
        });
      } else {
        producers.push(q);
      }
    }
  }
  const smoke = entries.find((e) => e.scene.smoke)?.scene.smoke;
  const fur = entries.find((e) => e.scene.fur)?.scene.fur;
  const painterlySplats = entries.find((e) => e.scene.painterlySplats)?.scene.painterlySplats;
  const post = entries.find((e) => e.scene.post)?.scene.post;
  const ambient = entries.find((e) => e.scene.ambient)?.scene.ambient;
  const f = first ?? {};
  const optNum = (v: unknown, fallback: number | undefined, lo: number, hi: number) =>
    v !== undefined && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : fallback;
  const halation = stageAtmos.halation !== undefined && Number(p.halation ?? 0) === 0 ? stageAtmos.halation : optNum(p.halation, stageAtmos.halation, 0, 2);
  const starburst = stageAtmos.starburst !== undefined && Number(p.starburst ?? 0) === 0 ? stageAtmos.starburst : optNum(p.starburst, stageAtmos.starburst, 0, 2);
  const streak = stageAtmos.streak !== undefined && Number(p.streak ?? 0) === 0 ? stageAtmos.streak : optNum(p.streak, stageAtmos.streak, 0, 1);
  const denoise = stageAtmos.denoise !== undefined && Number(p.denoise ?? 0) === 0 ? stageAtmos.denoise : optNum(p.denoise, stageAtmos.denoise, 0, 1);
  const optics = {
    ...(f.optics ?? {}),
    exposure: num(p.exposure, 1, 0.1, 3),
    bloom: num(p.bloom, 0.04, 0, 0.6),
    ...apparitionOptics(p),
    ...(p.rackTime !== undefined ? { rackTime: num(p.rackTime, 0.6, 0, 10) } : {}),
    ...(p.maxCoc !== undefined ? { maxCoc: num(p.maxCoc, 16, 0, 64) } : {}),
    ...(p.catsEye !== undefined ? { catsEye: num(p.catsEye, 0, 0, 1) } : {}),
    ...(p.shutter !== undefined ? { shutter: num(p.shutter, 0, 0, 1) } : {}),
    ...(p.dispersion !== undefined ? { dispersion: num(p.dispersion, 0.002, 0, 0.05) } : {}),
    ...(p.vignette !== undefined ? { vignette: num(p.vignette, 0.25, 0, 2) } : {}),
    ...(halation !== undefined ? { halation } : {}),
    ...(starburst !== undefined ? { starburst } : {}),
    ...(streak !== undefined ? { streak } : {}),
    ...(denoise !== undefined ? { denoise } : {}),
    reactiveGlass: entries.some(({ scene }) => scene.optics?.reactiveGlass === true),
  };
  const environment =
    stageEnv.mode === 'physical-sky'
      ? {
          kind: 'physical-sky',
          sunElevationDeg: stageEnv.sunElevationDeg ?? 18,
          sunAzimuthDeg: stageEnv.sunAzimuthDeg ?? -35,
          turbidity: stageEnv.turbidity ?? 2.8,
          ozone: stageEnv.ozone ?? 1.2,
          cloudCover: stageEnv.cloudCover ?? 0.25,
          eclipse: stageEnv.eclipse ?? 0,
          intensity: stageEnv.intensity ?? 1.0,
        }
      : stageEnv.mode === 'ibl'
        ? {
            preset: stageEnv.preset ?? 'studio-softbox',
            intensity: stageEnv.intensity ?? 1.0,
            rotation: stageEnv.rotation ?? 0,
            ...(stageEnv.tint ? { tint: stageEnv.tint } : {}),
          }
        : (f.environment ?? { kind: 'studio', sun: [1.12, 0.35, 40, 6] });
  const fog = {
    ...(f.fog ?? { density: 0.01 }),
    ...(stageAtmos.fogDensity !== undefined ? { density: stageAtmos.fogDensity } : {}),
    ...(stageAtmos.fogHeightFalloff !== undefined ? { heightFalloff: stageAtmos.fogHeightFalloff } : {}),
    ...(stageAtmos.fogAnisotropy !== undefined ? { anisotropy: stageAtmos.fogAnisotropy } : {}),
    ...(stageAtmos.fogNoise !== undefined ? { noise: stageAtmos.fogNoise } : {}),
    ...(stageAtmos.fogAlbedo ? { albedo: stageAtmos.fogAlbedo } : {}),
    ...(stageAtmos.mist !== undefined ? { mist: stageAtmos.mist } : {}),
  };
  const target: Vec3 = [
    num(p.cameraTargetX, 0, -8, 8),
    num(p.cameraTargetY, 1, -3, 6),
    num(p.cameraTargetZ, 0, -8, 8),
  ];
  const orbit = num(p.orbit, 0.25);
  const distance = num(p.distance, 7.5, 2, 14);
  const height = num(p.height, 1.1, -1, 5);
  const at = (a: number, d: number): Vec3 => [
    target[0] + d * Math.sin(a),
    target[1] + height,
    target[2] + d * Math.cos(a),
  ];
  const position = at(orbit, distance);
  const rig = String(p.rig ?? 'orbit');
  // The switcher's four angles: front, left, right, high.
  const angles = [
    { position, target },
    {
      position: at(orbit - 1.0, distance * 0.8),
      target: placePoint(systems[0]?.place ?? { position: [0, 0, 0], turn: 0, scale: 1 }, [0, 1, 0]),
    },
    {
      position: at(orbit + 1.0, distance * 0.8),
      target: placePoint(systems[1]?.place ?? { position: [0, 0, 0], turn: 0, scale: 1 }, [0, 1, 0]),
    },
    { position: [position[0] * 0.5, target[1] + height + 3, position[2] * 0.5] as Vec3, target },
  ];
  const cameraMode = stageCameraModeOf(p);
  const rawAngle = num(p.cameraAngle, 0, 0, 3);
  const useSwitcher = cameraMode === 'switcher' || rawAngle > 0;
  const cameraAngle = useSwitcher ? rawAngle : 0;
  const activeCamWorld = (() => {
    if (!useSwitcher) return { position, target };
    const a = Math.max(0, Math.min(angles.length - 1, cameraAngle));
    const i = Math.floor(a);
    const j = Math.min(angles.length - 1, i + 1);
    const t = a - i;
    const f = t * t * (3 - 2 * t);
    const lerp = (u: Vec3, v: Vec3): Vec3 => [u[0] + (v[0] - u[0]) * f, u[1] + (v[1] - u[1]) * f, u[2] + (v[2] - u[2]) * f];
    return { position: lerp(angles[i].position, angles[j].position), target: lerp(angles[i].target, angles[j].target) };
  })();
  const compensatingRoll = ownerPlace ? frameCompensatingRollDeg(toLocal.r, activeCamWorld.position, activeCamWorld.target) : 0;
  const totalRoll = Math.round(wrapDeg(num(p.cameraRoll, 0) + compensatingRoll) * 1000) / 1000;
  const autoFocus = p.rackFocus !== false;
  const focusDistWorld = autoFocus ? distance : num(p.focusDistance, distance, 0.4, 50);
  const stageSkydome = stageEnv.skydome && stageEnv.skydome.mode !== 'none'
    ? (() => {
        const srgbToLin = (c?: [number, number, number]) =>
          c ? ([0, 1, 2].map((i) => Math.pow(Math.max(0, Math.min(255, c[i])) / 255, 2.2)) as [number, number, number]) : undefined;
        return {
          mode: stageEnv.skydome.mode,
          intensity: stageEnv.skydome.intensity ?? 1.15,
          speed: stageEnv.skydome.speed ?? 1.0,
          rotation: stageEnv.skydome.rotation ?? 0,
          scale: stageEnv.skydome.scale ?? 1.0,
          ...(stageEnv.skydome.colorA ? { colorA: srgbToLin(stageEnv.skydome.colorA) } : {}),
          ...(stageEnv.skydome.colorB ? { colorB: srgbToLin(stageEnv.skydome.colorB) } : {}),
          ...(stageEnv.skydome.colorC ? { colorC: srgbToLin(stageEnv.skydome.colorC) } : {}),
        };
      })()
    : (entries.map(({ scene }) => scene.skydome).find(Boolean) ?? undefined);

  return {
    forge: {
      secondaryGlass: p.secondaryGlass ?? 'full',
      camera: {
        position: local(position),
        target: local(target),
        roll: totalRoll,
        focalLength: num(p.lens, 35, 18, 135),
        sensorWidth: num(p.sensorWidth, 36, 12, 70),
        fStop: num(p.aperture, 4, 0.7, 16),
        focusDistance: focusDistWorld / ownerScale,
        rig: {
          kind: rig,
          angles: useSwitcher ? angles.map((a) => ({ position: local(a.position), target: local(a.target) })) : [],
          angle: cameraAngle,
          rackFocus: autoFocus,
          handheld: rig === 'handheld' ? num(p.handheld, 0.35, 0, 1) : 0,
          // Dolly: a slow loop round the stage at the orbit's height.
          points:
            rig === 'dolly'
              ? [0, 1.6, 3.2, 4.7].map((a) => local(at(orbit + a, distance * (0.85 + 0.15 * Math.cos(a * 2)))))
              : [],
          period: num(p.dollyPeriod, 24, 4, 120),
          lookAtLight: rig === 'look' ? 0 : -1,
        },
      },
      environment,
      ...(stageSkydome ? { skydome: stageSkydome } : {}),
      lights: lights.slice(0, MAX_STAGE_SPOTS),
      ...(areaLights.length > 0 ? { areaLights: areaLights.slice(0, MAX_STAGE_AREAS) } : {}),
      ...(smoke ? { smoke } : {}),
      ...(fur ? { fur } : {}),
      ...(painterlySplats ? { painterlySplats } : {}),
      ...(post ? { post } : {}),
      ...(ambient ? { ambient } : {}),
      fog,
      optics,
      finish: apparitionFinish(p),
      producers,
    },
  };
}
