/**
 * Volumetric Nodes on Apparition: the GPU layer's settings as a Forge scene
 * the core's nodes producer draws (native-renderer/src/ghost_forge/nodes.rs).
 * The shader id stays `volumetric-balls` and every setting the old
 * instrument had keeps its key, range and default, so a saved layer opens as
 * the same field, now made of real glass, chrome, lacquer and lantern nodes,
 * lit by shadowed spots through haze and floor mist, joined by glowing
 * filaments with a travelling pulse, and finished by the Apparition lens.
 *
 * Old settings the engine now governs (the haze march, the shadow volume and
 * the transparency depth), and the ones its physical lights and tonemap
 * replace (specular, coat roughness, decay, tonemap), are kept in the saved
 * params, unused and hidden here; the browser fallback still reads them.
 */
import { deriveDefaults, type GpuShaderLook, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { apparitionControls, apparitionOptics } from './apparitionLook';
import { ENVIRONMENT_ROOMS, isEnvironmentRoom } from './environmentRooms';

function slider(group: string, key: string, label: string, min: number, max: number, value: number, step = 0.01, extra: Partial<ParamControl> = {}): ParamControl {
  return { kind: 'slider', group, key, label, min, max, step, default: value, ...extra } as ParamControl;
}

/** Shown only by the old renderer: hidden on the Specter. */
const KEPT = { showWhen: { legacyRenderer: true } };

export const NODE_GEOMETRIES = ['sphere', 'cube', 'rounded', 'octahedron', 'capsule', 'torus'] as const;
export const NODE_LAYOUTS = ['cluster', 'orbital', 'column', 'cavern', 'lattice'] as const;

/** The engine-wide picture controls the field uses. */
const LENS_KEYS = new Set(['taa', 'renderScale', 'giMode', 'giStrength', 'halation', 'starburst', 'denoise', 'artMedium', 'artStrength', 'cinematic', 'grain', 'tone']);

export const volumetricNodesControls: ParamControl[] = [
  { kind: 'select', group: 'Nodes', key: 'geometry', label: 'Shape', default: 'sphere', options: [
    { value: 'sphere', label: 'Sphere' },
    { value: 'cube', label: 'Cube' },
    { value: 'rounded', label: 'Rounded box' },
    { value: 'octahedron', label: 'Octahedron' },
    { value: 'capsule', label: 'Capsule' },
    { value: 'torus', label: 'Torus' },
  ] },
  { kind: 'select', group: 'Nodes', key: 'layout', label: 'Layout', default: 'cluster', options: [
    { value: 'cluster', label: 'Cluster' },
    { value: 'orbital', label: 'Orbital' },
    { value: 'column', label: 'Column' },
    { value: 'cavern', label: 'Cavern' },
    { value: 'lattice', label: 'Lattice' },
  ] },
  slider('Nodes', 'sphereCount', 'Node count', 24, 1200, 260, 4),
  slider('Nodes', 'radiusScale', 'Node size', 0.01, 0.24, 0.058, 0.001),
  slider('Nodes', 'radiusVariance', 'Size variation', 0, 1, 0.6),
  slider('Nodes', 'roundness', 'Edge rounding', 0, 1, 0.45, 0.01, { showWhen: { geometry: 'rounded' } }),
  slider('Nodes', 'spinRate', 'Tumble', 0, 4, 0.5),
  slider('Nodes', 'spread', 'Spread', 0.25, 2.8, 1.2),
  slider('Nodes', 'depth', 'Depth', 0.25, 3.5, 1.3),

  slider('Materials', 'glassShare', 'Glass nodes', 0, 1, 0.3),
  slider('Materials', 'chromeShare', 'Chrome nodes', 0, 1, 0.15),
  slider('Materials', 'lanternShare', 'Lanterns', 0, 1, 0.08),
  slider('Materials', 'lanternGlow', 'Lantern glow', 0, 10, 3, 0.05),
  slider('Materials', 'glassGlow', 'Glass glow', 0, 4, 1),
  slider('Materials', 'glassFilm', 'Glass sheen', 0, 1, 0.25),
  slider('Materials', 'opacity', 'Node opacity', 0, 1, 1),
  slider('Materials', 'roughness', 'Roughness', 0.03, 1, 0.22),
  slider('Materials', 'metalness', 'Metalness', 0, 1, 0.15),
  slider('Materials', 'diffuse', 'Diffuse', 0, 2, 1.5),
  slider('Materials', 'specular', 'Specular', 0, 3, 1.4, 0.01, KEPT),
  slider('Materials', 'reflection', 'Reflections', 0, 2, 0.45),
  slider('Materials', 'clearCoat', 'Clear coat', 0, 1, 0.4),
  slider('Materials', 'coatRoughness', 'Coat Roughness', 0.03, 1, 0.1, 0.01, KEPT),
  slider('Materials', 'rim', 'Rim light', 0, 2, 0.35),
  slider('Materials', 'aoStrength', 'Contact shadow', 0, 2, 0.85),

  { kind: 'select', group: 'Filaments', key: 'connectMode', label: 'Filaments', default: 'cylinder', options: [
    { value: 'off', label: 'Off' },
    { value: 'line', label: 'Fine lines' },
    { value: 'cylinder', label: 'Glass tubes' },
  ] },
  slider('Filaments', 'connectDistance', 'Reach', 0.04, 1.2, 0.45, 0.005, { showWhen: { connectMode: ['line', 'cylinder'] } }),
  slider('Filaments', 'maxLinks', 'Links per node', 0, 8, 4, 1, { showWhen: { connectMode: ['line', 'cylinder'] } }),
  slider('Filaments', 'edgeThickness', 'Thickness', 0.001, 0.05, 0.011, 0.0005, { showWhen: { connectMode: ['line', 'cylinder'] } }),
  slider('Filaments', 'edgeOpacity', 'Strength', 0, 1, 0.7, 0.01, { showWhen: { connectMode: ['line', 'cylinder'] } }),
  slider('Filaments', 'filamentGlow', 'Glow', 0, 8, 1.5, 0.05, { showWhen: { connectMode: ['line', 'cylinder'] } }),
  { kind: 'select', group: 'Filaments', key: 'edgeColorMode', label: 'Color', default: 'gradient', options: [
    { value: 'own', label: 'Own color' },
    { value: 'endpoints', label: 'From the nodes' },
    { value: 'gradient', label: 'Gradient along' },
  ], showWhen: { connectMode: ['line', 'cylinder'] } },
  { kind: 'color', group: 'Filaments', key: 'edgeColor', label: 'Filament color', default: [150, 205, 255], showWhen: { connectMode: ['line', 'cylinder'], edgeColorMode: 'own' } },
  slider('Filaments', 'edgeFade', 'Fade with length', 0, 1, 0.55, 0.01, { showWhen: { connectMode: ['line', 'cylinder'] } }),
  slider('Filaments', 'chase', 'Glow chase', 0, 3, 0.8, 0.01, { showWhen: { connectMode: ['line', 'cylinder'] } }),
  slider('Filaments', 'chaseSpeed', 'Chase speed', 0, 3, 0.6, 0.01, { showWhen: { connectMode: ['line', 'cylinder'] } }),

  slider('Motion', 'motion', 'Motion', 0, 2.5, 0.7),
  slider('Motion', 'swirl', 'Swirl', -2, 2, 0.42),
  slider('Motion', 'pull', 'Center pull', -0.5, 1.5, 0.34),
  slider('Motion', 'chaos', 'Chaos', 0, 2, 0.38),
  slider('Motion', 'flowScale', 'Flow scale', 0.2, 4, 1.15),
  slider('Motion', 'damping', 'Damping', 0, 5, 1.55),
  slider('Motion', 'separation', 'Separation', 0, 2, 0.65),

  { kind: 'color', group: 'Palette', key: 'colorA', label: 'Color A', default: [70, 170, 255] },
  { kind: 'color', group: 'Palette', key: 'colorB', label: 'Color B', default: [255, 78, 166] },
  { kind: 'color', group: 'Palette', key: 'colorC', label: 'Color C', default: [255, 218, 94] },
  { kind: 'color', group: 'Palette', key: 'colorD', label: 'Color D', default: [84, 255, 214] },
  slider('Palette', 'colorCycle', 'Color cycle', -0.35, 0.35, 0.018, 0.001),
  slider('Palette', 'saturation', 'Saturation', 0, 2, 1.3),
  slider('Palette', 'brightness', 'Brightness', 0, 3, 1.08),

  { kind: 'select', group: 'Light', key: 'room', label: 'Lighting room', default: 'studio-softbox', options: [
    { value: 'studio', label: 'Dark studio' },
    ...ENVIRONMENT_ROOMS.map((r) => ({ value: r.value, label: r.label })),
  ] },
  slider('Light', 'lightX', 'Key X', -2, 2, -0.72),
  slider('Light', 'lightY', 'Key Y', -2, 2, 1.22),
  slider('Light', 'lightZ', 'Key Z', -2, 2, -0.22),
  slider('Light', 'lightDistance', 'Key distance', 1, 12, 5.5, 0.05),
  slider('Light', 'lightStrength', 'Key strength', 0, 8, 4.2),
  { kind: 'color', group: 'Light', key: 'lightColor', label: 'Key color', default: [255, 238, 214] },
  slider('Light', 'spotAngle', 'Beam angle', 5, 180, 34, 1),
  slider('Light', 'spotSoftness', 'Beam softness', 0.01, 1, 0.85),
  slider('Light', 'lightDecay', 'Decay', 0, 4, 0.5, 0.01, KEPT),
  slider('Light', 'ambient', 'Ambient', 0, 1, 0.09),
  { kind: 'color', group: 'Light', key: 'fillColor', label: 'Fill color', default: [86, 122, 178] },
  slider('Light', 'fillStrength', 'Fill strength', 0, 2, 0.5),
  { kind: 'color', group: 'Light', key: 'rimColor', label: 'Rim color', default: [150, 200, 255] },

  slider('Haze', 'mediumDensity', 'Haze', 0, 3, 0.5),
  { kind: 'color', group: 'Haze', key: 'mediumColor', label: 'Haze color', default: [214, 226, 255] },
  slider('Haze', 'anisotropy', 'Forward glow', -0.9, 0.9, 0.55),
  slider('Haze', 'mediumHeight', 'Height falloff', 0, 2, 0.2),
  slider('Haze', 'mediumNoise', 'Texture', 0, 1, 0.5),
  slider('Haze', 'mist', 'Floor mist', 0, 1, 0.3),
  slider('Haze', 'shadowDensity', 'Shadow Density', 0, 8, 6.5, 0.01, KEPT),
  slider('Haze', 'marchSteps', 'March Steps', 8, 128, 40, 1, KEPT),
  { kind: 'select', group: 'Haze', key: 'shadowRes', label: 'Shadow Volume', default: '48', options: [
    { value: '32', label: '32³ (fast)' },
    { value: '48', label: '48³' },
    { value: '64', label: '64³' },
    { value: '80', label: '80³ (sharp)' },
  ], ...KEPT },
  slider('Haze', 'sphereHits', 'Transparency Depth', 1, 6, 3, 1, KEPT),

  slider('Atmosphere', 'fogDensity', 'Depth fog', 0, 2.5, 0.16),
  { kind: 'color', group: 'Atmosphere', key: 'fogColor', label: 'Background color', default: [12, 16, 30] },
  slider('Atmosphere', 'backgroundOpacity', 'Background', 0, 1, 1),
  slider('Atmosphere', 'envStrength', 'Room light', 0, 3, 0.6),
  slider('Atmosphere', 'exposure', 'Exposure', 0.1, 4, 1.05),
  { kind: 'select', group: 'Atmosphere', key: 'tonemap', label: 'Tonemap', default: 'agx', options: [
    { value: 'agx', label: 'AgX' },
    { value: 'aces', label: 'ACES' },
    { value: 'none', label: 'None' },
  ], ...KEPT },
  slider('Atmosphere', 'vignette', 'Vignette', 0, 1, 0.55),

  { kind: 'toggle', group: 'Ground', key: 'groundEnabled', label: 'Floor', default: true },
  slider('Ground', 'groundHeight', 'Floor height', -4, 1, -1.55, 0.01, { showWhen: { groundEnabled: true } }),
  { kind: 'color', group: 'Ground', key: 'groundColor', label: 'Floor color', default: [40, 44, 54], showWhen: { groundEnabled: true } },
  slider('Ground', 'groundRoughness', 'Floor roughness', 0.03, 1, 0.38, 0.01, { showWhen: { groundEnabled: true } }),

  { kind: 'toggle', group: 'Music', key: 'audioReactive', label: 'Music reactive', default: true },
  slider('Music', 'musicResponse', 'Music response', 0, 2, 1, 0.01, { showWhen: { audioReactive: true } }),
  slider('Music', 'bassPulse', 'Bass swell', 0, 3, 1.05, 0.01, { showWhen: { audioReactive: true } }),
  slider('Music', 'trebleSparkle', 'Sparkle on hits', 0, 1, 0.32, 0.01, { showWhen: { audioReactive: true } }),

  slider('Camera', 'fovDeg', 'Field of view', 25, 95, 46, 1),
  slider('Camera', 'cameraZ', 'Distance', 1.2, 8, 3.8, 0.05),
  { kind: 'angle', group: 'Camera', key: 'rotateX', label: 'Pitch', default: 10 },
  { kind: 'angle', group: 'Camera', key: 'rotateY', label: 'Yaw', default: 0 },
  { kind: 'angle', group: 'Camera', key: 'rotateZ', label: 'Roll', default: 0 },
  slider('Camera', 'autoRotateX', 'Pitch spin (°/s)', -24, 24, 0, 0.1),
  slider('Camera', 'autoRotateY', 'Orbit (°/s)', -36, 36, 4, 0.1),
  slider('Camera', 'autoRotateZ', 'Roll spin (°/s)', -24, 24, 0, 0.1),
  slider('Camera', 'focus', 'Depth of field', 0, 1, 0),

  slider('Lens', 'bloom', 'Bloom', 0, 0.5, 0.09),
  slider('Lens', 'streak', 'Lens streak', 0, 0.5, 0.04),
  slider('Lens', 'dispersion', 'Chromatic fringe', 0, 0.02, 0.002, 0.0005),
  ...apparitionControls.filter((c) => LENS_KEYS.has(c.key)).map((c) => ({ ...c, group: c.key === 'taa' || c.key === 'renderScale' ? 'Render' : c.key === 'giMode' || c.key === 'giStrength' ? 'Light' : 'Lens' })),
];

export const volumetricNodesDefaults = deriveDefaults(volumetricNodesControls);

/** One-click looks: each its own material, light and room, from the defaults. */
export const VOLUMETRIC_NODES_LOOKS: GpuShaderLook[] = [
  { id: 'glass-gallery', label: 'Glass Gallery', params: {
    glassShare: 0.55, chromeShare: 0.25, lanternShare: 0.06, glassFilm: 0.4, colorA: [120, 190, 255], colorB: [255, 150, 200], colorC: [255, 226, 170], colorD: [150, 255, 230],
    saturation: 0.9, connectMode: 'cylinder', edgeThickness: 0.008, filamentGlow: 1.1, chase: 0.6, room: 'studio-softbox', mediumDensity: 0.35, mist: 0.45,
    lightStrength: 5, spotAngle: 40, groundColor: [26, 28, 34], groundRoughness: 0.18, reflection: 0.9, cameraZ: 4.2, rotateX: 12, bloom: 0.08 } },
  { id: 'neural-bloom', label: 'Neural Bloom', params: {
    sphereCount: 520, radiusScale: 0.03, radiusVariance: 0.85, glassShare: 0.2, chromeShare: 0.05, lanternShare: 0.45, lanternGlow: 4.5,
    colorA: [255, 60, 170], colorB: [90, 120, 255], colorC: [255, 120, 80], colorD: [60, 240, 255], connectMode: 'line', connectDistance: 0.36, maxLinks: 5,
    edgeThickness: 0.004, filamentGlow: 3.2, chase: 2, chaseSpeed: 1.1, edgeFade: 0.4, mediumDensity: 0.8, mediumColor: [190, 170, 255], mist: 0.2,
    lightStrength: 2.4, lightColor: [200, 190, 255], room: 'void', fogColor: [5, 4, 12], groundEnabled: false, bloom: 0.2, streak: 0.08, swirl: 0.6, chaos: 0.6, exposure: 1.1 } },
  { id: 'chrome-orbit', label: 'Chrome Orbit', params: {
    layout: 'orbital', sphereCount: 180, radiusScale: 0.07, glassShare: 0.15, chromeShare: 0.7, lanternShare: 0.08, lanternGlow: 5,
    colorA: [255, 70, 140], colorB: [60, 220, 255], colorC: [180, 90, 255], colorD: [255, 180, 60], connectMode: 'cylinder', edgeColorMode: 'own', edgeColor: [255, 90, 190],
    filamentGlow: 2.2, chase: 1.4, room: 'neon-corridor', mediumDensity: 0.55, mediumColor: [255, 170, 220], groundColor: [14, 12, 20], groundRoughness: 0.08,
    reflection: 1.2, rotateX: 22, cameraZ: 3.4, swirl: 0.9, streak: 0.14, bloom: 0.12 } },
  { id: 'crystal-lattice', label: 'Crystal Lattice', params: {
    layout: 'lattice', geometry: 'rounded', roundness: 0.25, sphereCount: 216, radiusScale: 0.05, radiusVariance: 0.2, glassShare: 0.8, chromeShare: 0.1, lanternShare: 0.1,
    glassFilm: 0.7, colorA: [140, 220, 255], colorB: [200, 170, 255], colorC: [160, 255, 240], colorD: [255, 255, 255], saturation: 0.8, connectMode: 'line',
    connectDistance: 0.42, maxLinks: 6, edgeColorMode: 'own', edgeColor: [180, 230, 255], filamentGlow: 2, glassGlow: 1.6, chase: 1.2, chaseSpeed: 0.4, spinRate: 0.3,
    room: 'cathedral', mediumDensity: 0.6, mediumColor: [200, 225, 255], lightY: 1.8, spotAngle: 26, rotateX: 18, rotateY: 30, autoRotateY: 3, chaos: 0.15 } },
  { id: 'rising-column', label: 'Rising Column', params: {
    layout: 'column', geometry: 'capsule', sphereCount: 320, radiusScale: 0.045, glassShare: 0.3, chromeShare: 0.2, lanternShare: 0.3, lanternGlow: 5,
    colorA: [255, 150, 60], colorB: [255, 90, 40], colorC: [255, 210, 120], colorD: [200, 80, 255], connectMode: 'line', connectDistance: 0.3, maxLinks: 3,
    filamentGlow: 2.4, chase: 1.6, room: 'stage-rig', mediumDensity: 1.1, mediumColor: [255, 210, 170], mist: 0.6, lightX: 0, lightY: 2, lightZ: -0.4,
    lightColor: [255, 190, 130], spotAngle: 22, lightStrength: 5.5, motion: 1.2, swirl: 0.3, cameraZ: 4.4, rotateX: 4, bloom: 0.14 } },
  { id: 'ember-cavern', label: 'Ember Cavern', params: {
    layout: 'cavern', geometry: 'octahedron', sphereCount: 400, radiusScale: 0.05, glassShare: 0.15, chromeShare: 0.25, lanternShare: 0.18, lanternGlow: 6,
    colorA: [255, 80, 30], colorB: [255, 160, 40], colorC: [180, 20, 20], colorD: [255, 220, 120], roughness: 0.35, metalness: 0.4, connectMode: 'off',
    room: 'brutalist', mediumDensity: 1.4, mediumColor: [255, 170, 120], anisotropy: 0.7, mist: 0.5, lightStrength: 3.5, lightColor: [255, 170, 110],
    spotAngle: 30, fogColor: [16, 6, 4], groundColor: [30, 20, 16], cameraZ: 2.6, fovDeg: 58, rotateX: 6, spinRate: 1.2, bloom: 0.16 } },
  { id: 'black-pearl', label: 'Black Pearl', params: {
    sphereCount: 140, radiusScale: 0.09, radiusVariance: 0.5, glassShare: 0.45, chromeShare: 0.35, lanternShare: 0.04, lanternGlow: 6, glassGlow: 0.6, glassFilm: 0.9,
    opacity: 0.2, roughness: 0.08, clearCoat: 1, colorA: [60, 60, 80], colorB: [120, 90, 140], colorC: [70, 110, 130], colorD: [200, 200, 210], saturation: 0.8,
    connectMode: 'cylinder', edgeColorMode: 'own', edgeColor: [255, 250, 240], edgeThickness: 0.004, filamentGlow: 4, chase: 1.6, room: 'studio-softbox',
    mediumDensity: 0.3, mist: 0.5, fogColor: [3, 3, 5], groundColor: [6, 6, 8], groundRoughness: 0.05, reflection: 1.4, lightColor: [255, 250, 245], spotAngle: 30,
    lightStrength: 6, rim: 1.6, rimColor: [255, 255, 255], exposure: 1.15, bloom: 0.1 } },
  { id: 'v3-nrc-neon-web', label: 'Multi-Bounce Neon · NRC', params: {
    layout: 'orbital', sphereCount: 420, radiusScale: 0.042, glassShare: 0.35, chromeShare: 0.25, lanternShare: 0.32, lanternGlow: 5.2,
    colorA: [70, 235, 255], colorB: [255, 65, 175], colorC: [255, 210, 82], colorD: [140, 110, 255], connectMode: 'cylinder', connectDistance: 0.42, maxLinks: 5,
    filamentGlow: 2.8, chase: 1.8, room: 'neon-corridor', mediumDensity: 0.65, bloom: 0.16, streak: 0.12,
    giMode: 'nrc', giStrength: 1.1, halation: 0.38, starburst: 0.44, cinematic: true, grain: 0.12 } },
  { id: 'v3-signal-ink-lattice', label: 'Signal Ink Lattice', params: {
    layout: 'lattice', geometry: 'rounded', sphereCount: 216, radiusScale: 0.055, glassShare: 0.4, chromeShare: 0.35, connectMode: 'line', connectDistance: 0.44, maxLinks: 6,
    room: 'studio-softbox', cameraZ: 3.8, rotateX: 18, rotateY: 28, artMedium: 'signal-ink', artStrength: 0.9, denoise: 0.2 } },
  { id: 'v3-diamond-bokeh', label: 'Diamond Bokeh · HRC', params: {
    layout: 'cluster', sphereCount: 280, radiusScale: 0.06, glassShare: 0.65, chromeShare: 0.25, lanternShare: 0.12, lanternGlow: 5.5, glassFilm: 0.85,
    room: 'cathedral', mediumDensity: 0.45, mist: 0.4, focus: 0.62, bloom: 0.14, streak: 0.1,
    giMode: 'hrc', giStrength: 0.95, starburst: 0.56, halation: 0.32, cinematic: true, grain: 0.12 } },
];

/** A fresh random field: a look's light and room, then its own shape, materials and palette. */
export function randomVolumetricNodes(rand: () => number = Math.random): Record<string, unknown> {
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length) % list.length];
  const base = pick(VOLUMETRIC_NODES_LOOKS).params;
  const hue = rand();
  const color = (h: number, s: number, l: number) => {
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      const a = s * Math.min(l, 1 - l);
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return [f(0), f(8), f(4)];
  };
  const spread = 0.12 + rand() * 0.35;
  const shares = [rand(), rand() * 0.8, rand() * 0.4];
  return {
    ...base,
    geometry: pick(NODE_GEOMETRIES),
    layout: pick(NODE_LAYOUTS),
    sphereCount: 4 * Math.round((120 + rand() * 480) / 4),
    radiusScale: Math.round((0.03 + rand() * 0.06) * 1000) / 1000,
    glassShare: Math.round(shares[0] * 100) / 100,
    chromeShare: Math.round(shares[1] * 100) / 100,
    lanternShare: Math.round(shares[2] * 100) / 100,
    colorA: color(hue, 0.9, 0.6),
    colorB: color((hue + spread) % 1, 0.9, 0.58),
    colorC: color((hue + 2 * spread) % 1, 0.85, 0.62),
    colorD: color((hue + 0.5) % 1, 0.8, 0.6),
    connectMode: pick(['off', 'line', 'line', 'cylinder', 'cylinder']),
    chase: Math.round(rand() * 200) / 100,
    room: pick(ENVIRONMENT_ROOMS.map((r) => r.value)),
    swirl: Math.round((rand() * 1.6 - 0.4) * 100) / 100,
  };
}

