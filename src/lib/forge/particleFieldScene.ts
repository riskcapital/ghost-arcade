/**
 * Particle Field and Gravity Wells on Apparition: the GPU layer's settings as
 * a Forge scene drawn by the engine's particle field producer
 * (native-renderer/src/ghost_forge/particle_field.rs). Both instruments keep
 * their shader ids and share one set of controls (they always did); each has
 * its own defaults, so a saved layer opens as the same universe, now lit dust
 * in a real room: a shadowed key spot cuts beams through haze, the dust
 * shadows itself through its own volume, mist lies on a reflective floor,
 * the lens focuses, blooms and streaks. Gravity Wells' wells become lit glass
 * cores that bend what lies behind them and light the dust from inside, with
 * glow pulses running round their orbits.
 *
 * Old settings with no equivalent on the engine (the burst decay and audio
 * smoothing: the engine's music motion is already smoothed and eased) are
 * kept in the saved params, hidden, and still read by the browser fallback.
 */
import { deriveDefaults, type GpuShaderLook, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { apparitionControls, apparitionOptics } from './apparitionLook';
import { ENVIRONMENT_ROOMS, isEnvironmentRoom } from './environmentRooms';

type Params = Record<string, unknown>;

function slider(group: string, key: string, label: string, min: number, max: number, value: number, step = 0.01, extra: Partial<ParamControl> = {}): ParamControl {
  return { kind: 'slider', group, key, label, min, max, step, default: value, ...extra } as ParamControl;
}
const color = (group: string, key: string, label: string, value: number[], extra: Partial<ParamControl> = {}): ParamControl =>
  ({ kind: 'color', group, key, label, default: value, ...extra }) as ParamControl;

/** Shown only by the old renderer: hidden on the Specter. */
const KEPT = { showWhen: { legacyRenderer: true } };
const ORBS = { showWhen: { topology: ['sphere', 'softSphere'] } };
const LINKED = { showWhen: { connectEnabled: true } };
const mode = (m: string) => ({ showWhen: { mode: m } });

export const PARTICLE_MODES = ['galaxy', 'atomic', 'swarm', 'lattice', 'field', 'gravity'] as const;
export const PARTICLE_TOPOLOGIES = ['points', 'glow', 'streaks', 'sphere', 'softSphere'] as const;
const COLOR_MODES = ['solid', 'gradient2', 'gradient3', 'palette4', 'rainbow', 'random', 'group'] as const;
const COLOR_MAPS = ['index', 'group', 'radial', 'y-axis', 'speed', 'depth-z', 'noise'] as const;

/** The engine-wide picture controls the field uses. */
const LENS_KEYS = new Set(['taa', 'renderScale', 'giMode', 'giStrength', 'halation', 'starburst', 'denoise', 'artMedium', 'artStrength', 'cinematic', 'grain', 'tone']);

export const particleFieldControls: ParamControl[] = [
  { kind: 'select', group: 'Mode', key: 'mode', label: 'Behavior', default: 'galaxy', options: [
    { value: 'galaxy', label: 'Galaxy (spiral arms)' },
    { value: 'atomic', label: 'Atomic (orbital shells)' },
    { value: 'swarm', label: 'Swarm (flocking)' },
    { value: 'lattice', label: 'Lattice (crystal grid)' },
    { value: 'field', label: 'Field (drifting currents)' },
    { value: 'gravity', label: 'Gravity wells' },
  ] },
  { kind: 'media-source', group: 'Source', key: 'source', label: 'Source', showWhen: { mode: 'media' } } as ParamControl,

  slider('Particles', 'particleCount', 'Count', 5000, 500000, 80000, 1000),
  slider('Particles', 'baseSize', 'Size', 0.001, 0.12, 0.006, 0.0005),
  slider('Particles', 'opacity', 'Opacity', 0, 1, 1),
  slider('Particles', 'sparks', 'Glowing share', 0, 0.5, 0.06, 0.005),
  slider('Particles', 'sparkGlow', 'Glow', 0, 20, 5, 0.1),
  slider('Particles', 'selfShadow', 'Self shadow', 0, 1, 0.35),
  slider('Particles', 'scatter', 'Scatter', 0, 0.3, 0, 0.005),

  { kind: 'select', group: 'Topology', key: 'topology', label: 'Topology', default: 'glow', options: [
    { value: 'points', label: 'Points (sharp grains)' },
    { value: 'glow', label: 'Glow (stars)' },
    { value: 'streaks', label: 'Streaks (velocity trails)' },
    { value: 'sphere', label: 'Spheres (lit orbs)' },
    { value: 'softSphere', label: 'Glass spheres' },
  ] },
  slider('Topology', 'strokeLength', 'Streak length', 0.005, 0.2, 0.04, 0.001, { showWhen: { topology: 'streaks' } }),
  slider('Topology', 'strokeWidth', 'Streak width', 0.0005, 0.03, 0.004, 0.0005, { showWhen: { topology: 'streaks' } }),

  slider('Galaxy', 'galaxyArms', 'Arms', 1, 8, 4, 1, mode('galaxy')),
  slider('Galaxy', 'galaxyRotateInner', 'Inner rotation', 0, 3, 1.2, 0.01, mode('galaxy')),
  slider('Galaxy', 'galaxyRotateOuter', 'Outer rotation', 0, 3, 0.3, 0.01, mode('galaxy')),
  slider('Galaxy', 'galaxyTilt', 'Tilt', -0.5, 0.5, 0.1, 0.01, mode('galaxy')),

  slider('Atomic', 'atomicNuclei', 'Nuclei', 1, 12, 5, 1, mode('atomic')),
  slider('Atomic', 'atomicShells', 'Shells per nucleus', 1, 6, 3, 1, mode('atomic')),
  slider('Atomic', 'atomicShellSpacing', 'Shell spacing', 0.05, 0.4, 0.18, 0.005, mode('atomic')),
  slider('Atomic', 'atomicOrbitSpeed', 'Orbit speed', 0, 3, 0.8, 0.01, mode('atomic')),

  slider('Swarm', 'swarmCohesion', 'Cohesion', 0, 3, 0.6, 0.01, mode('swarm')),
  slider('Swarm', 'swarmSeparation', 'Separation', 0, 1, 0.05, 0.005, mode('swarm')),
  slider('Swarm', 'swarmAlignment', 'Alignment', 0, 3, 0.8, 0.01, mode('swarm')),
  slider('Swarm', 'swarmRange', 'Flow scale', 0.2, 5, 1.5, 0.05, mode('swarm')),

  slider('Lattice', 'latticeSize', 'Grid size', 4, 32, 16, 1, mode('lattice')),
  slider('Lattice', 'latticeSpacing', 'Spacing', 0.5, 3, 1.6, 0.01, mode('lattice')),
  slider('Lattice', 'latticeVibration', 'Vibration', 0, 0.2, 0.015, 0.001, mode('lattice')),

  slider('Field', 'windStrength', 'Wind', 0, 1, 0.2, 0.005, mode('field')),
  slider('Field', 'windScale', 'Wind scale', 0.5, 8, 2, 0.05, mode('field')),

  slider('Media', 'mediaDepthAmount', 'Depth from luma', 0, 2, 0.6, 0.01, mode('media')),
  slider('Media', 'mediaSampleScale', 'Sample scale', 0.1, 4, 1, 0.01, mode('media')),

  slider('Gravity wells', 'gravityWells', 'Wells', 1, 8, 4, 1, mode('gravity')),
  slider('Gravity wells', 'gravityStrength', 'Pull', 0, 0.8, 0.18, 0.005, mode('gravity')),
  slider('Gravity wells', 'gravityOrbit', 'Orbit speed', -2, 2, 0.45, 0.01, mode('gravity')),
  slider('Gravity wells', 'gravityCoreSize', 'Core size', 0.01, 0.35, 0.09, 0.005, mode('gravity')),
  slider('Gravity wells', 'gravityVortex', 'Vortex', -1.5, 1.5, 0.34, 0.005, mode('gravity')),
  slider('Gravity wells', 'gravityMaxVelocity', 'Velocity clamp', 0.5, 14, 5, 0.1, mode('gravity')),
  slider('Gravity wells', 'gravityAudioDrive', 'Music drive', 0, 3, 1.15, 0.05, mode('gravity')),
  slider('Gravity wells', 'gravityChaos', 'Filament chaos', 0, 1, 0.18, 0.005, mode('gravity')),
  { kind: 'select', group: 'Gravity wells', key: 'wellCores', label: 'Cores', default: 'glass', options: [
    { value: 'glass', label: 'Glass lenses' },
    { value: 'glow', label: 'Burning cores' },
    { value: 'off', label: 'Hidden' },
  ], ...mode('gravity') },
  slider('Gravity wells', 'coreGlow', 'Core light', 0, 8, 2.2, 0.05, mode('gravity')),
  slider('Gravity wells', 'lensing', 'Lensing', 1, 2.4, 1.55, 0.01, { showWhen: { mode: 'gravity', wellCores: 'glass' } }),
  color('Gravity wells', 'coreColor', 'Core color', [255, 214, 170], mode('gravity')),

  { kind: 'toggle', group: 'Connections', key: 'connectEnabled', label: 'Connections', default: true },
  slider('Connections', 'partnerCount', 'Partners per particle', 4, 32, 12, 1, LINKED),
  slider('Connections', 'localRadius', 'Local radius', 0.01, 0.5, 0.12, 0.005, LINKED),
  slider('Connections', 'bridgeRadius', 'Bridge radius', 0.05, 1.5, 0.4, 0.01, LINKED),
  color('Connections', 'colorLocal', 'Local color', [100, 255, 255], LINKED),
  color('Connections', 'colorBridge', 'Bridge color', [240, 80, 200], LINKED),
  slider('Connections', 'alphaLocal', 'Local strength', 0, 1, 0.35, 0.01, LINKED),
  slider('Connections', 'alphaBridge', 'Bridge strength', 0, 1, 0.12, 0.01, LINKED),
  slider('Connections', 'linkedShare', 'Linked particles', 0, 1, 0.15, 0.01, LINKED),

  slider('Glow chase', 'chase', 'Glow chase', 0, 4, 0.6),
  slider('Glow chase', 'chaseSpeed', 'Chase speed', -4, 4, 1.2),
  slider('Glow chase', 'chasePulses', 'Pulses a turn', 1, 8, 2, 1),

  slider('Atmosphere', 'fogDensity', 'Depth fog', 0, 3, 0.6),
  slider('Atmosphere', 'fogOpacity', 'Background', 0, 1, 0.85),
  color('Atmosphere', 'fogColor', 'Background color', [5, 5, 15]),
  slider('Atmosphere', 'haze', 'Haze', 0, 3, 0.12),
  color('Atmosphere', 'hazeColor', 'Haze color', [205, 215, 255]),
  slider('Atmosphere', 'anisotropy', 'Forward glow', -0.9, 0.9, 0.3),
  slider('Atmosphere', 'mist', 'Floor mist', 0, 1, 0.25),

  slider('Light', 'lightX', 'Key X', -2, 2, 0.4),
  slider('Light', 'lightY', 'Key Y', -2, 2, 0.6),
  slider('Light', 'lightZ', 'Key Z', -2, 2, 0.7),
  slider('Light', 'lightStrength', 'Key strength', 0, 1, 0.6),
  color('Light', 'lightColor', 'Key color', [255, 236, 214]),
  slider('Light', 'spotAngle', 'Beam angle', 5, 120, 20, 1),
  slider('Light', 'rim', 'Rim light', 0, 3, 0.5),
  color('Light', 'rimColor', 'Rim color', [150, 190, 255]),
  { kind: 'select', group: 'Light', key: 'room', label: 'Lighting room', default: 'void', options: [
    { value: 'studio', label: 'Dark studio' },
    ...ENVIRONMENT_ROOMS.map((r) => ({ value: r.value, label: r.label })),
  ] },

  slider('Sphere material', 'materialAmbient', 'Ambient', 0, 1, 0.34, 0.01, ORBS),
  slider('Sphere material', 'materialDiffuse', 'Diffuse', 0, 2, 0.92, 0.01, ORBS),
  slider('Sphere material', 'materialSpecular', 'Specular', 0, 2, 0.58, 0.01, ORBS),
  slider('Sphere material', 'materialShininess', 'Gloss', 4, 160, 56, 1, ORBS),
  slider('Sphere material', 'materialReflection', 'Reflection', 0, 1, 0.18, 0.01, ORBS),

  { kind: 'toggle', group: 'Ground', key: 'groundEnabled', label: 'Floor', default: true },
  slider('Ground', 'groundHeight', 'Floor height', -4, 0, -1.3, 0.01, { showWhen: { groundEnabled: true } }),
  color('Ground', 'groundColor', 'Floor color', [22, 24, 30], { showWhen: { groundEnabled: true } }),
  slider('Ground', 'groundGloss', 'Floor reflections', 0, 1, 0.6, 0.01, { showWhen: { groundEnabled: true } }),

  { kind: 'toggle', group: 'Audio', key: 'audioReactive', label: 'Music reactive', default: true },
  slider('Audio', 'musicResponse', 'Music response', 0, 2, 1, 0.01, { showWhen: { audioReactive: true } }),
  slider('Audio', 'burstGain', 'Hit force', 0, 3, 0.6, 0.05, { showWhen: { audioReactive: true } }),
  slider('Audio', 'burstDecay', 'Bass Burst Decay', 0.5, 8, 2.5, 0.1, KEPT),
  slider('Audio', 'shimmerStrength', 'Shimmer', 0, 0.2, 0.02, 0.001, { showWhen: { audioReactive: true } }),
  slider('Audio', 'audioSmoothing', 'Audio Smooth', 0, 0.98, 0.82, 0.01, KEPT),

  slider('Motion', 'damping', 'Damping', 0, 3, 1),

  { kind: 'select', group: 'Color', key: 'colorMode', label: 'Color mode', default: 'palette4', options: [
    { value: 'solid', label: 'Solid' },
    { value: 'gradient2', label: 'Two-stop gradient' },
    { value: 'gradient3', label: 'Three-stop gradient' },
    { value: 'palette4', label: 'Four-color palette' },
    { value: 'rainbow', label: 'Rainbow cycle' },
    { value: 'random', label: 'Random per particle' },
    { value: 'group', label: 'One color per group' },
  ] },
  { kind: 'select', group: 'Color', key: 'colorMap', label: 'Mapping', default: 'radial', options: [
    { value: 'index', label: 'Particle index' },
    { value: 'group', label: 'Cluster or group' },
    { value: 'radial', label: 'Distance from center' },
    { value: 'y-axis', label: 'Height' },
    { value: 'speed', label: 'Speed' },
    { value: 'depth-z', label: 'Depth' },
    { value: 'noise', label: 'Organic patches' },
  ] },
  slider('Color', 'colorMix', 'Mix', 0, 1, 1),
  slider('Color', 'colorMapScale', 'Map range', 0.1, 5, 1, 0.05),
  slider('Color', 'colorMapOffset', 'Map offset', -1, 1, 0),
  slider('Color', 'colorCycleSpeed', 'Cycle speed', -2, 2, 0.05),
  color('Color', 'colorA', 'Color A', [45, 105, 255]),
  color('Color', 'colorB', 'Color B', [245, 70, 165]),
  color('Color', 'colorC', 'Color C', [255, 200, 50]),
  color('Color', 'colorD', 'Color D', [50, 245, 215]),
  slider('Color', 'randomSat', 'Random saturation', 0, 1, 0.85, 0.01, { showWhen: { colorMode: 'random' } }),
  slider('Color', 'randomVal', 'Random brightness', 0.1, 2, 1, 0.01, { showWhen: { colorMode: 'random' } }),
  slider('Color', 'hueShiftSpeed', 'Hue shift speed', -1, 1, 0.02, 0.005),
  slider('Color', 'saturation', 'Saturation', 0, 2, 1.1),
  slider('Color', 'brightness', 'Brightness', 0.1, 3, 1.1),

  { kind: 'angle', group: 'Camera', key: 'rotateX', label: 'Pitch', default: 0 },
  { kind: 'angle', group: 'Camera', key: 'rotateY', label: 'Yaw', default: 0 },
  { kind: 'angle', group: 'Camera', key: 'rotateZ', label: 'Roll', default: 0 },
  slider('Camera', 'autoRotateX', 'Sway (°/s)', -180, 180, 0, 0.5),
  slider('Camera', 'autoRotateY', 'Orbit (°/s)', -180, 180, 6, 0.5),
  slider('Camera', 'autoRotateZ', 'Drift (°/s)', -180, 180, 0, 0.5),
  slider('Camera', 'fovDeg', 'Field of view', 20, 100, 50, 1),
  slider('Camera', 'cameraZ', 'Distance', 0.5, 8, 2.4, 0.05),
  slider('Camera', 'focus', 'Depth of field', 0, 1, 0.3),

  slider('Lens', 'bloom', 'Bloom', 0, 0.5, 0.12),
  slider('Lens', 'streak', 'Lens streak', 0, 0.5, 0.04),
  slider('Lens', 'dispersion', 'Chromatic fringe', 0, 0.02, 0.002, 0.0005),
  slider('Lens', 'exposure', 'Exposure', 0.1, 4, 1),
  ...apparitionControls.filter((c) => LENS_KEYS.has(c.key)).map((c) => ({ ...c, group: c.key === 'taa' || c.key === 'renderScale' ? 'Render' : c.key === 'giMode' || c.key === 'giStrength' ? 'Light' : 'Lens' })),
];

export const particleFieldDefaults = deriveDefaults(particleFieldControls);

/** Gravity Wells: the same engine with its own defaults (the old ones, plus its new settings). */
export const gravityWellsDefaults: Params = {
  ...particleFieldDefaults,
  mode: 'gravity',
  particleCount: 140000,
  baseSize: 0.010,
  opacity: 0.9,
  topology: 'glow',
  connectEnabled: true,
  partnerCount: 16,
  localRadius: 0.075,
  bridgeRadius: 0.32,
  alphaLocal: 0.18,
  alphaBridge: 0.065,
  fogDensity: 0.55,
  fogOpacity: 0.72,
  fogColor: [2, 3, 10],
  colorMode: 'palette4',
  colorMap: 'radial',
  colorMix: 1,
  colorCycleSpeed: 0.045,
  hueShiftSpeed: 0.018,
  saturation: 1.35,
  brightness: 1.45,
  colorA: [30, 90, 255],
  colorB: [255, 55, 120],
  colorC: [255, 190, 40],
  colorD: [55, 240, 255],
  colorLocal: [70, 230, 255],
  colorBridge: [255, 70, 165],
  lightX: -0.6,
  lightY: 0.8,
  lightZ: 0.35,
  lightStrength: 0.85,
  materialAmbient: 0.32,
  materialDiffuse: 1.05,
  materialSpecular: 0.78,
  materialShininess: 64,
  materialReflection: 0.22,
  fovDeg: 48,
  cameraZ: 2.7,
  autoRotateX: 1.5,
  autoRotateY: 8,
  autoRotateZ: -1,
  burstGain: 1.05,
  burstDecay: 3.0,
  shimmerStrength: 0.032,
  audioSmoothing: 0.84,
  gravityWells: 5,
  gravityStrength: 0.22,
  gravityOrbit: 0.55,
  gravityCoreSize: 0.1,
  gravityVortex: 0.48,
  gravityMaxVelocity: 6.2,
  gravityAudioDrive: 1.6,
  gravityChaos: 0.24,
  // New on Apparition.
  chase: 1.4,
  chaseSpeed: 1.6,
  chasePulses: 3,
  sparks: 0.1,
  linkedShare: 0.2,
  haze: 0.14,
  rim: 0.7,
};

/** One-click looks for Particle Field: each its own mode, light and room. */
export const PARTICLE_FIELD_LOOKS: GpuShaderLook[] = [
  { id: 'spiral-galaxy', label: 'Spiral Galaxy', params: {
    mode: 'galaxy', particleCount: 220000, baseSize: 0.004, topology: 'glow', galaxyArms: 3, galaxyRotateInner: 1.4, galaxyRotateOuter: 0.25, galaxyTilt: 0.05,
    connectEnabled: false, scatter: 0.07, sparks: 0.05, sparkGlow: 4, colorMode: 'palette4', colorMap: 'radial', colorA: [255, 236, 200], colorB: [255, 150, 90], colorC: [120, 150, 255], colorD: [70, 60, 200],
    saturation: 1.1, brightness: 1.1, room: 'void', haze: 0.12, hazeColor: [150, 170, 255], groundEnabled: false, rotateX: 38, cameraZ: 2.3, autoRotateY: 4,
    lightStrength: 0.4, rim: 0.4, bloom: 0.14, streak: 0.06, chase: 0.8, chasePulses: 3, chaseSpeed: 0.8, focus: 0.45 } },
  { id: 'electron-cloud', label: 'Electron Cloud', params: {
    mode: 'atomic', particleCount: 120000, baseSize: 0.004, topology: 'glow', atomicNuclei: 4, atomicShells: 3, atomicShellSpacing: 0.16, atomicOrbitSpeed: 1.1,
    connectEnabled: true, linkedShare: 0.08, bridgeRadius: 0.22, localRadius: 0.08, colorLocal: [120, 220, 255], colorBridge: [255, 120, 220], alphaLocal: 0.5, alphaBridge: 0.25,
    colorMode: 'palette4', colorMap: 'group', colorA: [80, 200, 255], colorB: [255, 90, 190], colorC: [255, 220, 120], colorD: [140, 255, 200], room: 'studio-softbox',
    haze: 0.25, mist: 0.4, lightStrength: 0.8, spotAngle: 26, chase: 1.2, chaseSpeed: 2, cameraZ: 2.6, rotateX: 14, bloom: 0.16 } },
  { id: 'firefly-swarm', label: 'Firefly Swarm', params: {
    mode: 'swarm', particleCount: 50000, baseSize: 0.005, topology: 'glow', swarmCohesion: 0.7, swarmAlignment: 1.2, swarmSeparation: 0.1, swarmRange: 1.1, scatter: 0.03,
    connectEnabled: false, sparks: 0.3, sparkGlow: 9, colorMode: 'gradient3', colorMap: 'speed', colorA: [255, 150, 40], colorB: [255, 220, 120], colorC: [200, 255, 160],
    saturation: 1.1, brightness: 0.9, room: 'cathedral', haze: 0.35, hazeColor: [255, 214, 180], lightColor: [255, 196, 140], lightX: -1.2, lightY: 1.4, lightZ: -0.6,
    lightStrength: 0.5, spotAngle: 30, fogColor: [8, 6, 10], mist: 0.5, groundColor: [26, 22, 20], cameraZ: 3, rotateX: 8, chase: 0.8, chaseSpeed: 0.6, focus: 0.6, bloom: 0.16 } },
  { id: 'crystal-lattice', label: 'Crystal Lattice', params: {
    mode: 'lattice', particleCount: 60000, baseSize: 0.012, topology: 'softSphere', latticeSize: 12, latticeSpacing: 1.6, latticeVibration: 0.02,
    connectEnabled: true, linkedShare: 0.12, partnerCount: 6, localRadius: 0.14, bridgeRadius: 0.3, colorLocal: [190, 230, 255], colorBridge: [150, 120, 255], alphaLocal: 0.6, alphaBridge: 0.3,
    colorMode: 'gradient3', colorMap: 'y-axis', colorA: [120, 200, 255], colorB: [230, 240, 255], colorC: [190, 140, 255], saturation: 0.9, room: 'studio-softbox',
    haze: 0.2, mist: 0.5, lightStrength: 0.9, spotAngle: 24, rotateX: 22, rotateY: 35, autoRotateY: 5, cameraZ: 3, chase: 1.6, chaseSpeed: 0.7, bloom: 0.12 } },
  { id: 'solar-wind', label: 'Solar Wind', params: {
    mode: 'field', particleCount: 150000, baseSize: 0.003, topology: 'streaks', strokeLength: 0.06, strokeWidth: 0.002, windStrength: 0.35, windScale: 1.6,
    connectEnabled: false, sparks: 0.1, sparkGlow: 7, colorMode: 'palette4', colorMap: 'speed', colorA: [255, 90, 30], colorB: [255, 170, 60], colorC: [255, 240, 200], colorD: [255, 255, 255],
    room: 'stage-rig', haze: 0.4, hazeColor: [255, 190, 140], lightColor: [255, 180, 120], lightStrength: 1, fogColor: [14, 6, 4], groundColor: [26, 16, 12],
    cameraZ: 2.2, fovDeg: 58, chase: 0, bloom: 0.22, streak: 0.12, focus: 0.55 } },
  { id: 'pearl-orbit', label: 'Pearl Orbit', params: {
    mode: 'galaxy', particleCount: 24000, baseSize: 0.018, topology: 'sphere', scatter: 0.05, galaxyArms: 2, galaxyRotateInner: 0.9, galaxyRotateOuter: 0.35,
    materialReflection: 0.8, materialShininess: 140, materialSpecular: 1.2, connectEnabled: false, colorMode: 'gradient2', colorMap: 'radial', colorA: [240, 236, 230], colorB: [200, 170, 160],
    saturation: 0.6, room: 'studio-softbox', mist: 0.45, groundColor: [10, 10, 12], groundGloss: 0.9, haze: 0.15, lightStrength: 1, spotAngle: 26, rotateX: 32,
    cameraZ: 2.8, chase: 0.4, bloom: 0.08 } },
  { id: 'v3-nrc-galaxy', label: 'Neural GI Galaxy', params: {
    mode: 'galaxy', particleCount: 240000, baseSize: 0.005, topology: 'glow', galaxyArms: 4, galaxyRotateInner: 1.35, galaxyRotateOuter: 0.3, scatter: 0.06,
    sparks: 0.12, sparkGlow: 6.5, colorMode: 'palette4', colorMap: 'radial', colorA: [255, 224, 178], colorB: [255, 96, 152], colorC: [90, 178, 255], colorD: [80, 245, 220],
    room: 'void', haze: 0.22, groundEnabled: false, rotateX: 34, cameraZ: 2.35, bloom: 0.18, streak: 0.1,
    giMode: 'nrc', giStrength: 1.0, halation: 0.42, starburst: 0.46, cinematic: true, grain: 0.14 } },
  { id: 'v3-charcoal-swarm', label: 'Charcoal Sketch Swarm', params: {
    mode: 'swarm', particleCount: 90000, baseSize: 0.008, topology: 'sphere', swarmCohesion: 0.85, swarmAlignment: 1.15, swarmRange: 1.25,
    connectEnabled: true, linkedShare: 0.16, room: 'studio-softbox', haze: 0.18, cameraZ: 2.8, rotateX: 12,
    artMedium: 'charcoal', artStrength: 0.88, denoise: 0.22 } },
];

/** Gravity Wells' looks. */
export const GRAVITY_WELLS_LOOKS: GpuShaderLook[] = [
  { id: 'event-horizon', label: 'Event Horizon', params: {
    gravityWells: 1, gravityStrength: 0.2, gravityVortex: 1.4, gravityChaos: 0.5, gravityCoreSize: 0.16, gravityOrbit: 0.1, particleCount: 220000, baseSize: 0.006,
    wellCores: 'glass', lensing: 2, coreGlow: 4, coreColor: [255, 170, 90], colorMode: 'palette4', colorA: [255, 240, 210], colorB: [255, 160, 60], colorC: [200, 60, 30], colorD: [60, 20, 40],
    colorMapScale: 1.6, brightness: 0.8, opacity: 0.7, connectEnabled: false, sparks: 0.06, sparkGlow: 5, chase: 2, chasePulses: 2, chaseSpeed: 2.4, haze: 0.15, room: 'void', groundEnabled: false,
    rotateX: 30, cameraZ: 2, autoRotateY: 3, bloom: 0.24, streak: 0.1 } },
  { id: 'binary-stars', label: 'Binary Stars', params: {
    gravityWells: 2, gravityStrength: 0.26, gravityOrbit: 0.7, gravityVortex: 0.7, gravityCoreSize: 0.12, wellCores: 'glow', coreGlow: 5, coreColor: [180, 210, 255],
    colorA: [140, 190, 255], colorB: [255, 255, 255], colorC: [255, 200, 140], colorD: [255, 120, 80], chase: 1.8, chasePulses: 2, haze: 0.3, room: 'void', groundEnabled: true,
    mist: 0.3, cameraZ: 2.6, bloom: 0.22 } },
  { id: 'neon-braid', label: 'Neon Braid', params: {
    gravityWells: 6, gravityStrength: 0.2, gravityVortex: 0.8, gravityChaos: 0.4, connectEnabled: true, linkedShare: 0.35, partnerCount: 8, alphaLocal: 0.4, alphaBridge: 0.2,
    colorLocal: [60, 255, 230], colorBridge: [255, 40, 180], colorA: [40, 255, 220], colorB: [255, 40, 170], colorC: [120, 60, 255], colorD: [255, 220, 80],
    wellCores: 'glass', room: 'neon-corridor', haze: 0.35, hazeColor: [255, 170, 230], groundColor: [10, 8, 16], chase: 2.6, chaseSpeed: 2.4, bloom: 0.18, streak: 0.08 } },
  { id: 'dark-matter', label: 'Dark Matter', params: {
    gravityWells: 4, particleCount: 300000, baseSize: 0.004, topology: 'points', colorMode: 'gradient2', colorMap: 'speed', colorA: [30, 32, 40], colorB: [210, 225, 255],
    saturation: 0.4, brightness: 1.2, sparks: 0.03, connectEnabled: false, wellCores: 'glass', lensing: 1.9, coreGlow: 1.2, coreColor: [200, 220, 255],
    room: 'studio-softbox', haze: 0.45, hazeColor: [210, 220, 255], lightStrength: 1, spotAngle: 22, mist: 0.6, fogColor: [6, 7, 10], fogOpacity: 1, chase: 0.6, focus: 0.5 } },
  { id: 'solar-forge', label: 'Solar Forge', params: {
    gravityWells: 3, gravityStrength: 0.3, gravityChaos: 0.5, topology: 'streaks', strokeLength: 0.05, wellCores: 'glow', coreGlow: 6, coreColor: [255, 150, 60],
    colorA: [255, 80, 20], colorB: [255, 150, 40], colorC: [255, 230, 160], colorD: [180, 40, 20], connectEnabled: false, sparks: 0.22, room: 'brutalist',
    haze: 0.5, hazeColor: [255, 180, 120], lightColor: [255, 170, 110], fogColor: [16, 6, 4], groundColor: [28, 18, 14], chase: 1.6, bloom: 0.24, streak: 0.1 } },
  { id: 'glass-orrery', label: 'Glass Orrery', params: {
    gravityWells: 7, gravityStrength: 0.16, gravityOrbit: 0.35, gravityCoreSize: 0.07, topology: 'sphere', particleCount: 40000, baseSize: 0.008, materialReflection: 0.7,
    wellCores: 'glass', lensing: 1.7, coreGlow: 2.5, colorA: [120, 200, 255], colorB: [255, 255, 255], colorC: [255, 210, 160], colorD: [180, 140, 255], saturation: 0.8,
    connectEnabled: true, linkedShare: 0.2, partnerCount: 4, room: 'cathedral', haze: 0.3, mist: 0.5, groundGloss: 0.85, chase: 1, cameraZ: 3, rotateX: 16, bloom: 0.12 } },
  { id: 'v3-halation-horizon', label: 'Halation Horizon · NRC', params: {
    gravityWells: 2, gravityStrength: 0.24, gravityVortex: 1.25, gravityChaos: 0.42, gravityCoreSize: 0.15, particleCount: 220000, baseSize: 0.006,
    wellCores: 'glass', lensing: 2.1, coreGlow: 4.5, coreColor: [255, 192, 118], colorMode: 'palette4', colorA: [255, 236, 196], colorB: [255, 118, 62], colorC: [176, 64, 210], colorD: [58, 178, 255],
    connectEnabled: false, sparks: 0.1, sparkGlow: 6.5, chase: 2.2, haze: 0.24, room: 'void', groundEnabled: false, rotateX: 28, cameraZ: 2.2, bloom: 0.22, streak: 0.14,
    giMode: 'nrc', giStrength: 1.0, halation: 0.46, starburst: 0.52, cinematic: true, grain: 0.14 } },
  { id: 'v3-xray-singularity', label: 'X-Ray Singularity', params: {
    gravityWells: 4, gravityStrength: 0.22, gravityVortex: 0.9, gravityCoreSize: 0.11, particleCount: 160000, baseSize: 0.007, topology: 'sphere',
    wellCores: 'glass', lensing: 1.95, coreGlow: 3.2, connectEnabled: true, linkedShare: 0.25, room: 'studio-softbox', cameraZ: 2.7, rotateX: 18,
    artMedium: 'xray', artStrength: 0.88, denoise: 0.22 } },
];

const hsl = (h: number, s: number, l: number) => {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
};

function randomFrom(looks: GpuShaderLook[], gravity: boolean, rand: () => number): Params {
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length) % list.length];
  const base = pick(looks).params;
  const hue = rand();
  const spread = 0.1 + rand() * 0.35;
  return {
    ...base,
    ...(gravity ? { gravityWells: 1 + Math.floor(rand() * 7), gravityVortex: Math.round((rand() * 2 - 0.6) * 100) / 100, wellCores: pick(['glass', 'glass', 'glow']) }
      : { mode: pick(PARTICLE_MODES) }),
    topology: pick(['points', 'glow', 'glow', 'streaks', 'sphere']),
    colorMode: pick(['palette4', 'palette4', 'gradient3', 'gradient2', 'rainbow']),
    colorMap: pick(['radial', 'speed', 'noise', 'y-axis']),
    colorA: hsl(hue, 0.9, 0.6),
    colorB: hsl((hue + spread) % 1, 0.9, 0.58),
    colorC: hsl((hue + 2 * spread) % 1, 0.85, 0.62),
    colorD: hsl((hue + 0.5) % 1, 0.8, 0.6),
    connectEnabled: rand() < 0.5,
    chase: Math.round(rand() * 250) / 100,
    room: pick(ENVIRONMENT_ROOMS.map((r) => r.value)),
  };
}

