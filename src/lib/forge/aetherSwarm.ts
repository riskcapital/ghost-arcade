import type { LiveEmitterSet } from '$lib/control/liveEmitters';
import { deriveDefaults, type GpuShaderDef, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { APPARITION_CATEGORY } from './apparition';
import { apparitionControls, apparitionOptics } from './apparitionLook';
import { goboControls, withGobos } from './forgeGobo';
import { forgeSmoke, smokeControls } from './forgeSmoke';

function slider(
  group: string,
  key: string,
  label: string,
  min: number,
  max: number,
  value: number,
  step = 0.01,
): ParamControl {
  return { kind: 'slider', group, key, label, min, max, step, default: value };
}

const EMITTER_OPTIONS = [
  { value: 'clusterWells', label: 'Cluster Wells' },
  { value: 'sphere', label: 'Sphere Shell' },
  { value: 'ring', label: 'Orbital Ring' },
  { value: 'fountain', label: 'Kinetic Fountain' },
  { value: 'ribbon', label: 'Lissajous Ribbon' },
  { value: 'volume', label: 'Stage Volume' },
  { value: 'vortexDisc', label: 'Spiral Galaxy' },
  { value: 'burst', label: 'Supernova Burst' },
];

const RENDER_MODE_OPTIONS = [
  { value: 'hybrid', label: 'Hybrid (Spheres + Volumetrics)' },
  { value: 'spheres', label: '3D PBR Spheres' },
  { value: 'volumetric', label: 'Volumetric Clouds' },
  { value: 'streaks', label: 'Kinetic Streaks' },
];

const COLOR_MODE_OPTIONS = [
  { value: 'cluster', label: 'By Cluster' },
  { value: 'palette', label: 'Palette Flow' },
  { value: 'velocity', label: 'Velocity Spectrum' },
  { value: 'temperature', label: 'Thermal Blackbody' },
  { value: 'iridescent', label: 'Spectral Prism' },
];

const controls: ParamControl[] = [
  // Emitter
  { kind: 'select', group: 'Emitter', key: 'emitter', label: 'Emitter shape', default: 'clusterWells', options: EMITTER_OPTIONS },
  slider('Emitter', 'count', 'Particle count', 2000, 120000, 28000, 1000),
  slider('Emitter', 'emitterRadius', 'Emitter radius', 0.25, 4.5, 1.35),
  slider('Emitter', 'emitterSpread', 'Emitter spread', 0.05, 1.8, 0.55),
  slider('Emitter', 'initialSpeed', 'Launch speed', 0, 5, 0.78),
  slider('Emitter', 'life', 'Lifetime (s)', 1.5, 20, 6.0, 0.1),
  slider('Emitter', 'burst', 'Burst surge', 0, 2, 0),

  // Motion
  slider('Motion', 'speed', 'Flow speed', 0, 3, 0.85),
  slider('Motion', 'curlStrength', 'Curl turbulence', 0, 4, 1.05),
  slider('Motion', 'curlScale', 'Curl scale', 0.15, 2.5, 0.72),
  slider('Motion', 'vortexStrength', 'Vortex spin', -4, 4, 0.65),
  slider('Motion', 'vortexPull', 'Vortex pull', -1, 2.5, 0.35),
  slider('Motion', 'gravity', 'Gravity', -3, 4, 0),
  slider('Motion', 'drag', 'Air drag', 0.08, 3, 0.72),
  slider('Motion', 'fluidDrag', 'Fluid coupling', 0, 2.5, 0.45),
  slider('Motion', 'audio', 'Audio response', 0, 3.5, 1.2),
  slider('Motion', 'memory', 'Release', 0, 0.92, 0.62),

  // Clusters
  slider('Clusters', 'clusterCount', 'Cluster nuclei', 0, 16, 5, 1),
  slider('Clusters', 'clusterCohesion', 'Cohesion', 0, 5, 1.75),
  slider('Clusters', 'clusterOrbit', 'Orbital swirl', -4.5, 4.5, 1.55),
  slider('Clusters', 'clusterSpread', 'Constellation span', 0.3, 4, 1.45),
  slider('Clusters', 'clusterSpeed', 'Orbit speed', 0, 2, 0.38),
  slider('Clusters', 'clusterRadius', 'Shell radius', 0.12, 1.5, 0.42),
  slider('Clusters', 'clusterMigration', 'Bridge filaments', 0, 1, 0.3),

  // Volumetrics & Trails
  { kind: 'select', group: 'Volumetrics', key: 'renderMode', label: 'Render mode', default: 'hybrid', options: RENDER_MODE_OPTIONS },
  slider('Volumetrics', 'sphereShare', 'Sphere share', 0, 1, 0.36),
  slider('Volumetrics', 'volSize', 'Cloud puff size', 0.04, 0.75, 0.24),
  slider('Volumetrics', 'volOpacity', 'Cloud density', 0, 0.85, 0.36),
  slider('Volumetrics', 'volDensity', 'Cloud weight', 0.1, 2.2, 0.82),
  slider('Volumetrics', 'volScatter', 'Mie backlighting', 0, 1, 0.75),
  slider('Volumetrics', 'volBillow', 'Cloud billow', 0, 1, 0.75),
  slider('Volumetrics', 'streakLength', 'Streak length', 0.1, 2.5, 0.68),
  slider('Volumetrics', 'brightness', 'Radiance', 0.2, 3.5, 1.3),

  // Spheres & Finish
  slider('Spheres', 'sphereSize', 'Sphere radius', 0.01, 0.14, 0.04, 0.002),
  slider('Spheres', 'sphereSizeVar', 'Size variety', 0, 1, 0.68),
  slider('Spheres', 'sphereMetallic', 'Metallic', 0, 1, 0.88),
  slider('Spheres', 'sphereRoughness', 'Roughness', 0.04, 0.9, 0.14),
  slider('Spheres', 'sphereClearcoat', 'Clearcoat', 0, 1, 0.78),
  slider('Spheres', 'sphereIridescence', 'Iridescence', 0, 1, 0.52),
  slider('Spheres', 'filmThicknessNm', 'Film thickness (nm)', 140, 900, 430, 5),
  slider('Spheres', 'sphereSss', 'Subsurface glow', 0, 1, 0.2),
  slider('Spheres', 'sphereGlow', 'Core emission', 0, 5, 0.58),
  { kind: 'toggle', group: 'Spheres', key: 'sphereShadows', label: 'Cast shadows', default: true },

  // Color
  { kind: 'select', group: 'Color', key: 'colorMode', label: 'Color mode', default: 'cluster', options: COLOR_MODE_OPTIONS },
  { kind: 'color', group: 'Color', key: 'colorA', label: 'Primary color', default: [46, 178, 255] },
  { kind: 'color', group: 'Color', key: 'colorB', label: 'Accent color', default: [255, 138, 62] },
  { kind: 'color', group: 'Color', key: 'colorC', label: 'Highlight color', default: [236, 244, 255] },

  // Stage & Atmosphere
  { kind: 'toggle', group: 'Stage', key: 'floor', label: 'Reflective floor', default: true },
  slider('Stage', 'haze', 'Stage haze', 0, 1, 0.18),
  ...smokeControls,
  ...goboControls(['Warm key', 'Cyan rim', 'Amber back']),
  ...apparitionControls,

  // Camera & Optics
  slider('Camera', 'orbit', 'Orbit angle', -3.14, 3.14, 0.35),
  slider('Camera', 'orbitSpeed', 'Auto orbit', -1.5, 1.5, 0.14),
  slider('Camera', 'distance', 'Distance (m)', 2.2, 11, 4.9),
  slider('Camera', 'height', 'Height (m)', 0.4, 4.2, 1.95),
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.1),
  slider('Camera', 'lens', 'Lens (mm)', 20, 105, 36, 1),
  slider('Camera', 'focus', 'Focus (m)', 1.5, 10, 4.9),
  slider('Camera', 'aperture', 'Aperture', 1.2, 16, 3.6, 0.1),
  slider('Camera', 'bloom', 'Bloom', 0, 1, 0.45),
  slider('Camera', 'streak', 'Anamorphic streak', 0, 0.8, 0.22),
  slider('Camera', 'exposure', 'Exposure', 0.2, 2.5, 1.18),
];

