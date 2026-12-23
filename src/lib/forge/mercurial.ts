import { plankton, thermocline } from './pelagic';
import { smokeControls, forgeSmoke } from './forgeSmoke';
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

export const SPECIES_OPTIONS = [
  { value: 'ribbonfish', label: 'Liquid cell' },
  { value: 'choir', label: 'Twisted spindle' },
  { value: 'crown', label: 'Crown' },
  { value: 'vessel', label: 'Folded shell' },
  { value: 'pilgrim', label: 'Twin core' },
  { value: 'bloom', label: 'Bloom' },
];

const FLIGHT_MODES = [
  { value: 'spline', label: 'Endless passage' },
  { value: 'free', label: 'Free flight' },
  { value: 'recall', label: 'Camera recall' },
];

export const mercurialControls: ParamControl[] = [
  { kind: 'select', group: 'World', key: 'world', label: 'Environment', default: 'ocean',
    options: [{ value: 'ocean', label: 'Underwater' }, { value: 'space', label: 'Outer space' }] },
  slider('World', 'hue', 'Hue shift', 0, 360, 0, 1),
  slider('World', 'spectrum', 'Color spread', 0, 1, 0.78),
  slider('World', 'electric', 'Electric glow', 0, 3, 1.24),
  slider('World', 'turbulence', 'Turbulence', 0, 2, 0.68),
  slider('World', 'noiseScale', 'Noise scale', 0.1, 3, 1),
  slider('World', 'shadow', 'Shadow depth', 0, 1, 0.82),
  slider('Sound', 'audioDrive', 'Audio drive', 0, 3, 1.55),
  slider('Sound', 'bassForce', 'Bass fusion', 0, 2, 1),
  slider('Sound', 'impact', 'Beat impact', 0, 2, 1),
  slider('Sound', 'spark', 'Treble sparks', 0, 2, 1),
  slider('Sound', 'release', 'Release (s)', 0.08, 3, 0.65),
  slider('Plankton', 'nodes', 'Linked particles', 0, 1536, 640, 32),
  slider('Plankton', 'reach', 'Connection radius', 0.2, 4, 1.7),
  slider('Plankton', 'lineWidth', 'Line thickness', 0.1, 4, 1),
  // The jellyfish: how many drift through (0: none).
  slider('Ecology', 'medusae', 'Medusae', 0, 48, 28, 1),
  { kind: 'select', group: 'Ecology', key: 'species', label: 'Head shape', default: 'ribbonfish', options: SPECIES_OPTIONS },
  slider('Ecology', 'lifeSpeed', 'Life speed', 0, 3, 1, 0.05),
  slider('Ecology', 'wakeStrength', 'Wake impulse', 0, 2.5, 1.1, 0.05),
  slider('Ecology', 'recoverySeconds', 'Tendril lag', 0.5, 10, 3.2, 0.1),
  slider('Ecology', 'seed', 'World seed', 0, 65535, 407, 1),
  slider('Ecology', 'scale', 'Body scale', 0.2, 2.5, 1),
  slider('Ecology', 'scaleVariety', 'Scale variety', 0, 1, 0.65),
  slider('Ecology', 'headVariety', 'Head variety', 0, 1, 1),
  slider('Ecology', 'tendrilFlow', 'Tendril flow', 0, 2, 1),
  { kind: 'toggle', group: 'Garden', key: 'garden', label: 'Glowing plants', default: false },
  { ...slider('Garden', 'plants', 'Plant clusters', 1, 64, 42, 1), showWhen: { garden: true } },
  { ...slider('Garden', 'plantHeight', 'Plant height', 0.1, 3, 1), showWhen: { garden: true } },
  { ...slider('Garden', 'plantGlow', 'Plant glow', 0, 3, 1.2), showWhen: { garden: true } },
  slider('Ecology', 'mirrors', 'Mercury bodies', 0, 128, 96, 1),
  slider('Ecology', 'fusion', 'Liquid fusion', 0, 1, 0.89),
  slider('Ecology', 'mercuryWidth', 'Mercury width', 0.3, 3, 1, 0.05),
  slider('Ecology', 'mercuryLength', 'Mercury length', 0.3, 4, 1, 0.05),
  slider('Ecology', 'mercuryDepth', 'Mercury depth', 0.3, 3, 1, 0.05),
  slider('Ecology', 'mercuryTrail', 'Mercury trail', 0, 2, 0.7, 0.05),
  slider('Ecology', 'mercuryBreakup', 'Mercury breakup', 0, 1, 0.35, 0.05),
  slider('Ecology', 'glassShare', 'Glass fraction', 0, 1, 0.23),
  slider('Ecology', 'crystals', 'Prisms / orbital knots', 0, 96, 54, 1),
  slider('Ecology', 'water', 'Surface light', 0, 2, 1),
  slider('Ecology', 'rays', 'School size', 0, 256, 32, 1),
  slider('Ecology', 'filament', 'Tendril length', 0.1, 3, 1),
  slider('Ecology', 'thickness', 'Tendril width', 0.1, 4, 1),
  slider('Plankton', 'grains', 'Particle count', 0, 1000000, 160000, 10000),
  slider('Plankton', 'current', 'Current speed', 0, 3, 0.24),
  slider('Plankton', 'grainSize', 'Particle radius', 0.001, 0.03, 0.006, 0.001),
  slider('Plankton', 'spores', 'Splat brightness', 0, 4, 0.85),
  slider('Plankton', 'curl', 'Splat curl', 0, 0.5, 0.24),
  slider('Camera', 'lens', 'Lens (mm)', 18, 100, 26, 1),
  slider('Camera', 'focus', 'Focus distance', 0.5, 25, 7.5, 0.1),
  slider('Camera', 'iris', 'Aperture', 0.7, 16, 2.4, 0.1),
  ...smokeControls,
  slider('Ecology', 'anemoneGlow', 'Anemone glow', 0, 2.5, 1.1, 0.05),
  slider('Ecology', 'lavaGlow', 'Mirror underlight', 0, 2.5, 1.15, 0.05),

  { kind: 'select', group: 'Camera', key: 'flightMode', label: 'Flight mode', default: 'spline', options: FLIGHT_MODES },
  slider('Camera', 'travelSpeed', 'Travel speed (m/s)', 0, 8, 2.2, 0.1),
  slider('Camera', 'loopPeriod', 'Loop period (s)', 0, 60, 0, 1),
  slider('Camera', 'bankStrength', 'Turn banking', 0, 1, 0.45, 0.02),
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.5),
  { kind: 'select', group: 'Camera', key: 'recallSlot', label: 'Saved view', default: '0',
    showWhen: { flightMode: 'recall' },
    options: [
      { value: '0', label: 'Passage flank' },
      { value: '1', label: 'Western shoal' },
      { value: '2', label: 'Deep drift' },
      { value: '3', label: 'Overhead' },
    ] },
  { ...slider('Camera', 'freeX', 'Free X', -25, 25, 0, 0.2), showWhen: { flightMode: 'free' } },
  { ...slider('Camera', 'freeY', 'Free Y', -12, 12, 2.6, 0.1), showWhen: { flightMode: 'free' } },
  { ...slider('Camera', 'freeZ', 'Free Z', -25, 25, 5, 0.2), showWhen: { flightMode: 'free' } },
  { ...slider('Camera', 'freeYaw', 'Free yaw (°)', -180, 180, 0, 1), showWhen: { flightMode: 'free' } },
  { ...slider('Camera', 'freePitch', 'Free pitch (°)', -60, 60, -8, 1), showWhen: { flightMode: 'free' } },
  slider('Camera', 'exposure', 'Exposure', 0.2, 2.5, 1.05, 0.02),
  slider('Camera', 'fog', 'Atmosphere haze', 0, 0.18, 0.004, 0.002),

  ...apparitionControlsFor({ taa: true, reflections: 1, caustics: 'off' }),
  ...goboControls(['Rim sun', 'Ice key', 'Flank amber']),
];