const linear = (rgb: unknown, fallback: number[]): number[] =>
  fallback.map((d, i) => {
    const v = Array.isArray(rgb) ? Number(rgb[i]) : d;
    return (Math.min(255, Math.max(0, Number.isFinite(v) ? v : d)) / 255) ** 2.2;
  });

const display = (rgb: unknown, fallback: number[]): number[] =>
  fallback.map((d, i) => {
    const v = Array.isArray(rgb) ? Number(rgb[i]) : d;
    return Math.min(255, Math.max(0, Number.isFinite(v) ? v : d)) / 255;
  });

const RAD = Math.PI / 180;

/** The old camera: yaw, then pitch, then roll round the origin at `distance`. */
export function nodesCameraPosition(pitchDeg: number, yawDeg: number, distance: number): [number, number, number] {
  const x = pitchDeg * RAD;
  const y = yawDeg * RAD;
  return [-Math.cos(x) * Math.sin(y) * distance, Math.sin(x) * distance, Math.cos(x) * Math.cos(y) * distance];
}

export function volumetricNodesSceneParams(values?: Record<string, unknown> | null): { forge: Record<string, unknown> } {
  const p = values ?? {};
  const control = (key: string) => volumetricNodesControls.find((c) => c.key === key);
  const n = (key: string) => {
    const c = control(key);
    const fallback = c && 'default' in c && typeof c.default === 'number' ? c.default : 0;
    const v = Number(p[key] ?? fallback);
    if (!Number.isFinite(v)) return fallback;
    return c?.kind === 'slider' ? Math.min(c.max, Math.max(c.min, v)) : v;
  };
  const colorDefault = (key: string) => {
    const c = control(key);
    return c?.kind === 'color' ? c.default : [255, 255, 255];
  };
  const lin = (key: string) => linear(p[key], colorDefault(key));
  const show = (key: string) => display(p[key], colorDefault(key));
  const index = (list: readonly string[], key: string) => Math.max(0, list.indexOf(String(p[key] ?? '')));

  // The camera, as the old instrument placed it.
  const distance = n('cameraZ');
  const position = nodesCameraPosition(n('rotateX'), n('rotateY'), distance);
  const spinX = n('autoRotateX');
  const spinY = n('autoRotateY');
  const spinZ = n('autoRotateZ');
  const tumbling = spinX !== 0 || spinZ !== 0;
  const dof = n('focus');

  // The key: where the old light stood, as a shadowed spot with its beam.
  const axis = [n('lightX'), n('lightY'), n('lightZ')];
  const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const dir = len < 1e-4 ? [-0.62 / 1.42, 1.05 / 1.42, 0.72 / 1.42] : axis.map((v) => v / len);
  const reachKey = n('lightDistance');
  const key = dir.map((v) => v * reachKey);
  // Intensity holds its look at any distance (the old light was normalised).
  const keyPower = n('lightStrength') * 150 * (reachKey / 5.5) ** 2;
  const angle = Math.min(1.4, Math.max(0.03, n('spotAngle') * 0.5 * RAD));
  const ground = n('groundHeight');
  const groundOn = p.groundEnabled !== false;
  const lights: Array<Record<string, unknown>> = [
    { position: key, target: [0, 0, 0], color: lin('lightColor'), intensity: keyPower, angle,
      innerAngle: angle * (1 - Math.min(0.95, n('spotSoftness'))), softness: 1.4, shadow: true },
  ];
  // The rim: a narrow spot from behind that edges the nodes (the haze stays the key's).
  if (n('rim') > 0) {
    lights.push({ position: [key[0] * 0.4, reachKey * 0.55, -reachKey * 0.95], target: [0, 0, 0],
      color: lin('rimColor'), intensity: n('rim') * 220, angle: 0.42, innerAngle: 0.2, softness: 1.2, shadow: false });
  }
  const haze = n('mediumDensity');

  const room = String(p.room ?? 'studio-softbox');
  const envScale = n('envStrength') / 0.6;
  // The fill is the room's soft sky light (a spot would light the whole haze).
  const fill = lin('fillColor').map((c) => c * n('fillStrength') * 0.05 + n('ambient') * 0.03);
  const reactive = p.audioReactive !== false;
  const connect = ['off', 'line', 'cylinder'].indexOf(String(p.connectMode ?? 'cylinder'));
  const background = show('fogColor');
  const opacity = n('backgroundOpacity');

  const producers: Array<Record<string, unknown>> = [];
  if (groundOn) {
    producers.push({ kind: 'primitive', shape: 'plane', position: [0, ground, 0], scale: [60, 1, 60], shadow: false,
      material: { albedo: lin('groundColor'), roughness: n('groundRoughness'), metallic: 0, fade: Math.max(6, distance * 2.5) } });
  }
  producers.push({
    kind: 'nodes',
    count: Math.round(n('sphereCount')),
    layout: index(NODE_LAYOUTS, 'layout'),
    geometry: index(NODE_GEOMETRIES, 'geometry'),
    roundness: n('roundness'),
    size: n('radiusScale'),
    variance: n('radiusVariance'),
    tumble: n('spinRate'),
    spread: n('spread'),
    depth: n('depth'),
    motion: n('motion'),
    swirl: n('swirl'),
    pull: n('pull'),
    chaos: n('chaos'),
    flowScale: n('flowScale'),
    damping: n('damping'),
    separation: n('separation'),
    colorA: show('colorA'),
    colorB: show('colorB'),
    colorC: show('colorC'),
    colorD: show('colorD'),
    colorCycle: n('colorCycle'),
    saturation: n('saturation'),
    brightness: n('brightness'),
    glass: n('glassShare'),
    chrome: n('chromeShare'),
    lanterns: n('lanternShare'),
    lanternGlow: n('lanternGlow'),
    film: n('glassFilm'),
    opacity: n('opacity'),
    roughness: n('roughness'),
    metalness: n('metalness'),
    clearCoat: n('clearCoat'),
    diffuse: n('diffuse'),
    connect: connect < 0 ? 2 : connect,
    reach: n('connectDistance'),
    links: Math.round(n('maxLinks')),
    thickness: n('edgeThickness'),
    edgeOpacity: n('edgeOpacity'),
    edgeMode: Math.max(0, ['own', 'endpoints', 'gradient'].indexOf(String(p.edgeColorMode ?? 'gradient'))),
    edgeColor: show('edgeColor'),
    edgeFade: n('edgeFade'),
    filamentGlow: n('filamentGlow'),
    chase: n('chase'),
    chaseSpeed: n('chaseSpeed'),
    audio: reactive ? n('musicResponse') : 0,
    bassPulse: n('bassPulse'),
    sparkle: n('trebleSparkle'),
    glassGlow: n('glassGlow'),
    key,
    ...(tumbling ? { orbit: { angles: [n('rotateX'), n('rotateY'), n('rotateZ')], spin: [spinX, spinY, spinZ], distance } } : {}),
  });

  return {
    forge: {
      camera: {
        position,
        target: [0, 0, 0],
        fovY: n('fovDeg'),
        roll: -n('rotateZ'),
        focusDistance: distance,
        fStop: 22 * (1.4 / 22) ** dof,
        ...(!tumbling && spinY !== 0 ? { motion: { orbit: spinY * RAD } } : {}),
      },
      environment: isEnvironmentRoom(room)
        ? { kind: room, intensity: Math.min(16, envScale) }
        : { kind: 'studio', sun: [0, 0, 0, 0] },
      ambient: { sky: fill, ground: fill.map((c) => c * 0.4), strips: 0.25 * envScale },
      lights,
      fog: {
        density: haze * 0.13 + n('fogDensity') * 0.02,
        anisotropy: n('anisotropy'),
        noise: n('mediumNoise'),
        heightFalloff: n('mediumHeight') * 0.9,
        albedo: show('mediumColor'),
        ambient: 0.002 + n('ambient') * 0.01,
        ground,
        far: Math.max(12, distance * 4),
        ...(groundOn && n('mist') > 0 ? { mist: n('mist') * 0.6 } : {}),
      },
      optics: {
        bloom: n('bloom'),
        streak: n('streak'),
        dispersion: n('dispersion'),
        exposure: n('exposure'),
        vignette: n('vignette') * 0.6,
        maxCoc: dof > 0 ? 24 : 0,
        ambientOcclusion: Math.min(1, n('aoStrength')),
        softShadows: true,
        ...apparitionOptics(p, { taa: true, reflections: 0.5 }),
        ssr: Math.min(1, n('reflection') * 1.1),
        background: opacity < 1 ? { fill: opacity, color: background, glow: 2.5 } : background.map((c) => c ** 2.2),
      },
      producers,
    },
  };
}
