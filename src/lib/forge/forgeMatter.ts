/**
 * Glass & Liquid: Ghost Forge matter presets on a GPU layer (`forge-matter`).
 *
 * The layer's params become the scene description the core's `forge` graph
 * layer renders every frame (native-renderer ghost_forge/layer.rs): camera,
 * beams, haze, optics, the reflected sky, a floor and backdrop, and one
 * `matter` producer (ghost_forge/matter_layer.rs) that names the sculpted
 * glass volume and, for the liquids, the MLS-MPM pour onto it.
 *
 * Every slider is a `gpu:<key>` keyframe and signal-bus target
 * (paramDiscovery.ts). `impulse` is the one to drive from a kick: a rising
 * edge pushes the glass through its morph and splashes the pool; the level
 * itself thickens the pour.
 */
import type { LiveEmitterSet } from '../control/liveEmitters';
import type { ParamControl } from '$lib/renderer/gpuShaderTypes';
import { deriveDefaults } from '$lib/renderer/gpuShaderTypes';
import type { GPULayerContent } from '$lib/types';

export type ForgeMatterPreset = 'gyroid-glass' | 'morph-glass' | 'gold-pour' | 'viscous-ink' | 'gold-over-glass';

export const FORGE_MATTER_PRESETS: { value: ForgeMatterPreset; label: string }[] = [
  { value: 'morph-glass', label: 'Morphing glass' },
  { value: 'gyroid-glass', label: 'Gyroid glass' },
  // The liquids ('gold-pour', 'viscous-ink', 'gold-over-glass') stay
  // buildable, so projects that use one keep playing, but are not offered:
  // this layer is Glass.
];

/** Liquid presets: offered no longer, still played (and their controls shown) where a project uses one. */
const LIQUID_PRESETS = ['gold-pour', 'viscous-ink', 'gold-over-glass'];

export const forgeMatterParamSchema: ParamControl[] = [
  { kind: 'select', key: 'preset', label: 'Preset', options: FORGE_MATTER_PRESETS, default: 'morph-glass' },
  {
    kind: 'select',
    key: 'material',
    label: 'Material',
    options: [
      { value: 'auto', label: 'Preset' },
      { value: 'gold', label: 'Gold' },
      { value: 'ink', label: 'Ink' },
      { value: 'jelly', label: 'Jelly' },
    ],
    default: 'auto',
    group: 'Matter',
    showWhen: { preset: LIQUID_PRESETS },
  },
  { kind: 'slider', key: 'viscosity', label: 'Viscosity', min: 0.25, max: 4, step: 0.05, default: 1, group: 'Matter', showWhen: { preset: LIQUID_PRESETS } },
  { kind: 'slider', key: 'pour', label: 'Pour', min: 0, max: 2, step: 0.05, default: 1, group: 'Matter', showWhen: { preset: LIQUID_PRESETS } },
  { kind: 'slider', key: 'morphSpeed', label: 'Morph speed', min: 0, max: 3, step: 0.05, default: 1, group: 'Matter' },
  { kind: 'slider', key: 'impulse', label: 'Impulse', min: 0, max: 1, step: 0.01, default: 0, group: 'Matter' },
  // Millions of grains of dust in the beams; a linked iPad conducts them.
  { kind: 'slider', key: 'dust', label: 'Dust (millions)', min: 0, max: 4, step: 0.05, default: 0, group: 'Look' },
  { kind: 'slider', key: 'exposure', label: 'Exposure', min: 0.25, max: 3, step: 0.05, default: 1, group: 'Look' },
];

type Vec3 = [number, number, number];

const spot = (position: Vec3, target: Vec3, color: Vec3, intensity: number, angle: number, softness: number) => ({
  position, target, color, intensity, angle, innerAngle: angle * 0.55, softness, shadow: true,
});

const camera = (position: Vec3, target: Vec3, focalLength: number, fStop: number) => ({
  position,
  target,
  focalLength,
  fStop,
  focusDistance: Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]),
});

const fog = (density: number, albedo: Vec3) => ({ density, heightFalloff: 0.22, anisotropy: 0.55, noise: 0.7, albedo, ambient: 0.04, ground: 0, far: 30 });

const box = (position: Vec3, scale: Vec3, material: Record<string, unknown>, shadow = true) => ({ kind: 'primitive', shape: 'cube', position, scale, material, shadow });

const FLOOR = { kind: 'primitive', shape: 'plane', position: [0, 0, 0], scale: [40, 1, 40], material: { albedo: [0.02, 0.019, 0.018], roughness: 0.22, clearcoat: 0.6 } };
const BACKDROP = box([0, 4, -6], [30, 8, 0.2], { albedo: [0.03, 0.03, 0.032], roughness: 0.9 });

