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
import { APPARITION_CATEGORY } from './apparition';
import { apparitionControls, apparitionFinish, apparitionOptics } from './apparitionLook';
import { getApparitionSystem } from '../apparition/registry';
import { apparitionParams } from '../apparition/scene';
import { millParams } from './moltingMill';
import { loomParams } from './cathedralLoom';
import { orreryParams } from './chronoOrrery';
import { floraParams } from './obsidianFlora';
import { tectonicParams } from './fractureEngine';

export const STAGE_SHADER_ID = 'apparition-stage';
export const STAGE_SLOTS = 4;

type Vec3 = [number, number, number];
type Scene = { forge: Record<string, any> };

export const BUILT_INS: Record<
  string,
  { label: string; scene: (values: Record<string, unknown>, live?: LiveEmitterSet | null) => Scene }
> = {
  'forge-mill': { label: 'Molting Mill', scene: (v) => millParams(v) as Scene },
  'forge-loom': { label: 'Cathedral Loom', scene: (v, l) => loomParams(v, l) as Scene },
  'forge-orrery': { label: 'Chrono Orrery', scene: (v, l) => orreryParams(v, l) as Scene },
  'forge-bloom': { label: 'Obsidian Flora', scene: (v, l) => floraParams(v, l) as Scene },
  'forge-tectonic': { label: 'Fracture Engine', scene: (v, l) => tectonicParams(v, l) as Scene },
};

/** Kinds the core places (their meshes and lamp follow `place`). */
const PLACED_KINDS = new Set(['mill', 'loom', 'orrery', 'flora', 'tectonic', 'apparition', 'cloth']);

export interface StagePlace {
  position: Vec3;
  turn: number;
  scale: number;
}
export interface StageSystem {
  /** Stable slot identity so hiding/reordering duplicate systems preserves glass caches & clocks. */
  id?: string;
  system: string;
  params?: Record<string, unknown>;
  place: StagePlace;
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
  { kind: 'select', group: 'Camera', key: 'rig', label: 'Camera rig', default: 'orbit', options: RIGS },
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.1),
  slider('Camera', 'orbit', 'Orbit', -3.14, 3.14, 0.25),
  slider('Camera', 'distance', 'Distance (m)', 2, 14, 7.5),
  slider('Camera', 'height', 'Height (m)', -1, 5, 1.1),
  slider('Camera', 'lens', 'Lens', 18, 135, 35, 1),
  slider('Camera', 'aperture', 'Aperture (f-stop)', 0.7, 16, 4, 0.1),
  { kind: 'toggle', group: 'Camera', key: 'rackFocus', label: 'Auto rack focus', default: true },
  { ...slider('Camera', 'handheld', 'Handheld amount', 0, 1, 0.35), showWhen: { rig: 'handheld' } },
  { ...slider('Camera', 'dollyPeriod', 'Dolly period (s)', 4, 120, 24, 1), showWhen: { rig: 'dolly' } },
  // The 4-camera switcher: 0..3 cuts between saved angles, fractions blend
  // (drive it from MIDI or the Timeline).
  slider('Camera', 'cameraAngle', 'Camera angle', 0, 3, 0),
  slider('Camera', 'exposure', 'Exposure', 0.1, 3, 1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.6, 0.04),
  ...apparitionControls,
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

/** The systems a stage layer's params name, in slot order. A `systems`
 *  array (authored in Studio) wins over the slot controls. */
function supported(id: string, draft?: string) {
  return (!!draft && draft === id) || Object.hasOwn(BUILT_INS, id) || !!getApparitionSystem(id)?.bundle;
}
export function stageSystems(p: Record<string, unknown>, draft?: string): StageSystem[] {
  if (Array.isArray(p.systems)) {
    return (p.systems as StageSystem[])
      .map((s, idx) => (s && typeof s === 'object' ? { ...s, id: s.id ?? `sys-${idx}` } : s))
      .filter((s) => s && typeof s.system === 'string' && supported(s.system) && s.place?.position?.length === 3)
      .slice(0, STAGE_SLOTS);
  }
  const out: StageSystem[] = [];
  for (let i = 0; i < STAGE_SLOTS; i++) {
    const [system, x, z] = DEFAULT_SLOTS[i];
    const id = String(p[`stage${i}System`] ?? system);
    if (!supported(id, draft) || p[`stage${i}Hidden`]) continue;
    out.push({
      id: `slot-${i}`,
      system: id,
      params: (p[`stage${i}Params`] as Record<string, unknown>) ?? {},
      place: {
        position: [num(p[`stage${i}X`], x), num(p[`stage${i}Y`], 0), num(p[`stage${i}Z`], z)],
        turn: num(p[`stage${i}Turn`], 0),
        scale: num(p[`stage${i}Scale`], 1, 0.25, 2),
      },
    });
  }
  return out;
}

function placePoint(place: StagePlace, v: Vec3): Vec3 {
  const a = (place.turn * Math.PI) / 180;
  const [x, y, z] = v.map((c) => c * place.scale) as Vec3;
  return [
    place.position[0] + x * Math.cos(a) + z * Math.sin(a),
    place.position[1] + y,
    place.position[2] - x * Math.sin(a) + z * Math.cos(a),
  ];
}