export const randomParticleField = (rand: () => number = Math.random) => randomFrom(PARTICLE_FIELD_LOOKS, false, rand);
export const randomGravityWells = (rand: () => number = Math.random) => randomFrom(GRAVITY_WELLS_LOOKS, true, rand);

const RAD = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The old camera: yaw, then pitch, then roll round the field's centre at `distance`. */
export function fieldCameraPosition(pitchDeg: number, yawDeg: number, distance: number): [number, number, number] {
  const x = pitchDeg * RAD;
  const y = yawDeg * RAD;
  return [-Math.cos(x) * Math.sin(y) * distance, Math.sin(x) * distance, Math.cos(x) * Math.cos(y) * distance];
}

export type ParticleInstrument = 'particle-field' | 'gravity-wells';

export function particleFieldSceneParams(values?: Params | null, instrument: ParticleInstrument = 'particle-field'): { forge: Record<string, unknown> } {
  const defaults = instrument === 'gravity-wells' ? gravityWellsDefaults : particleFieldDefaults;
  const p: Params = { ...defaults, ...(values ?? {}) };
  const control = (key: string) => particleFieldControls.find((c) => c.key === key);
  const n = (key: string) => {
    const c = control(key);
    const fallback = typeof defaults[key] === 'number' ? defaults[key] as number : 0;
    const v = Number(p[key]);
    if (!Number.isFinite(v)) return fallback;
    return c?.kind === 'slider' ? clamp(v, c.min, c.max) : v;
  };
  const rgb = (key: string) => {
    const d = (defaults[key] as number[]) ?? [255, 255, 255];
    const v = p[key];
    return d.map((x, i) => {
      const y = Array.isArray(v) ? Number(v[i]) : x;
      return clamp(Number.isFinite(y) ? y : x, 0, 255) / 255;
    });
  };
  const lin = (key: string) => rgb(key).map((c) => c ** 2.2);
  const pick = <T extends string>(key: string, list: readonly T[], fallback: T): T => (list as readonly string[]).includes(String(p[key])) ? p[key] as T : fallback;

  const behavior = pick('mode', PARTICLE_MODES, (defaults.mode as typeof PARTICLE_MODES[number]) ?? 'galaxy');
  const topology = pick('topology', PARTICLE_TOPOLOGIES, 'glow');
  const count = Math.round(n('particleCount'));
  const size = n('baseSize');
  const gravity = behavior === 'gravity';
  const wells = gravity ? Math.round(n('gravityWells')) : 0;
  const cores = gravity ? pick('wellCores', ['glass', 'glow', 'off'] as const, 'glass') : 'off';
  const coreCount = cores === 'off' ? 0 : wells;

  // How each topology is drawn: grains, glowing grains, stretched shards, orbs.
  // Orbs and shards are drawn one by one (glass ones traced): a few thousand carry the look.
  const orbs = topology === 'sphere' ? Math.min(count, 5000) : topology === 'softSphere' ? Math.min(count, 3000) : 0;
  const shards = topology === 'streaks' ? Math.min(count, 6000) : 0;
  // Atomic nuclei are packed balls of lit spheres.
  const nucleusBalls = behavior === 'atomic' ? Math.min(count, Math.round(n('atomicNuclei')) * 90) : 0;
  const spheres = coreCount + orbs + nucleusBalls;
  const linked = p.connectEnabled !== false ? Math.round(Math.min(count, 24000) * n('linkedShare')) : 0;
  const glow = topology === 'glow' ? 1 : topology === 'points' ? 0.25 : 0.6;

  // Where the particles start and what draws them (target modes, flows, flocking).
  const center = [0, 0, 0];
  let start: Record<string, unknown> = { shape: 'ball', size: 1, center };
  let target = [0, 0, 0, 0];
  let target2 = [1, 0, 0, 0];
  let curl = [0, 1, 0, 0];
  let drift = [0, 0, 0, 1.5];
  let swirl = [0, 1, 0, 0];
  let swirlCenter = [...center, 0];
  let atoms = [0, 0, 0, 0];
  let atoms2 = [0, 0, 0, 0];
  let boids = [0, 0, 0, 0];
  let spin = [0, 0, 1, 0];
  let agents = 0;
  let nuclei: number[][] = [];
  let groups = 16;
  let driverGroup = 7;
  let half = 1.5;
  switch (behavior) {
    case 'galaxy':
      start = { shape: 'galaxy', size: 1, center, n: Math.round(n('galaxyArms')), m: n('galaxyTilt') };
      target = [5, 30, 0, 0];
      target2 = [9, 0, 0, 0];
      spin = [n('galaxyRotateInner'), n('galaxyRotateOuter'), 1, 0];
      groups = Math.round(n('galaxyArms'));
      half = 1.25;
      break;
    case 'atomic': {
      const k = Math.round(n('atomicNuclei'));
      const spacing = n('atomicShellSpacing');
      nuclei = Array.from({ length: k }, (_, i) => [Math.cos(i / k * 2 * Math.PI) * 0.5, 0, Math.sin(i / k * 2 * Math.PI) * 0.5, spacing]);
      target = [2, 26, 0, 0];
      target2 = [8, 0, 0, 0];
      atoms = [k, 0, n('atomicOrbitSpeed') * 2, 1];
      atoms2 = [Math.round(n('atomicShells')), 0.35, 0.4, 0.35];
      driverGroup = 6;
      half = 0.6 + Math.round(n('atomicShells')) * spacing + 0.2;
      break;
    }
    case 'swarm':
      agents = Math.min(count, 20000);
      boids = [n('swarmAlignment'), n('swarmCohesion'), n('swarmSeparation') * 8, 1.4];
      curl = [0.4, n('swarmRange'), 0.3, 0.3];
      drift = [0.06, 0.03, 0.08, 1.2];
      swirl = [0, 1, 0, 0.18];
      swirlCenter = [...center, n('swarmCohesion') * 0.4];
      start = { shape: 'sheet', size: 1.2, center };
      break;
    case 'lattice':
      start = { shape: 'lattice', size: n('latticeSpacing'), center, n: Math.round(n('latticeSize')) };
      target = [5, 30, 0, 0];
      target2 = [9, 0, 0, 0];
      spin = [0, 0, 1, n('latticeVibration')];
      half = Math.max(1, n('latticeSpacing') * 0.6 + 0.2);
      break;
    case 'field':
      curl = [n('windStrength') * 3, n('windScale'), 0.12, 0.35];
      drift = [0.05, 0.03, 0.07, 1.5];
      swirlCenter = [...center, 0.12];
      start = { shape: 'ball', size: 1, center };
      break;
    case 'gravity':
      start = { shape: 'wells', size: 1, center, n: wells };
      drift = [0, 0, 0, 6];
      // A gentle hold toward the centre, so a hit never throws the dust out for good.
      swirl = [0, 1, 0, 1e-4];
      swirlCenter = [...center, 0.25];
      groups = wells;
      half = 1.9;
      break;
  }

  if (n('scatter') > 0) start = { ...start, jitter: n('scatter') };

  // Colour: the old modes and mappings, on a stop palette.
  const colorMode = COLOR_MODES.indexOf(pick('colorMode', COLOR_MODES, 'palette4')) + 1;
  const map = pick('colorMap', COLOR_MAPS, 'radial');
  const driver = { index: 10, group: driverGroup, radial: 5, 'y-axis': 2, speed: 1, 'depth-z': 8, noise: 9 }[map];
  const reactive = p.audioReactive !== false;

  // The orbs: lit and coated (spheres) or glass (glass spheres); a gravity well's core is glass or burning.
  const shine = (n('materialShininess') - 4) / 156;
  const glass = cores === 'glass' || (cores === 'off' && topology === 'softSphere');
  const sphere = glass ? [0, 0.02, 0.6, 2] : [n('materialReflection'), clamp(0.6 - shine * 0.55, 0.04, 1), clamp(n('materialSpecular') / 2, 0, 1), 0];
  const sphere2 = glass
    ? [gravity ? n('lensing') : 1.45, 0.6, 0.05, gravity ? 4 : 2]
    : [1.5, 1, 0.12, cores === 'glow' ? 2 : 0];

  const field: Record<string, unknown> = {
    kind: 'particleField',
    count,
    seed: 7,
    start,
    target,
    target2,
    curl,
    drift,
    swirl,
    swirlCenter,
    atoms,
    atoms2,
    boids,
    sph: [6, 0, 0, 0],
    phys: [0, -50, 0, n('damping')],
    spin,
    agents,
    cell: 0.08,
    ...(nuclei.length ? { nuclei } : {}),
    ...(gravity ? {
      wells: [wells, n('gravityOrbit'), n('gravityCoreSize'), n('gravityVortex')],
      wells2: [n('gravityStrength'), n('gravityChaos'), n('gravityMaxVelocity'), n('gravityAudioDrive')],
      cores: cores === 'off' ? 0 : Math.min(4, wells),
      coreIntensity: n('coreGlow') * 1.6,
      coreColor: lin('coreColor'),
      coreSize: Math.max(0.05, n('gravityCoreSize')),
    } : {}),
    modes: {
      grains: true,
      grainSize: clamp(size * 0.5, 0.0005, 0.05),
      spheres: spheres / count,
      sphereSize: gravity && coreCount && !orbs ? [n('gravityCoreSize'), n('gravityCoreSize')]
        : nucleusBalls && !orbs ? [0.012, 0.022] : [size * 0.7, size * 1.8],
      meshes: shards / count,
      meshSize: [n('strokeWidth'), n('strokeWidth') * 1.6],
      links: linked / count,
      linkSize: size * 0.5,
    },
    sphere,
    sphere2,
    traceDistance: 4,
    meshShape: 'octahedron',
    mesh: [0, 0.4, 0, 0],
    mesh2: [1, n('strokeLength') * 24, 0.5 * glow, 0],
    conn: [Math.min(n('bridgeRadius'), 0.8), Math.round(n('partnerCount')), 0.9, 1.6],
    linkNear: [...lin('colorLocal').map((c) => c * n('alphaLocal') * 3), n('localRadius') / Math.max(n('bridgeRadius'), 1e-3)],
    linkFar: [...lin('colorBridge').map((c) => c * n('alphaBridge') * 3), 1],
    palette: { a: [0.5, 0.5, 0.5, driver], b: [0.5, 0.5, 0.5, n('colorMapScale')], c: [1, 1, 1, 0], d: [0, 0.33, 0.67, n('colorMapOffset')] },
    ramp: {
      a: [...rgb('colorA'), colorMode],
      b: [...rgb('colorB'), n('colorCycleSpeed')],
      c: [...rgb('colorC'), n('randomSat')],
      d: [...rgb('colorD'), n('randomVal')],
      adjust: [n('saturation'), n('brightness'), n('hueShiftSpeed'), n('colorMix')],
      groups: [groups, 0, 0, 0],
    },
    chase: [n('chase'), n('chaseSpeed'), Math.round(n('chasePulses')), gravity ? 1 : 0],
    look: [n('sparks') * glow, n('sparkGlow'), 1, 0.35],
    look2: [n('opacity'), 0.04, 1, 0.6],
    look3: [n('anisotropy') * 0.5, 0.35, 1, Math.min(0.6, n('shimmerStrength') * 6)],
    volumeCenter: center,
    volumeHalf: half,
    volumeRes: 72,
    density: n('selfShadow') * 0.04 * (80000 / Math.max(count, 5000)),
    extinction: 6,
    occlusion: 1,
    musicGain: reactive ? n('musicResponse') : 0,
    shockGain: n('burstGain') * (gravity ? 0.25 : 0.5),
    shockOrigin: center,
  };

  // The camera, as the old instrument framed the field.
  const distance = n('cameraZ');
  const position = fieldCameraPosition(n('rotateX'), n('rotateY'), distance);
  const dof = n('focus');
  const sway = Math.abs(n('autoRotateX')) + Math.abs(n('autoRotateZ'));

  // The key: where the old light was, as a shadowed spot with its beam.
  const axis = [n('lightX'), n('lightY'), n('lightZ')];
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  const dir = len < 1e-4 ? [0.4, 0.6, 0.7].map((v) => v / Math.hypot(0.4, 0.6, 0.7)) : axis.map((v) => v / len);
  const reach = 5.5;
  const key = dir.map((v) => v * reach);
  const angle = clamp(n('spotAngle') * 0.5 * RAD, 0.03, 1.2);
  const lights: Array<Record<string, unknown>> = [
    { position: key, target: center, color: lin('lightColor'), intensity: n('lightStrength') * 700, angle, innerAngle: angle * 0.35, softness: 1.4, shadow: true },
  ];
  if (n('rim') > 0) {
    lights.push({ position: [-key[0] * 0.5, reach * 0.5, -reach * 0.9], target: center, color: lin('rimColor'), intensity: n('rim') * 260,
      angle: 0.36, innerAngle: 0.16, softness: 1.2, shadow: false });
  }
  const room = String(p.room ?? 'void');
  const ambient = n('materialAmbient');
  const fill = lin('rimColor').map((c) => c * 0.012 + ambient * 0.012);
  const ground = n('groundHeight');
  const groundOn = p.groundEnabled !== false;
  const background = rgb('fogColor');
  const opacity = n('fogOpacity');
  const producers: Array<Record<string, unknown>> = [];
  if (groundOn) {
    producers.push({ kind: 'primitive', shape: 'plane', position: [0, ground, 0], scale: [60, 1, 60], shadow: false,
      material: { albedo: lin('groundColor'), roughness: clamp(0.6 - n('groundGloss') * 0.5, 0.05, 1), metallic: 0, fade: Math.max(6, distance * 2.5) } });
  }
  producers.push(field);

  return {
    forge: {
      camera: {
        position,
        target: center,
        fovY: n('fovDeg'),
        roll: -n('rotateZ'),
        focusDistance: distance,
        fStop: 22 * (1.4 / 22) ** dof,
        ...(n('autoRotateY') !== 0 || sway > 0 ? { motion: { orbit: clamp(n('autoRotateY') * RAD, -3, 3), drift: Math.min(10, sway * 0.05) } } : {}),
      },
      environment: isEnvironmentRoom(room) ? { kind: room, intensity: 0.6 } : { kind: 'studio', sun: [0, 0, 0, 0] },
      ambient: { sky: fill, ground: fill.map((c) => c * 0.4), strips: 0.1 },
      lights,
      fog: {
        density: n('haze') * 0.13 + n('fogDensity') * 0.012,
        anisotropy: n('anisotropy'),
        noise: 0.6,
        heightFalloff: 0.2,
        albedo: rgb('hazeColor'),
        ambient: 0.002,
        ground,
        far: Math.max(12, distance * 4),
        ...(groundOn && n('mist') > 0 ? { mist: n('mist') * 0.6 } : {}),
      },
      optics: {
        bloom: n('bloom'),
        streak: n('streak'),
        dispersion: n('dispersion'),
        exposure: n('exposure'),
        vignette: 0.3,
        maxCoc: dof > 0 ? 18 : 0,
        ambientOcclusion: 0,
        softShadows: true,
        ...apparitionOptics(p, { taa: true, reflections: 0.5 }),
        ssr: groundOn ? n('groundGloss') : 0,
        background: opacity < 1 ? { fill: opacity, color: background, glow: 2.5 } : background.map((c) => c ** 2.2),
      },
      producers,
    },
  };
}