const live = { garden: false, plants: 42, plantHeight: 1, plantGlow: 1.2,
  scaleVariety: 0.65, headVariety: 1, tendrilFlow: 1, species: 'ribbonfish', flightMode: 'spline', loopPeriod: 0, smokeEnabled: false, water: 1,
  grains: 160000, spores: 0.68, travelSpeed: 2.2, lifeSpeed: 1, audioDrive: 1.55, shadow: 0.82,
  impact: 1, bassForce: 1, spark: 1, release: 0.65, filament: 1, thickness: 1, lineWidth: 1,
  glassShare: 0.23, seed: 407, noiseScale: 1, scale: 1, fog: 0.004, rays: 32, anemoneGlow: 1.1 };

export const mercurialLooks: GpuShaderLook[] = [
  { id: 'mercurial-electric', label: 'Electric Reef', params: { ...live, world: 'ocean', hue: 0,
    mirrors: 72, medusae: 39, crystals: 20, nodes: 640, reach: 1.7, fusion: 0.95,
    turbulence: 0.76, spectrum: 0.82, electric: 1.4, filament: 1.24 } },
  { id: 'mercurial-abyss', label: 'Abyssal Choir', params: { ...live, world: 'ocean', hue: 92, species: 'bloom',
    seed: 927, mirrors: 24, medusae: 48, crystals: 0, nodes: 352, reach: 1.48, fusion: 0.8,
    water: 0.34, turbulence: 0.52, spectrum: 0.5, electric: 1.7, travelSpeed: 1.15,
    thickness: 1.2, filament: 1.36, rays: 128, release: 1.4 } },
  { id: 'mercurial-orbit', label: 'Pulsar Web', params: { ...live, world: 'space', hue: 55, species: 'crown',
    seed: 251, mirrors: 42, medusae: 12, crystals: 36, nodes: 1280, reach: 1.58,
    turbulence: 0.87, spectrum: 0.7, electric: 1.52, rays: 0, fog: 0.002,
    fusion: 1, audioDrive: 2.1, spark: 1.5, spores: 0.36 } },
  { id: 'mercurial-flare', label: 'Solar Melt', params: { ...live, world: 'space', hue: 134,
    seed: 1871, mirrors: 104, medusae: 0, crystals: 0, nodes: 384, reach: 2.15,
    turbulence: 1.04, spectrum: 0.29, electric: 1.42, rays: 0, fog: 0.001, fusion: 1,
    bassForce: 1.7, impact: 1.32, glassShare: 0.08, spores: 0, scale: 1.13 } },
  { id: 'mercurial-garden', label: 'Ghost Garden', params: { ...live, world: 'ocean', hue: 318,
    seed: 1409, garden: true, plants: 62, plantHeight: 1.24, plantGlow: 1.65, scaleVariety: 0.77,
    mirrors: 24, medusae: 22, crystals: 4, rays: 48, filament: 1.16, thickness: 1.28,
    nodes: 192, reach: 1.3, fusion: 0.88, water: 0.75, turbulence: 0.56, spectrum: 0.63,
    electric: 1.28, spores: 0.32, travelSpeed: 1.38, tendrilFlow: 1.26 } },
  { id: 'mercurial-xeno', label: 'Xenoliths', params: { ...live, world: 'space', hue: 26,
    seed: 621, scaleVariety: 0.61, mirrors: 14, medusae: 22, crystals: 52, rays: 64,
    nodes: 320, reach: 1.85, fog: 0.002, thickness: 1.18, tendrilFlow: 1.06, fusion: 0.8,
    turbulence: 0.77, spectrum: 0.58, electric: 1.42, audioDrive: 1.8, spores: 0.18 } },
  {
    id: 'mercurial-passage',
    label: 'Silver Migration',
    params: { ...live, world: 'ocean', nodes: 0, hue: 0, electric: 0.45, spectrum: 0.55, turbulence: 0.35, species: 'ribbonfish', travelSpeed: 2.2, lifeSpeed: 1, rays: 32, mirrors: 108, crystals: 56, flightMode: 'spline', loopPeriod: 0, water: 1.15, fusion: 0.96, anemoneGlow: 1.1, lavaGlow: 1.15 },
  },
  {
    id: 'mercurial-choir',
    label: 'Obsidian Choir',
    params: { ...live, world: 'ocean', nodes: 0, hue: 0, electric: 0.45, spectrum: 0.55, turbulence: 0.35, species: 'choir', travelSpeed: 1.4, lifeSpeed: 0.85, mirrors: 84, crystals: 13, glassShare: 0.08, water: 0.35, flightMode: 'spline', medusae: 8, spores: 0, rays: 0, loopPeriod: 0, anemoneGlow: 1.4, lavaGlow: 0.7 },
  },
  {
    id: 'mercurial-still-tide',
    label: 'Paused Flight · Living Tide',
    params: { ...live, world: 'ocean', nodes: 0, hue: 0, electric: 0.45, spectrum: 0.55, turbulence: 0.35, species: 'bloom', travelSpeed: 0, lifeSpeed: 1.2, flightMode: 'recall', recallSlot: '0', wakeStrength: 1.6, filament: 1.55, smokeEnabled: true, smokeDensity: 0.21, thickness: 1.6 },
  },
  {
    id: 'mercurial-v3-silk-reef',
    label: 'Ray-Wave Silk Reef · GI',
    params: { ...live, world: 'ocean', hue: 24, species: 'bloom', seed: 1103, mirrors: 68, medusae: 36, crystals: 28, nodes: 512, reach: 1.65, fusion: 0.92, water: 1.15, turbulence: 0.64, spectrum: 0.85, electric: 1.45, filament: 1.32, rays: 64, finish: 'cloth-silk', finishAmount: 0.86, caustics: 'full', causticStrength: 1.55, giMode: 'nrc', giStrength: 0.95, halation: 0.34, starburst: 0.28, cinematic: true, grain: 0.12 },
  },
  {
    id: 'mercurial-v3-holo-abyss',
    label: 'Holographic Abyss · HRC',
    params: { ...live, world: 'space', hue: 212, species: 'crown', seed: 1742, mirrors: 86, medusae: 24, crystals: 44, nodes: 896, reach: 1.75, fusion: 0.96, turbulence: 0.78, spectrum: 0.92, electric: 1.6, rays: 0, fog: 0.003, finish: 'holographic-foil', finishAmount: 0.9, giMode: 'hrc', giStrength: 1.0, starburst: 0.5, halation: 0.32, cinematic: true, grain: 0.1 },
  },
  {
    id: 'mercurial-v3-kintsugi-leviathan',
    label: 'Kintsugi Leviathan',
    params: { ...live, world: 'ocean', hue: 342, species: 'ribbonfish', seed: 808, garden: true, plants: 48, plantGlow: 1.55, mirrors: 96, medusae: 28, crystals: 32, nodes: 320, reach: 1.55, fusion: 0.94, water: 0.9, rays: 48, finish: 'kintsugi-gold', finishAmount: 0.88, caustics: 'auto', causticStrength: 1.45, giMode: 'nrc', giStrength: 0.9, halation: 0.38, starburst: 0.34, cinematic: true, grain: 0.14 },
  },
  {
    id: 'mercurial-v3-ukiyoe-wave',
    label: 'Ukiyo-e Deep Drift',
    params: { ...live, world: 'ocean', hue: 196, species: 'ribbonfish', seed: 519, mirrors: 78, medusae: 32, crystals: 22, nodes: 256, reach: 1.48, fusion: 0.9, water: 1.25, rays: 40, filament: 1.25, artMedium: 'woodblock', artStrength: 0.88, denoise: 0.2 },
  },
];