export const aetherSwarmDef: GpuShaderDef = {
  id: 'forge-particles',
  label: 'Aether Swarm',
  category: APPARITION_CATEGORY,
  nativeOnly: true,
  exactLoop: false,
  needsSource: false,
  description:
    'GPU particle studio combining ray-traced 3D PBR spheres, backlit volumetric nebula clouds, kinetic streaks, 8 emitter topologies, and up to 16 orbiting clusters.',
  paramSchema: controls,
  defaultParams: deriveDefaults(controls),
  looks: [
    { id: 'nebula-pearls', label: 'Nebula Pearls', params: {} },
    {
      id: 'quicksilver-clusters',
      label: 'Quicksilver Clusters',
      params: {
        renderMode: 'spheres',
        emitter: 'clusterWells',
        count: 26000,
        clusterCount: 8,
        clusterCohesion: 2.6,
        clusterOrbit: 2.1,
        clusterSpread: 1.55,
        clusterRadius: 0.34,
        clusterMigration: 0.42,
        sphereSize: 0.048,
        sphereSizeVar: 0.78,
        sphereMetallic: 0.98,
        sphereRoughness: 0.06,
        sphereClearcoat: 1.0,
        sphereIridescence: 0.72,
        filmThicknessNm: 360,
        sphereGlow: 0.22,
        colorMode: 'iridescent',
        colorA: [215, 228, 245],
        colorB: [130, 195, 255],
        colorC: [255, 240, 220],
        exposure: 1.15,
      },
    },
    {
      id: 'volumetric-cloud',
      label: 'Volumetric Cloud',
      params: {
        renderMode: 'volumetric',
        emitter: 'volume',
        count: 22000,
        emitterRadius: 1.75,
        clusterCount: 4,
        clusterCohesion: 1.25,
        clusterOrbit: 0.95,
        curlStrength: 1.55,
        curlScale: 0.55,
        volSize: 0.42,
        volOpacity: 0.62,
        volDensity: 1.15,
        volScatter: 0.92,
        volBillow: 0.95,
        brightness: 1.45,
        colorMode: 'palette',
        colorA: [72, 138, 232],
        colorB: [255, 168, 108],
        colorC: [248, 244, 255],
        haze: 0.28,
      },
    },
    {
      id: 'solar-fountain',
      label: 'Solar Fountain',
      params: {
        renderMode: 'hybrid',
        emitter: 'fountain',
        count: 34000,
        emitterRadius: 1.2,
        emitterSpread: 0.75,
        initialSpeed: 2.65,
        life: 4.8,
        gravity: 2.85,
        drag: 0.32,
        curlStrength: 0.72,
        vortexStrength: 0.55,
        clusterCount: 0,
        sphereShare: 0.46,
        sphereSize: 0.036,
        sphereMetallic: 0.9,
        sphereRoughness: 0.16,
        sphereGlow: 1.35,
        volSize: 0.22,
        volOpacity: 0.22,
        streakLength: 1.15,
        colorMode: 'temperature',
        colorA: [196, 48, 24],
        colorB: [255, 152, 42],
        colorC: [255, 246, 214],
        bloom: 0.62,
        streak: 0.36,
      },
    },
    {
      id: 'spiral-nebula',
      label: 'Spiral Nebula',
      params: {
        renderMode: 'hybrid',
        emitter: 'vortexDisc',
        count: 42000,
        emitterRadius: 1.85,
        emitterSpread: 0.48,
        initialSpeed: 1.1,
        vortexStrength: 2.25,
        vortexPull: 0.62,
        curlStrength: 0.85,
        clusterCount: 3,
        clusterCohesion: 0.65,
        clusterOrbit: 1.4,
        sphereShare: 0.28,
        sphereSize: 0.032,
        sphereIridescence: 0.65,
        sphereGlow: 0.85,
        volSize: 0.28,
        volOpacity: 0.42,
        volScatter: 0.82,
        colorMode: 'velocity',
        colorA: [48, 64, 210],
        colorB: [216, 72, 232],
        colorC: [120, 235, 255],
        height: 2.65,
        distance: 5.5,
      },
    },
    {
      id: 'porcelain-swarm',
      label: 'Porcelain Swarm',
      params: {
        renderMode: 'spheres',
        emitter: 'ribbon',
        count: 18000,
        emitterRadius: 1.65,
        emitterSpread: 0.45,
        initialSpeed: 1.05,
        curlStrength: 0.9,
        vortexStrength: 0.35,
        clusterCount: 6,
        clusterCohesion: 1.45,
        clusterOrbit: 1.25,
        sphereSize: 0.056,
        sphereSizeVar: 0.72,
        sphereMetallic: 0.08,
        sphereRoughness: 0.24,
        sphereClearcoat: 1.0,
        sphereIridescence: 0.26,
        sphereSss: 0.88,
        sphereGlow: 0.14,
        colorMode: 'palette',
        colorA: [246, 236, 224],
        colorB: [148, 220, 198],
        colorC: [255, 192, 160],
        exposure: 1.22,
        bloom: 0.26,
      },
    },
    {
      id: 'kinetic-trails',
      label: 'Kinetic Trails',
      params: {
        renderMode: 'streaks',
        emitter: 'ring',
        count: 38000,
        emitterRadius: 1.6,
        emitterSpread: 0.42,
        initialSpeed: 2.1,
        curlStrength: 2.15,
        curlScale: 0.88,
        vortexStrength: 1.85,
        vortexPull: 0.55,
        drag: 0.48,
        clusterCount: 4,
        clusterCohesion: 1.35,
        clusterOrbit: 2.65,
        clusterMigration: 0.65,
        volSize: 0.22,
        streakLength: 1.85,
        brightness: 1.75,
        colorMode: 'velocity',
        colorA: [36, 148, 255],
        colorB: [64, 255, 198],
        colorC: [255, 232, 152],
        bloom: 0.68,
        streak: 0.45,
      },
    },
    {
      id: 'pulse-supernova',
      label: 'Pulse Supernova',
      params: {
        renderMode: 'hybrid',
        emitter: 'burst',
        count: 45000,
        emitterRadius: 0.95,
        emitterSpread: 0.9,
        initialSpeed: 1.95,
        life: 4.5,
        burst: 0.85,
        curlStrength: 1.65,
        vortexStrength: 0.85,
        clusterCount: 7,
        clusterCohesion: 1.1,
        clusterOrbit: 1.8,
        clusterSpread: 1.85,
        audio: 2.4,
        memory: 0.45,
        sphereShare: 0.34,
        sphereSize: 0.04,
        sphereGlow: 1.45,
        volSize: 0.28,
        volOpacity: 0.32,
        volScatter: 0.86,
        brightness: 1.65,
        colorMode: 'temperature',
        colorA: [255, 42, 118],
        colorB: [255, 162, 54],
        colorC: [164, 234, 255],
        bloom: 0.65,
        streak: 0.4,
      },
    },
  ],
  create: () => {
    throw new Error('Aether Swarm requires the native Apparition engine');
  },
};