/** The forge scene for a stage layer. */
export function stageParams(
  values?: Record<string, unknown> | null,
  live?: LiveEmitterSet | null,
  draft?: { id: string; scene: Scene },
): Scene {
  const p = values ?? {};
  const systems = stageSystems(p, draft?.id);
  const lights: Record<string, any>[] = [];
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
  // on the camera and every sibling keeps the voxel cache and mesh roots aligned.
  // Only the primary matter volume can simulate a pour. Preserve the stage's
  // camera and light order even if the user adds liquid after a glass rig.
  const pour = entries.flatMap(e => e.own).find(q => q.kind === 'matter' && Array.isArray(q.nozzle));
  const owner = entries.find(e => e.own.some(q => pour ? q === pour : q.kind === 'matter'))?.s.place;
  const local = (v: Vec3): Vec3 =>
    owner
      ? placePoint(
          {
            position: [0, 0, 0],
            turn: -owner.turn,
            scale: 1 / owner.scale,
          },
          v.map((x, i) => x - owner.position[i]) as Vec3,
        )
      : v;
  for (const { s, scene, own } of entries) {
    first ??= scene;
    const place: StagePlace = {
      position: local(s.place.position),
      turn: s.place.turn - (owner?.turn ?? 0),
      scale: s.place.scale / (owner?.scale ?? 1),
    };
    const hero = lights.length;
    for (const l of (scene.lights as Record<string, any>[]) ?? []) {
      lights.push({ ...l, position: placePoint(place, l.position), target: placePoint(place, l.target ?? [0, 1, 0]) });
    }
    for (const q of own) {
      if (q.kind === 'matter') {
        if ((pour ? q !== pour : cores.size > 0) && q.preset !== 'gyroid-glass') continue;
        const occurrence = cores.get(s.system) ?? 0;
        cores.set(s.system, occurrence + 1);
        const coreId = s.id ? `${s.id}` : String(occurrence);
        const core = {
          ...q,
          stageCore: `${s.system}#${coreId}`,
          place: { position: place.position, rotationY: place.turn, scale: place.scale },
        };
        if (q === pour) producers.unshift(core);
        else producers.push(core);
      } else if (q.kind === 'mercurial') {
        // A world must not take over the shared stage camera.
        producers.push({ ...q, stageCamera: true });
      } else if (PLACED_KINDS.has(q.kind)) {
        if (q.kind !== 'apparition' && kinds.has(q.kind)) continue;
        kinds.add(q.kind);
        producers.push({
          ...q,
          place: { position: place.position, rotationY: place.turn, scale: place.scale },
          heroLight: hero,
        });
      } else if (q.kind === 'primitive' && Array.isArray(q.position)) {
        producers.push({
          ...q,
          position: placePoint(place, q.position as Vec3),
          scale: (q.scale ?? [1, 1, 1]).map((c: number) => c * place.scale),
        });
      } else {
        producers.push(q);
      }
    }
  }
  const smoke = entries.find((e) => e.scene.smoke)?.scene.smoke;
  const f = first ?? {};
  const optics = {
    ...(f.optics ?? {}),
    exposure: num(p.exposure, 1, 0.1, 3),
    bloom: num(p.bloom, 0.04, 0, 0.6),
    ...apparitionOptics(p),
    reactiveGlass: entries.some(({ scene }) => scene.optics?.reactiveGlass === true),
  };
  const target: Vec3 = [0, 1, 0];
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
  return {
    forge: {
      secondaryGlass: p.secondaryGlass ?? 'full',
      camera: {
        position: local(position),
        target: local(target),
        roll: num(p.cameraRoll, 0),
        focalLength: num(p.lens, 35, 18, 135),
        fStop: num(p.aperture, 4, 0.7, 16),
        focusDistance: distance / (owner?.scale ?? 1),
        rig: {
          kind: rig,
          angles: angles.map((a) => ({ position: local(a.position), target: local(a.target) })),
          angle: num(p.cameraAngle, 0, 0, 3),
          rackFocus: p.rackFocus !== false,
          handheld: rig === 'handheld' ? num(p.handheld, 0.35, 0, 1) : 0,
          // Dolly: a slow loop round the stage at the orbit's height.
          points:
            rig === 'dolly'
              ? [0, 1.6, 3.2, 4.7].map((a) => at(orbit + a, distance * (0.85 + 0.15 * Math.cos(a * 2))))
              : [],
          period: num(p.dollyPeriod, 24, 4, 120),
          lookAtLight: rig === 'look' ? 0 : -1,
        },
      },
      environment: f.environment ?? { kind: 'studio', sun: [1.12, 0.35, 40, 6] },
      lights: lights.slice(0, 16),
      ...(smoke ? { smoke } : {}),
      fog: f.fog ?? { density: 0.01 },
      optics,
      finish: apparitionFinish(p),
      producers,
    },
  };
}