/** Four coloured tubes and a warm bar behind the glass: what it refracts. */
const NEON = [
  ...([[-0.9, -1.6, [9, 0.6, 3.2]], [-0.25, -2.1, [0.5, 4, 9]], [0.45, -1.8, [9, 4.2, 0.6]], [1.1, -2.4, [3, 0.6, 9]]] as [number, number, Vec3][])
    .map(([x, z, rgb]) => box([x, 1.1, z], [0.035, 2.2, 0.035], { albedo: [0, 0, 0], roughness: 0.5, emissive: rgb }, false)),
  box([0, 0.08, -1.9], [3, 0.03, 0.03], { albedo: [0, 0, 0], roughness: 0.5, emissive: [6, 5, 4] }, false),
];

const GLASS_LIGHTS = [
  spot([-1.8, 4.4, 1.2], [0, 0.8, 0], [1, 0.96, 0.9], 2200, 0.2, 1.2),
  spot([0.4, 5, -2.6], [0, 0.8, 0], [0.85, 0.9, 1], 2600, 0.16, 1.2),
];

type Stage = {
  camera: ReturnType<typeof camera>;
  lights: ReturnType<typeof spot>[];
  fog: ReturnType<typeof fog>;
  optics: { exposure: number; bloom: number; streak: number };
  environment: { kind: 'dusk' | 'studio'; sun: [number, number, number, number] };
  props: Record<string, unknown>[];
};

/** The look-development stills' stages (matter_stills.rs), per preset. */
const STAGES: Record<ForgeMatterPreset, Stage> = {
  'gyroid-glass': {
    camera: camera([0.5, 1.05, 3.1], [0, 0.8, 0], 50, 2.8),
    lights: GLASS_LIGHTS,
    fog: fog(0.025, [0.9, 0.9, 1]),
    optics: { exposure: 1.3, bloom: 0.09, streak: 0.06 },
    environment: { kind: 'dusk', sun: [0.4, 0.1, 400, 3] },
    props: [BACKDROP, ...NEON],
  },
  'morph-glass': {
    // Wider than the still (40 mm): the orbiting drops stay in frame.
    camera: camera([0.4, 1.15, 3.2], [0, 0.95, 0], 40, 2.8),
    lights: GLASS_LIGHTS,
    fog: fog(0.02, [0.9, 0.9, 1]),
    optics: { exposure: 1.3, bloom: 0.08, streak: 0.04 },
    environment: { kind: 'dusk', sun: [0.6, 0.12, 380, 3] },
    props: [BACKDROP, ...NEON],
  },
  'gold-pour': {
    camera: camera([2, 0.85, 3.3], [0, 0.55, 0], 40, 3.8),
    lights: [
      spot([-2.2, 5.2, -3.6], [0, 0.8, 0], [1, 0.72, 0.42], 3800, 0.22, 1.4),
      spot([0.15, 6, 0.6], [0, 1, 0], [1, 0.93, 0.8], 1800, 0.12, 1.2),
      spot([3.4, 2.6, 3.8], [0, 0.8, 0], [0.42, 0.55, 0.9], 900, 0.3, 2),
    ],
    fog: fog(0.004, [1, 0.82, 0.62]),
    optics: { exposure: 0.9, bloom: 0.06, streak: 0 },
    // Metal needs a near-black room with the strips in its reflection.
    environment: { kind: 'studio', sun: [1.28, 0.35, 40, 5] },
    props: [BACKDROP],
  },
  'viscous-ink': {
    camera: camera([1.6, 1.1, 3.2], [0, 0.7, 0], 45, 4),
    lights: [
      spot([-2, 4.6, 1.8], [0, 0.7, 0], [1, 0.97, 0.94], 2600, 0.22, 1.3),
      spot([1.6, 4.4, -2.8], [0, 0.8, 0], [0.85, 0.9, 1], 2400, 0.2, 1.3),
    ],
    fog: fog(0.012, [0.95, 0.95, 1]),
    optics: { exposure: 1.2, bloom: 0.05, streak: 0 },
    environment: { kind: 'dusk', sun: [0.8, 0.3, 60, 4] },
    props: [BACKDROP],
  },
  'gold-over-glass': {
    camera: camera([0.4, 1.15, 3.2], [0, 0.95, 0], 50, 2.8),
    lights: [...GLASS_LIGHTS, spot([2.6, 2.4, 2.8], [0, 0.8, 0], [1, 0.7, 0.4], 900, 0.25, 1.8)],
    fog: fog(0.02, [0.9, 0.9, 1]),
    optics: { exposure: 1, bloom: 0.06, streak: 0 },
    environment: { kind: 'dusk', sun: [0.4, 0.1, 150, 3] },
    props: [BACKDROP, ...NEON],
  },
};

export function isForgeMatterPreset(value: unknown): value is ForgeMatterPreset {
  return typeof value === 'string' && value in STAGES;
}