export const mercurialDef: GpuShaderDef = {
  id: 'forge-mercurial',
  label: 'Abyssal Drift',
  description:
    'Fly through liquid mercury, living filaments and glowing gardens, or explore alien swarms and orbital knots.',
  category: APPARITION_CATEGORY,
  paramSchema: mercurialControls,
  defaultParams: deriveDefaults(mercurialControls),
  looks: mercurialLooks,
  needsSource: false,
  nativeOnly: true,
  exactLoop: false,
  create: () => {
    throw new Error('Mercurial is drawn by the native Apparition engine');
  },
};

const num = (v: unknown, fallback: number, lo: number, hi: number) => {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function mercurialParams(values?: Record<string, unknown> | null): { forge: Record<string, any> } {
  const p: Record<string, unknown> = { ...mercurialDef.defaultParams, ...values };
  const finish = apparitionFinish(p);
  const space = p.world === 'space';
  const shadow = num(p.shadow, 0.82, 0, 1) > 0;
  const hue = num(p.hue, 0, 0, 360) / 360;
  const lights = withGobos(p, [
    { position: [1, 11, -13], target: [0.5, 0.8, -5], color: space ? [0.57, 0.29, 1] : [0.12, 0.86, 1], intensity: 1550, angle: 0.95, innerAngle: 0.45, softness: 2.0, shadow },
    { position: [12, 8.5, 9], target: [-1.5, 1.0, -7], color: [0.04, 0.32, 1.0], intensity: 420, angle: 1.05, innerAngle: 0.5, softness: 2.2, shadow },
    { position: [-9, 4.2, 6], target: [2.5, 1.2, -9], color: [1.0, 0.028, 0.32], intensity: 310, angle: 0.9, innerAngle: 0.4, softness: 1.8, shadow },
  ]);

  return {
    forge: {
      camera: {
        position: [1.2, 2.2, 8.0],
        target: [-1.0, 1.2, -4.0],
        focalLength: num(p.lens, 30, 18, 100),
        fStop: num(p.iris, 2.4, 0.7, 16),
        focusDistance: num(p.focus, 7.5, 0.5, 25),
        near: 0.15,
        far: 120,
      },
      environment: { kind: 'studio', sun: [1.12, 0.35, 40, 6] },
      smoke: forgeSmoke(p, key => Number(p[key])),
      ambient: { sky: [0.008, 0.014, 0.024], ground: [0.006, 0.004, 0.005], strips: 0.42 },
      fog: {
        density: num(p.fog, 0.004, 0, 0.18) * (space ? 0.26 : 1),
        heightFalloff: 0.015,
        anisotropy: 0.72,
        noise: 0.35,
        albedo: [0.22, 0.32, 0.44],
        ambient: 0.14,
        ground: -1.5,
        far: 55,
      },
      optics: {
        exposure: num(p.exposure, 1.05, 0.2, 2.5),
        bloom: 0.095,
        streak: 0.012,
        dispersion: 0.0022,
        shutter: 0.35,
        vignette: 0.32,
        ...apparitionOptics(p, { taa: true, reflections: 1, caustics: 'off' }),
      },
      ...(finish ? { finish } : {}),
      lights,
      producers: [
        {
          kind: 'mercurial', space, hue,
          spectrum: num(p.spectrum, 0.78, 0, 1), electric: num(p.electric, 1.24, 0, 3),
          turbulence: num(p.turbulence, 0.68, 0, 2), noiseScale: num(p.noiseScale, 1, 0.1, 3),
          shadow: num(p.shadow, 0.82, 0, 1), audioDrive: num(p.audioDrive, 1.55, 0, 3),
          bassForce: num(p.bassForce, 1, 0, 2), impact: num(p.impact, 1, 0, 2),
          spark: num(p.spark, 1, 0, 2), release: num(p.release, 0.65, 0.08, 3),
          nodes: Math.round(num(p.nodes, 640, 0, 1536)), reach: num(p.reach, 1.7, 0.2, 4),
          lineWidth: num(p.lineWidth, 1, 0.1, 4),
          seed: Math.round(num(p.seed, 407, 0, 65535)),
          species: String(p.species ?? 'ribbonfish'),
          travelSpeed: num(p.travelSpeed, 2.2, 0, 12),
          lifeSpeed: num(p.lifeSpeed, 1, 0, 4),
          loopPeriod: num(p.loopPeriod, 0, 0, 120),
          scale: num(p.scale, 1, 0.2, 2.5),
          scaleVariety: num(p.scaleVariety, 0.65, 0, 1), headVariety: num(p.headVariety, 1, 0, 1),
          tendrilFlow: num(p.tendrilFlow, 1, 0, 2),
          plants: p.garden ? Math.round(num(p.plants, 42, 1, 64)) : 0,
          plantHeight: num(p.plantHeight, 1, 0.1, 3), plantGlow: num(p.plantGlow, 1.2, 0, 3),
          mirrors: num(p.mirrors, 96, 0, 128),
          fusion: num(p.fusion, 0.89, 0, 1),
          mercuryWidth: num(p.mercuryWidth, 1, 0.3, 3), mercuryLength: num(p.mercuryLength, 1, 0.3, 4),
          mercuryDepth: num(p.mercuryDepth, 1, 0.3, 3), mercuryTrail: num(p.mercuryTrail, 0.7, 0, 2),
          mercuryBreakup: num(p.mercuryBreakup, 0.35, 0, 1),
          glassShare: num(p.glassShare, 0.23, 0, 1),
          crystals: num(p.crystals, 54, 0, 96),
          water: num(p.water, 1, 0, 2),
          medusae: num(p.medusae, 24, 0, 48),
          rays: num(p.rays, 96, 0, 256),
          filament: num(p.filament, 1, 0.1, 3),
          thickness: num(p.thickness, 1, 0.1, 4),
          wakeStrength: num(p.wakeStrength, 1.1, 0, 3),
          recoverySeconds: num(p.recoverySeconds, 3.2, 0.5, 12),
          anemoneGlow: num(p.anemoneGlow, 1.1, 0, 3),
          lavaGlow: num(p.lavaGlow, 1.15, 0, 3),
          flightMode: String(p.flightMode ?? 'spline'),
          bankStrength: num(p.bankStrength, 0.45, 0, 1.2),
          cameraRoll: num(p.cameraRoll, 0, -360, 360),
          recallSlot: Number(p.recallSlot ?? 0) || 0,
          freeX: num(p.freeX, 0, -40, 40),
          freeY: num(p.freeY, 2.6, -20, 20),
          freeZ: num(p.freeZ, 5, -40, 40),
          freeYaw: num(p.freeYaw, 0, -360, 360),
          freePitch: num(p.freePitch, -8, -75, 75),
        },
        ...(Number(p.grains) > 0 ? [plankton(num(p.grains, 160000, 0, 1000000), num(p.current, 0.24, 0, 3), num(p.grainSize, 0.006, 0.001, 0.03))] : []),
        ...(Number(p.spores) > 0 ? [thermocline(num(p.spores, 0.85, 0, 4), num(p.curl, 0.24, 0, 0.5))] : []),
      ],
    },
  };
}
