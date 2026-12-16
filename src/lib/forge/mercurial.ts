/**
 * Mercurial — Apparition 3D looping world passage.
 *
 * Black mercury dunes, merging molten lava-lamp forms that displace streamed
 * luminous anemones through nested ecology velocity fields, and a sinuous
 * Ribbonfish (plus selectable Choir, Crown, Vessel, Pilgrim and Bloom species)
 * carving lingering wakes with slow recovery. Camera travel speed is strictly
 * decoupled from world life speed for seamless loops and live pauses.
 */
import type { GpuShaderDef, GpuShaderLook, ParamControl } from '$lib/renderer/gpuShaderTypes';
import { deriveDefaults } from '$lib/renderer/gpuShaderTypes';
import { APPARITION_CATEGORY } from './apparition';
import { apparitionControlsFor, apparitionFinish, apparitionOptics } from './apparitionLook';
import { goboControls, withGobos } from './forgeGobo';

const slider = (
  group: string,
  key: string,
  label: string,
  min: number,
  max: number,
  value: number,
  step = 0.01,
): ParamControl => ({ kind: 'slider', group, key, label, min, max, step, default: value });

const SPECIES_OPTIONS = [
  { value: 'ribbonfish', label: 'Ribbonfish' },
  { value: 'choir', label: 'Choir' },
  { value: 'crown', label: 'Crown' },
  { value: 'vessel', label: 'Vessel' },
  { value: 'pilgrim', label: 'Pilgrim' },
  { value: 'bloom', label: 'Bloom' },
];

const FLIGHT_MODES = [
  { value: 'spline', label: 'Spline passage' },
  { value: 'free', label: 'Free flight' },
  { value: 'recall', label: 'Camera recall' },
];

export const mercurialControls: ParamControl[] = [
  { kind: 'select', group: 'Ecology', key: 'species', label: 'Creature', default: 'ribbonfish', options: SPECIES_OPTIONS },
  slider('Ecology', 'lifeSpeed', 'Life speed', 0, 3, 1, 0.05),
  slider('Ecology', 'wakeStrength', 'Wake impulse', 0, 2.5, 1.1, 0.05),
  slider('Ecology', 'recoverySeconds', 'Wake recovery (s)', 0.5, 10, 3.2, 0.1),
  slider('Ecology', 'duneHeight', 'Dune height', 0.3, 2, 1, 0.05),
  slider('Ecology', 'anemoneGlow', 'Anemone glow', 0, 2.5, 1.1, 0.05),
  slider('Ecology', 'lavaGlow', 'Lava glow', 0, 2.5, 1.15, 0.05),

  { kind: 'select', group: 'Camera', key: 'flightMode', label: 'Flight mode', default: 'spline', options: FLIGHT_MODES },
  slider('Camera', 'travelSpeed', 'Travel speed (m/s)', 0, 8, 2.2, 0.1),
  slider('Camera', 'loopPeriod', 'Loop period (s)', 0, 60, 24, 1),
  slider('Camera', 'clearance', 'Terrain clearance (m)', 0.5, 4.5, 1.35, 0.05),
  slider('Camera', 'bankStrength', 'Turn banking', 0, 1, 0.45, 0.02),
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.5),
  { kind: 'select', group: 'Camera', key: 'recallSlot', label: 'Saved view', default: '0',
    showWhen: { flightMode: 'recall' },
    options: [
      { value: '0', label: 'Passage flank' },
      { value: '1', label: 'Left ridge' },
      { value: '2', label: 'Low valley' },
      { value: '3', label: 'High dunes' },
    ] },
  { ...slider('Camera', 'freeX', 'Free X', -25, 25, 0, 0.2), showWhen: { flightMode: 'free' } },
  { ...slider('Camera', 'freeY', 'Free Y', 1, 12, 2.6, 0.1), showWhen: { flightMode: 'free' } },
  { ...slider('Camera', 'freeZ', 'Free Z', -25, 25, 5, 0.2), showWhen: { flightMode: 'free' } },
  { ...slider('Camera', 'freeYaw', 'Free yaw (°)', -180, 180, 0, 1), showWhen: { flightMode: 'free' } },
  { ...slider('Camera', 'freePitch', 'Free pitch (°)', -60, 60, -8, 1), showWhen: { flightMode: 'free' } },
  slider('Camera', 'exposure', 'Exposure', 0.2, 2.5, 1.05, 0.02),
  slider('Camera', 'fog', 'Atmosphere haze', 0, 0.18, 0.045, 0.002),

  ...apparitionControlsFor({ taa: true, reflections: 1, caustics: 'off' }),
  ...goboControls(['Rim sun', 'Valley cool', 'Flank amber']),
];