/**
 * A VJ Forge world clip (`ghworld`) whose world id names a Glass & Liquid
 * preset (`gold-pour`, or `forge-matter:gold-pour`) plays as that GPU layer;
 * any other world has no producer yet and gets null.
 */
export function forgeWorldGpuContent(worldId: string | null | undefined): GPULayerContent | null {
  const id = String(worldId ?? '').trim().replace(/^forge-matter:/, '');
  if (!isForgeMatterPreset(id)) return null;
  return { shaderId: 'forge-matter', params: { ...deriveDefaults(forgeMatterParamSchema), preset: id } } as GPULayerContent;
}

const num = (value: unknown, fallback: number, min: number, max: number) => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** The `forge` graph layer's params for a Glass & Liquid layer. */
/**
 * A linked iPad's Touch Stage on the liquid: Pour moves the spout under the Pencil (pressure is
 * the flow, lifting stops it), Push parts the pool under each finger, Vortex spins it, and tilting
 * the iPad sloshes it. Screen x is the floor's x, screen up is away from the camera.
 */
export function liveMatterFields(live: LiveEmitterSet | null | undefined, pour: number): Record<string, unknown> {
  if (!live) return {};
  const out: Record<string, unknown> = {};
  const [first] = live.emitters;
  if (live.tool === 'pour') {
    if (first) out.pourAt = [first.x * 0.9, -first.y * 0.9];
    out.pour = first ? Math.min(2, pour * (0.3 + first.force * 1.4)) : 0;
  } else if (live.tool === 'sculpt' || live.tool === 'repel' || live.tool === 'attract' || live.tool === 'vortex') {
    out.forces = live.emitters.slice(0, 4).map((e) => (live.tool === 'vortex'
      ? { kind: 'vortex', position: [e.x, 0.3, -e.y], strength: 60 * (0.5 + e.force), radius: 0.4 }
      : { kind: 'attract', position: [e.x, 0.3, -e.y], strength: (live.tool === 'attract' ? 1 : -1) * 120 * (0.4 + e.force), radius: 0.3 }));
  }
  // emittersFromInput gives ±1.5 for a quarter turn; slosh wants up to a full g sideways.
  if (live.wind) out.tilt = [live.wind[0] * (9.8 / 1.5), -live.wind[1] * (9.8 / 1.5)];
  return out;
}

/**
 * The Touch Stage conducting the dust: Pull, Push and Vortex fingers (up to four) pull, push or
 * swirl it, in the space in front of the glass (screen x and up); shaking the iPad bursts it
 * outward from the fingers.
 */
export function liveSwarmFields(live: LiveEmitterSet | null | undefined): Record<string, unknown> {
  if (!live) return {};
  const out: Record<string, unknown> = { shake: live.shake ?? 0 };
  const mode = live.tool === 'attract' ? 1 : live.tool === 'sculpt' || live.tool === 'repel' ? -1 : live.tool === 'vortex' ? 1 : 0;
  if (mode !== 0) {
    out.forces = live.emitters.slice(0, 4).map((e) => ({ position: [e.x * 2.2, 0.9 + e.y * 1.1, 0.2], strength: mode * 4 * (0.4 + e.force) }));
    out.swirl = live.tool === 'vortex';
  }
  return out;
}

export function forgeMatterParams(params: Record<string, unknown> | null | undefined, live?: LiveEmitterSet | null): { forge: Record<string, unknown> } {
  const p = params ?? {};
  const preset: ForgeMatterPreset = isForgeMatterPreset(p.preset) ? p.preset : 'morph-glass';
  const stage = STAGES[preset];
  const material = typeof p.material === 'string' && ['gold', 'ink', 'jelly'].includes(p.material) ? p.material : 'auto';
  return {
    forge: {
      camera: stage.camera,
      lights: stage.lights,
      fog: stage.fog,
      optics: { ...stage.optics, exposure: stage.optics.exposure * num(p.exposure, 1, 0.25, 3) },
      environment: stage.environment,
      producers: [
        FLOOR,
        ...stage.props,
        {
          kind: 'matter',
          preset,
          material,
          viscosity: num(p.viscosity, 1, 0.25, 4),
          pour: num(p.pour, 1, 0, 2),
          morphSpeed: num(p.morphSpeed, 1, 0, 3),
          impulse: num(p.impulse, 0, 0, 1),
          ...liveMatterFields(live, num(p.pour, 1, 0, 2)),
        },
        ...(num(p.dust, 0, 0, 4) > 0
          ? [{
            kind: 'particles',
            count: Math.round(num(p.dust, 0, 0, 4) * 1_000_000),
            center: [0, 1.6, -0.5],
            extent: [3.2, 1.6, 3],
            size: 0.004,
            color: [0.72, 0.7, 0.66],
            flow: 0.08,
            ...liveSwarmFields(live),
          }]
          : []),
      ],
    },
  };
}
