/**
 * Planet on Apparition: the GPU layer's settings as a Forge scene the core's
 * planet producer traces (native-renderer/src/ghost_forge/planet.rs). The
 * shader id stays `planet` and every setting the old instrument had keeps
 * its key and meaning, so a saved layer opens as the same world, now lit by
 * real air, weather, ring and moon shadows and finished by the Apparition
 * lens (bloom, streak, dispersion, temporal AA, the resolution governor).
 */
import { deriveDefaults, type GpuShaderLook, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { apparitionControls, apparitionOptics } from './apparitionLook';

function slider(group: string, key: string, label: string, min: number, max: number, value: number, step = 0.01): ParamControl {
  return { kind: 'slider', group, key, label, min, max, step, default: value };
}

export const PLANET_FAMILIES = ['earth', 'mars', 'jupiter', 'saturn', 'ember', 'glacier'] as const;
export type PlanetFamily = (typeof PLANET_FAMILIES)[number];

/** The engine-wide picture controls a planet uses (no surfaces to finish or reflect). */
const LENS_KEYS = new Set(['taa', 'renderScale', 'giMode', 'giStrength', 'halation', 'starburst', 'denoise', 'artMedium', 'artStrength', 'cinematic', 'grain', 'tone']);

export const planetControls: ParamControl[] = [
  { kind: 'select', group: 'Planet', key: 'planet', label: 'Planet', default: 'earth', options: [
    { value: 'earth', label: 'Earth' },
    { value: 'mars', label: 'Mars' },
    { value: 'jupiter', label: 'Jupiter' },
    { value: 'saturn', label: 'Saturn' },
    { value: 'ember', label: 'Ember world' },
    { value: 'glacier', label: 'Ice moon' },
  ] },
  slider('Planet', 'rotationSpeed', 'Spin speed (°/s)', -30, 30, 4, 0.1),
  { kind: 'angle', group: 'Planet', key: 'rotationOffset', label: 'Rotation offset', default: 0 },
  slider('Planet', 'axialTilt', 'Axial tilt (°)', -60, 60, 12, 0.5),
  slider('Planet', 'emission', 'Self-emission', 0, 1.5, 0.35),
  slider('Planet', 'outerGlow', 'Outer glow', 0, 2, 0),

  { kind: 'color', group: 'Surface', key: 'landColor', label: 'Land color', default: [110, 175, 70] },
  { kind: 'color', group: 'Surface', key: 'oceanColor', label: 'Ocean color', default: [14, 52, 120] },
  slider('Surface', 'oceanGloss', 'Ocean glint', 0, 1, 0.7),
  { kind: 'color', group: 'Surface', key: 'shorelineColor', label: 'Shoreline glow color', default: [60, 230, 220] },
  slider('Surface', 'shorelineIntensity', 'Shoreline glow', 0, 5, 1.6, 0.05),
  slider('Surface', 'shorelineWidth', 'Shoreline width', 0.005, 0.1, 0.04, 0.001),
  slider('Surface', 'cityLights', 'City lights', 0, 3, 1),
  { kind: 'color', group: 'Surface', key: 'cityColor', label: 'City light color', default: [255, 196, 130] },

  slider('Clouds', 'cloudCoverage', 'Cloud coverage', 0, 1, 0.65),
  slider('Clouds', 'cloudThickness', 'Cloud thickness', 0.5, 4, 1.8, 0.05),
  slider('Clouds', 'cloudSpeed', 'Cloud speed', 0, 3, 0.7),
  { kind: 'color', group: 'Clouds', key: 'cloudColor', label: 'Cloud color', default: [255, 255, 255] },
  slider('Clouds', 'storms', 'Storm systems', 0, 1.5, 0.6),
  slider('Clouds', 'cloudShadows', 'Cloud shadows', 0, 1, 0.7),
  slider('Clouds', 'lightning', 'Lightning on hits', 0, 2, 1),

  slider('Atmosphere', 'atmosphereHeight', 'Atmosphere thickness', 0, 0.3, 0.06, 0.005),
  slider('Atmosphere', 'atmosphereGlow', 'Atmosphere glow', 0, 3, 1),
  { kind: 'color', group: 'Atmosphere', key: 'atmosphereColor', label: 'Atmosphere color', default: [255, 255, 255] },
  slider('Atmosphere', 'auroraStrength', 'Aurora', 0, 2, 0.8),
  { kind: 'color', group: 'Atmosphere', key: 'auroraColor', label: 'Aurora color', default: [40, 255, 130] },

  { kind: 'select', group: 'Rings and moons', key: 'rings', label: 'Rings', default: 'auto', options: [
    { value: 'auto', label: 'Saturn only' },
    { value: 'on', label: 'On' },
    { value: 'off', label: 'Off' },
  ] },
  slider('Rings and moons', 'ringInner', 'Ring inner radius', 1.05, 2.5, 1.25),
  slider('Rings and moons', 'ringOuter', 'Ring outer radius', 1.5, 4, 2.3),
  slider('Rings and moons', 'ringOpacity', 'Ring opacity', 0, 1, 0.95),
  slider('Rings and moons', 'ringDetail', 'Ring detail', 0, 1.5, 1),
  { kind: 'color', group: 'Rings and moons', key: 'ringColor', label: 'Ring tint', default: [255, 255, 255] },
  slider('Rings and moons', 'moons', 'Moons', 0, 3, 0, 1),
  slider('Rings and moons', 'moonSize', 'Moon size', 0.04, 0.4, 0.16),
  slider('Rings and moons', 'moonDistance', 'Moon orbit', 1.4, 6, 2.6),
  slider('Rings and moons', 'moonSpeed', 'Moon speed', -1, 1, 0.12),

  { kind: 'angle', group: 'Sun', key: 'sunYaw', label: 'Sun yaw', default: -45 },
  { kind: 'angle', group: 'Sun', key: 'sunPitch', label: 'Sun pitch', default: 15 },
  slider('Sun', 'sunBrightness', 'Sun brightness', 0, 3, 1),
  { kind: 'color', group: 'Sun', key: 'sunColor', label: 'Sunlight color', default: [255, 246, 232] },
  { kind: 'toggle', group: 'Sun', key: 'sunDisc', label: 'Show the sun', default: true },

  slider('Sky', 'starDensity', 'Star density', 0, 2, 1),
  slider('Sky', 'milkyWay', 'Milky Way', 0, 2, 1),
  slider('Sky', 'nebula', 'Nebula', 0, 2, 0.5),
  { kind: 'color', group: 'Sky', key: 'nebulaColorA', label: 'Nebula color', default: [150, 60, 210] },
  { kind: 'color', group: 'Sky', key: 'nebulaColorB', label: 'Nebula filaments', default: [40, 170, 210] },

  slider('Music', 'audioResponse', 'Music response', 0, 2, 1),

  { kind: 'select', group: 'Camera', key: 'cameraMove', label: 'Camera move', default: 'still', options: [
    { value: 'still', label: 'Still' },
    { value: 'orbit', label: 'Orbit' },
    { value: 'drift', label: 'Drift' },
    { value: 'breathe', label: 'Push in and out' },
  ] },
  slider('Camera', 'moveSpeed', 'Move speed', 0, 3, 1),
  slider('Camera', 'cameraDistance', 'Distance', 1.05, 8, 4),
  slider('Camera', 'fovDeg', 'Field of view', 15, 90, 50, 1),
  { kind: 'angle', group: 'Camera', key: 'cameraYaw', label: 'Yaw', default: 0 },
  { kind: 'angle', group: 'Camera', key: 'cameraPitch', label: 'Pitch', default: 0 },
  slider('Camera', 'planetX', 'Planet X', -3, 3, 0),
  slider('Camera', 'planetY', 'Planet Y', -3, 3, 0),

  slider('Lens', 'bloom', 'Bloom', 0, 0.5, 0.07),
  slider('Lens', 'streak', 'Lens streak', 0, 0.5, 0.06),
  slider('Lens', 'dispersion', 'Chromatic fringe', 0, 0.02, 0.002, 0.0005),
  slider('Lens', 'exposure', 'Exposure', 0.1, 3, 1),
  slider('Lens', 'vignette', 'Vignette', 0, 1.5, 0.35),
  ...apparitionControls.filter((c) => LENS_KEYS.has(c.key)).map((c) => ({ ...c, group: c.key === 'taa' || c.key === 'renderScale' ? 'Render' : 'Lens' })),
];

export const planetDefaults = deriveDefaults(planetControls);

/** One-click looks: each a different world and light, from the defaults. */
export const PLANET_LOOKS: GpuShaderLook[] = [
  { id: 'blue-marble', label: 'Blue Marble', params: { planet: 'earth', axialTilt: 20, moons: 1, moonDistance: 2.3, cameraDistance: 5.2, fovDeg: 60, sunYaw: -60, sunPitch: 12, cameraPitch: 8, nebula: 0.35 } },
  { id: 'night-lights', label: 'Night Lights', params: { planet: 'earth', sunYaw: 120, sunPitch: 10, cityLights: 2, auroraStrength: 1.6, cloudCoverage: 0.5, cameraDistance: 3.1, cameraPitch: 18, atmosphereGlow: 1.4, storms: 1, bloom: 0.1, moons: 0 } },
  { id: 'eclipse', label: 'Eclipse', params: { planet: 'earth', sunYaw: 178, sunPitch: 2, sunBrightness: 2.2, atmosphereGlow: 2.2, atmosphereHeight: 0.08, cityLights: 1.6, cameraDistance: 4.6, bloom: 0.16, streak: 0.18, nebula: 0.8, milkyWay: 1.4 } },
  { id: 'red-dust', label: 'Red Dust', params: { planet: 'mars', cloudCoverage: 0.1, cloudColor: [230, 170, 130], storms: 0.3, atmosphereHeight: 0.035, moons: 2, moonSize: 0.07, moonDistance: 2.1, moonSpeed: 0.3, moonColor: [150, 130, 115], sunYaw: -70, sunPitch: 20, cameraDistance: 4.4, nebula: 0.25, axialTilt: 25 } },
  { id: 'gas-giant', label: 'Storm Giant', params: { planet: 'jupiter', cloudCoverage: 0.35, cloudColor: [255, 236, 210], storms: 1.2, lightning: 1.6, moons: 3, moonSize: 0.1, moonDistance: 2.4, axialTilt: 4, sunYaw: -100, sunPitch: 8, cameraDistance: 5.6, fovDeg: 62, atmosphereHeight: 0.04 } },
  { id: 'ringworld', label: 'Ringworld', params: { planet: 'saturn', axialTilt: 26, cameraPitch: 14, cameraYaw: 18, cameraDistance: 6.4, fovDeg: 64, ringOuter: 2.6, moons: 1, moonDistance: 3.2, moonSize: 0.09, sunYaw: -120, sunPitch: 22, cloudCoverage: 0.25, streak: 0.12 } },
  { id: 'ember', label: 'Ember World', params: { planet: 'ember', emission: 0.9, cloudCoverage: 0.4, cloudColor: [90, 80, 78], atmosphereColor: [255, 180, 150], atmosphereGlow: 1.3, sunYaw: 140, sunPitch: 6, sunBrightness: 0.8, storms: 0.8, lightning: 1.4, bloom: 0.14, nebula: 0.7, nebulaColorA: [210, 60, 40], nebulaColorB: [250, 140, 60], cameraDistance: 3.6 } },
  { id: 'glacier', label: 'Ice Moon', params: { planet: 'glacier', cloudCoverage: 0.1, atmosphereHeight: 0.02, auroraStrength: 1.2, auroraColor: [80, 180, 255], rings: 'on', ringOpacity: 0.55, ringInner: 1.5, ringOuter: 2.1, ringColor: [180, 210, 255], sunYaw: -30, sunPitch: 25, axialTilt: 30, cameraPitch: 10, cameraDistance: 5.4, fovDeg: 60, nebulaColorA: [60, 90, 220], nebulaColorB: [120, 230, 255] } },
  { id: 'v3-anamorphic-eclipse', label: 'Anamorphic Eclipse · Halation', params: { planet: 'earth', sunYaw: 176, sunPitch: 3, sunBrightness: 2.4, atmosphereGlow: 2.4, atmosphereHeight: 0.085, cityLights: 1.8, cameraDistance: 4.5, bloom: 0.16, streak: 0.22, nebula: 0.85, milkyWay: 1.45, halation: 0.48, starburst: 0.52, cinematic: true, grain: 0.16, tone: 'punchy' } },
  { id: 'v3-woodblock-cosmos', label: 'Woodblock Cosmos', params: { planet: 'saturn', axialTilt: 24, rings: 'on', ringOuter: 2.55, cameraDistance: 6.2, fovDeg: 62, sunYaw: -115, sunPitch: 20, cloudCoverage: 0.28, artMedium: 'woodblock', artStrength: 0.88, denoise: 0.2 } },
  { id: 'v3-thermal-exoplanet', label: 'Thermal Exoplanet', params: { planet: 'ember', emission: 1.05, storms: 1.1, lightning: 1.6, atmosphereGlow: 1.6, cameraDistance: 3.8, bloom: 0.18, artMedium: 'thermal', artStrength: 0.86, halation: 0.34 } },
];

const linear = (rgb: unknown, fallback: number[]): number[] =>
  fallback.map((d, i) => {
    const v = Array.isArray(rgb) ? Number(rgb[i]) : d;
    return (Math.min(255, Math.max(0, Number.isFinite(v) ? v : d)) / 255) ** 2.2;
  });

const RAD = Math.PI / 180;

/** Old Planet's sun and camera angles: `(sin yaw cos pitch, sin pitch, -cos yaw cos pitch)`. */
export function planetDirection(yawDeg: number, pitchDeg: number): [number, number, number] {
  const y = yawDeg * RAD;
  const p = pitchDeg * RAD;
  return [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
}

/** The world's family index in the core (planet.rs `family`). */
export function planetFamily(value: unknown): number {
  const i = PLANET_FAMILIES.indexOf(String(value ?? 'earth').trim().toLowerCase() as PlanetFamily);
  return i < 0 ? 0 : i;
}

export function planetSceneParams(values?: Record<string, unknown> | null): { forge: Record<string, unknown> } {
  const p = values ?? {};
  const control = (key: string) => planetControls.find((c) => c.key === key);
  const n = (key: string) => {
    const c = control(key);
    const fallback = c && 'default' in c && typeof c.default === 'number' ? c.default : 0;
    const v = Number(p[key] ?? fallback);
    if (!Number.isFinite(v)) return fallback;
    // Angles are free (old layers saved any number of turns); sliders clamp.
    return c?.kind === 'slider' ? Math.min(c.max, Math.max(c.min, v)) : v;
  };
  const color = (key: string) => {
    const c = control(key);
    return linear(p[key], c?.kind === 'color' ? c.default : [255, 255, 255]);
  };
  const family = planetFamily(p.planet);
  const distance = n('cameraDistance');
  // Old Planet's camera: on a sphere round the origin, looking at it; its FOV
  // spanned the frame's height at half scale, kept here exactly.
  const pitch = Math.max(-89, Math.min(89, ((n('cameraPitch') + 540) % 360) - 180));
  const eye = planetDirection(n('cameraYaw'), pitch).map((v) => v * distance);
  const fovY = 2 * Math.atan(0.5 * Math.tan((n('fovDeg') * RAD) / 2)) / RAD;
  const center = [n('planetX'), n('planetY'), 0];
  const toCenter = Math.hypot(eye[0] - center[0], eye[1] - center[1], eye[2] - center[2]);
  const speed = n('moveSpeed');
  const move = String(p.cameraMove ?? 'still');
  const motion = move === 'orbit' ? { orbit: 0.04 * speed }
    : move === 'drift' ? { drift: 0.12 * speed }
    : move === 'breathe' ? { dolly: Math.min(distance - 1.2, 0.18 * distance) * Math.min(1, speed), period: 24 / Math.max(0.2, speed) }
    : null;
  const rings = String(p.rings ?? 'auto');
  const ringsOn = rings === 'on' || (rings === 'auto' && family === 3);
  // Aurorae where there is a magnetosphere to light them.
  const auroraFamilies = new Set([0, 2, 3, 5]);
  const music = n('audioResponse');
  return {
    forge: {
      camera: {
        position: eye,
        target: [0, 0, 0],
        fovY,
        focusDistance: Math.max(0.1, toCenter - 1),
        fStop: 16,
        ...(motion ? { motion } : {}),
      },
      environment: { kind: 'studio', sun: [0, 0, 0, 0] },
      ambient: { sky: [0, 0, 0], ground: [0, 0, 0], strips: 0 },
      lights: [],
      fog: { density: 0 },
      optics: {
        bloom: n('bloom'),
        streak: n('streak'),
        dispersion: n('dispersion'),
        exposure: n('exposure'),
        vignette: n('vignette'),
        maxCoc: 0,
        ...apparitionOptics(p, { taa: true, reflections: 0 }),
        ssr: 0,
      },
      producers: [
        {
          kind: 'planet',
          family,
          center,
          spin: n('rotationSpeed') * RAD,
          spinOffset: n('rotationOffset') * RAD,
          tilt: n('axialTilt') * RAD,
          sun: planetDirection(n('sunYaw'), n('sunPitch')),
          sunColor: color('sunColor'),
          sunPower: 1.5 * n('sunBrightness'),
          sunDisc: p.sunDisc === false ? 0 : 1,
          emission: n('emission'),
          outerGlow: n('outerGlow'),
          stars: n('starDensity'),
          milkyWay: n('milkyWay') * Math.min(1, n('starDensity') + 0.25),
          nebula: n('nebula'),
          nebulaA: color('nebulaColorA'),
          nebulaB: color('nebulaColorB'),
          land: color('landColor'),
          shore: color('shorelineColor'),
          shoreIntensity: n('shorelineIntensity'),
          shoreWidth: n('shorelineWidth'),
          ocean: color('oceanColor'),
          gloss: n('oceanGloss'),
          cloud: color('cloudColor'),
          coverage: n('cloudCoverage'),
          thickness: n('cloudThickness'),
          cloudSpeed: n('cloudSpeed') * 0.035,
          storms: n('storms'),
          cloudShadow: n('cloudShadows'),
          lightning: n('lightning'),
          atmosphere: color('atmosphereColor'),
          atmosphereHeight: n('atmosphereHeight'),
          atmosphereGlow: n('atmosphereGlow'),
          aurora: auroraFamilies.has(family) ? n('auroraStrength') : 0,
          auroraColor: color('auroraColor'),
          auroraHeight: 0.05,
          cityLights: n('cityLights'),
          cityColor: color('cityColor'),
          ringInner: n('ringInner'),
          ringOuter: Math.max(n('ringOuter'), n('ringInner') + 0.05),
          ringOpacity: ringsOn ? n('ringOpacity') : 0,
          ringDetail: n('ringDetail'),
          ringColor: color('ringColor'),
          moons: Math.round(n('moons')),
          moonSize: n('moonSize'),
          moonDistance: n('moonDistance'),
          moonSpeed: n('moonSpeed'),
          moonColor: linear(p.moonColor, [160, 156, 150]),
          audio: music,
        },
      ],
    },
  };
}