export const mercurialLooks: GpuShaderLook[] = [
  {
    id: 'mercurial-passage',
    label: 'Ribbonfish Passage',
    params: { species: 'ribbonfish', travelSpeed: 2.2, lifeSpeed: 1, duneHeight: 1, anemoneGlow: 1.1, lavaGlow: 1.15 },
  },
  {
    id: 'mercurial-choir',
    label: 'Obsidian Choir',
    params: { species: 'choir', travelSpeed: 1.4, lifeSpeed: 0.85, duneHeight: 1.25, anemoneGlow: 1.4, lavaGlow: 0.7 },
  },
  {
    id: 'mercurial-still-tide',
    label: 'Paused Flight · Living Tide',
    params: { species: 'bloom', travelSpeed: 0, lifeSpeed: 1.2, flightMode: 'recall', recallSlot: '0', wakeStrength: 1.6 },
  },
];

export const mercurialDef: GpuShaderDef = {
  id: 'forge-mercurial',
  label: 'Mercurial',
  description:
    'A looping Apparition world passage through black mercury dunes where merging molten forms displace luminous anemones and a gliding creature leaves a lingering wake.',
  category: APPARITION_CATEGORY,
  paramSchema: mercurialControls,
  defaultParams: deriveDefaults(mercurialControls),
  looks: mercurialLooks,
  needsSource: false,
  nativeOnly: true,
  exactLoop: true,
  create: () => {
    throw new Error('Mercurial is drawn by the native Apparition engine');
  },
};

const num = (v: unknown, fallback: number, lo: number, hi: number) => {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function mercurialParams(values?: Record<string, unknown> | null): { forge: Record<string, any> } {
  const p = values ?? {};
  const finish = apparitionFinish(p);
  const lights = withGobos(p, [
    // Low warm backlight grazing across the black mercury dune ridges.
    { position: [-14, 7.5, -24], target: [0.5, 0.8, -5], color: [1.0, 0.62, 0.34], intensity: 280, outerAngle: 0.95, innerAngle: 0.45, softness: 2.0, shadow: true },
    // Cool cyan valley fill illuminating dune faces and anemone tips.
    { position: [12, 8.5, 9], target: [-1.5, 1.0, -7], color: [0.35, 0.78, 1.0], intensity: 170, outerAngle: 1.05, innerAngle: 0.5, softness: 2.2, shadow: true },
    // Low amber flank accent grazing left ridge silhouettes.
    { position: [-9, 4.2, 6], target: [2.5, 1.2, -9], color: [1.0, 0.44, 0.2], intensity: 140, outerAngle: 0.9, innerAngle: 0.4, softness: 1.8, shadow: true },
  ]);

  return {
    forge: {
      camera: {
        position: [1.2, 2.2, 8.0],
        target: [-1.0, 1.2, -4.0],
        focalLength: 32,
        fStop: 3.2,
        focusDistance: 7.5,
        near: 0.15,
        far: 120,
      },
      ambient: { sky: [0.008, 0.014, 0.024], ground: [0.006, 0.004, 0.005], strips: 0.42 },
      fog: {
        density: num(p.fog, 0.045, 0, 0.18),
        heightFalloff: 0.32,
        anisotropy: 0.72,
        noise: 0.35,
        albedo: [0.22, 0.32, 0.44],
        ambient: 0.14,
        ground: -1.5,
        far: 55,
      },
      optics: {
        exposure: num(p.exposure, 1.05, 0.2, 2.5),
        bloom: 0.075,
        streak: 0.05,
        dispersion: 0.0022,
        shutter: 0.35,
        vignette: 0.32,
        ...apparitionOptics(p, { taa: true, reflections: 1, caustics: 'off' }),
      },
      ...(finish ? { finish } : {}),
      lights,
      producers: [
        {
          kind: 'mercurial',
          seed: 407,
          species: String(p.species ?? 'ribbonfish'),
          travelSpeed: num(p.travelSpeed, 2.2, 0, 12),
          lifeSpeed: num(p.lifeSpeed, 1, 0, 4),
          loopPeriod: num(p.loopPeriod, 24, 0, 120),
          duneHeight: num(p.duneHeight, 1, 0.2, 2.5),
          wakeStrength: num(p.wakeStrength, 1.1, 0, 3),
          recoverySeconds: num(p.recoverySeconds, 3.2, 0.5, 12),
          anemoneGlow: num(p.anemoneGlow, 1.1, 0, 3),
          lavaGlow: num(p.lavaGlow, 1.15, 0, 3),
          flightMode: String(p.flightMode ?? 'spline'),
          clearance: num(p.clearance, 1.35, 0.4, 6),
          bankStrength: num(p.bankStrength, 0.45, 0, 1.2),
          cameraRoll: num(p.cameraRoll, 0, -360, 360),
          recallSlot: Number(p.recallSlot ?? 0) || 0,
          freeX: num(p.freeX, 0, -40, 40),
          freeY: num(p.freeY, 2.6, 0.5, 20),
          freeZ: num(p.freeZ, 5, -40, 40),
          freeYaw: num(p.freeYaw, 0, -360, 360),
          freePitch: num(p.freePitch, -8, -75, 75),
        },
      ],
    },
  };
}