function linearRgb(raw: unknown, fallback: [number, number, number]): [number, number, number] {
  const src = Array.isArray(raw) && raw.length >= 3 ? raw : fallback;
  return [0, 1, 2].map((i) => {
    const v = Number(src[i]);
    const clamped = Math.min(255, Math.max(0, Number.isFinite(v) ? v : fallback[i]));
    return (clamped / 255) ** 2.2;
  }) as [number, number, number];
}

export function aetherSwarmParams(
  values?: Record<string, unknown> | null,
  live?: LiveEmitterSet | null,
) {
  const p = values ?? {};
  const n = (key: string): number => {
    const ctrl = controls.find((c) => c.key === key);
    if (ctrl?.kind !== 'slider') throw new Error(`Missing slider control: ${key}`);
    const v = Number(p[key] ?? ctrl.default);
    return Number.isFinite(v) ? Math.min(ctrl.max, Math.max(ctrl.min, v)) : ctrl.default;
  };
  const sel = (key: string, fallback: string): string => {
    const v = p[key];
    return typeof v === 'string' && v.trim() ? v.trim() : fallback;
  };
  const flag = (key: string, fallback: boolean): boolean =>
    typeof p[key] === 'boolean' ? (p[key] as boolean) : fallback;

  const colorA = linearRgb(p.colorA, [46, 178, 255]);
  const colorB = linearRgb(p.colorB, [255, 138, 62]);
  const colorC = linearRgb(p.colorC, [236, 244, 255]);

  const orbit = n('orbit');
  const dist = n('distance');
  const height = n('height');
  const target: [number, number, number] = [0, 1.45, 0];
  const camPos: [number, number, number] = [Math.sin(orbit) * dist, height, Math.cos(orbit) * dist];

  const forces = (live?.emitters ?? []).slice(0, 4).map((e) => ({
    position: [e.x * 2.2, 1.45 + e.y * 1.4, 0],
    strength: Math.min(18, (e.repel ? -1 : 1) * (4.5 + e.force * 8.5 + 0.6 * Math.abs(e.vx))),
  }));

  const life = n('life');
  const producers: Record<string, unknown>[] = [];
  if (flag('floor', true)) {
    producers.push({
      kind: 'primitive',
      shape: 'plane',
      position: [0, 0, 0],
      scale: [14, 1, 14],
      shadow: false,
      material: {
        albedo: [0.022, 0.026, 0.036],
        roughness: 0.2,
        metallic: 0.24,
        clearcoat: 0.65,
        fade: 6.5,
      },
    });
  }

  producers.push({
    kind: 'particleSystem',
    count: Math.round(n('count')),
    emitter: sel('emitter', 'clusterWells'),
    emitterPos: [0, 1.45, 0],
    emitterRadius: n('emitterRadius'),
    emitterSpread: n('emitterSpread'),
    initialSpeed: n('initialSpeed'),
    lifeMin: life * 0.72,
    lifeMax: life * 1.45,
    rate: 1.0,
    burst: n('burst'),
    seed: 42,
    speed: n('speed'),
    curlStrength: n('curlStrength'),
    curlScale: n('curlScale'),
    curlSpeed: 0.35,
    vortexStrength: n('vortexStrength'),
    vortexPull: n('vortexPull'),
    gravity: n('gravity'),
    drag: n('drag'),
    fluidDrag: n('fluidDrag'),
    boundsRadius: 4.4,
    audio: n('audio'),
    memory: n('memory'),
    clusterCount: Math.round(n('clusterCount')),
    clusterCohesion: n('clusterCohesion'),
    clusterOrbit: n('clusterOrbit'),
    clusterSpread: n('clusterSpread'),
    clusterSpeed: n('clusterSpeed'),
    clusterRadius: n('clusterRadius'),
    clusterMigration: n('clusterMigration'),
    renderMode: sel('renderMode', 'hybrid'),
    sphereShare: n('sphereShare'),
    sphereSize: n('sphereSize'),
    sphereSizeVar: n('sphereSizeVar'),
    sphereMetallic: n('sphereMetallic'),
    sphereRoughness: n('sphereRoughness'),
    sphereClearcoat: n('sphereClearcoat'),
    sphereIridescence: n('sphereIridescence'),
    filmThicknessNm: n('filmThicknessNm'),
    filmIor: 1.48,
    sphereSss: n('sphereSss'),
    sphereGlow: n('sphereGlow'),
    sphereShadows: flag('sphereShadows', true),
    volSize: n('volSize'),
    volOpacity: n('volOpacity'),
    volDensity: n('volDensity'),
    volScatter: n('volScatter'),
    volBillow: n('volBillow'),
    streakLength: n('streakLength'),
    brightness: n('brightness'),
    colorMode: sel('colorMode', 'cluster'),
    colorA,
    colorB,
    colorC,
    forces,
    swirl: Boolean(live?.swirl),
    shake: Number(live?.shake ?? 0),
  });

  const lights = withGobos(
    [
      {
        position: [-3.6, 4.7, 3.2],
        target,
        color: [1.0, 0.92, 0.82],
        intensity: 34,
        angle: 46,
        innerAngle: 20,
        softness: 1.6,
        shadow: true,
      },
      {
        position: [3.8, 3.8, -2.2],
        target,
        color: [0.38, 0.76, 1.0],
        intensity: 30,
        angle: 50,
        innerAngle: 22,
        softness: 1.6,
        shadow: true,
      },
      {
        position: [0.3, 2.9, -4.5],
        target,
        color: [1.0, 0.48, 0.24],
        intensity: 32,
        angle: 48,
        innerAngle: 20,
        softness: 1.6,
        shadow: false,
      },
    ],
    p,
  );

  const optics = apparitionOptics(
    {
      bloom: n('bloom'),
      streak: n('streak'),
      dispersion: 0.0028,
      exposure: n('exposure'),
      shutter: 0.35,
      vignette: 0.22,
      dither: 1,
    },
    p,
  );

  const smoke = forgeSmoke(p);

  return {
    forge: {
      camera: {
        position: camPos,
        target,
        roll: n('cameraRoll'),
        focalLength: n('lens'),
        fStop: n('aperture'),
        focusDistance: n('focus'),
      },
      cameraMotion: {
        orbit: n('orbitSpeed'),
      },
      ambient: {
        sky: [0.02, 0.03, 0.052],
        ground: [0.008, 0.008, 0.012],
        strips: 0.38,
      },
      fog: {
        density: n('haze') * 0.11,
        heightFalloff: 0.22,
        anisotropy: 0.68,
        noise: 0.55,
        albedo: [0.9, 0.94, 1.0],
        ambient: 0.04,
        ground: 0.0,
        far: 40,
      },
      ...(smoke ? { smoke } : {}),
      optics,
      lights,
      producers,
    },
  };
}
