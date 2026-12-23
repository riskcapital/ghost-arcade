/**
 * Ink Cloud on Apparition: the GPU layer's settings as a Forge scene drawn by
 * the engine's particle field producer (native-renderer/src/ghost_forge/
 * particle_field.rs) in its emitter mode. The instrument keeps its shader id
 * and every old key; a saved layer opens as the same ink, now a lit medium in
 * a real tank: soft billows that grow and fade over their life, shadow
 * themselves through their own volume, scatter a shadowed key spot that cuts
 * beams through the haze, glow in their own colours, and settle into mist on
 * a reflective floor; the lens focuses, blooms and streaks.
 *
 * The old forces were accelerations against a drag; the engine's flow is a
 * velocity the ink is carried toward at the same drag, so the turbulence and
 * vortex are divided by the damping and the steady drift matches the old.
 */
import { deriveDefaults, type GpuShaderLook, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { inkCloudParamSchema } from '$lib/renderer/shaders/webgpuInkCloudShader';
import { apparitionControls, apparitionOptics } from './apparitionLook';
import { ENVIRONMENT_ROOMS, isEnvironmentRoom } from './environmentRooms';
import { fieldCameraPosition } from './particleFieldScene';

type Params = Record<string, unknown>;

function slider(group: string, key: string, label: string, min: number, max: number, value: number, step = 0.01, extra: Partial<ParamControl> = {}): ParamControl {
  return { kind: 'slider', group, key, label, min, max, step, default: value, ...extra } as ParamControl;
}
const color = (group: string, key: string, label: string, value: number[], extra: Partial<ParamControl> = {}): ParamControl =>
  ({ kind: 'color', group, key, label, default: value, ...extra }) as ParamControl;

/** The engine-wide picture controls the ink uses. */
const LENS_KEYS = new Set(['taa', 'renderScale', 'giMode', 'giStrength', 'halation', 'starburst', 'denoise', 'artMedium', 'artStrength', 'cinematic', 'grain', 'tone']);

/** Old keys keep their kind, range and default; only the label and group move to the Specter's panel. */
const OLD = new Map(inkCloudParamSchema.map((c) => [c.key, c]));
function old(key: string, group: string, label: string, extra: Partial<ParamControl> = {}): ParamControl {
  const c = OLD.get(key);
  if (!c) throw new Error(`Ink Cloud has no old key ${key}`);
  return { ...c, group, label, ...extra } as ParamControl;
}

const FLOOR = { showWhen: { groundEnabled: true } };
const VORTEX = { showWhen: { vortexEnabled: true } };
const MUSIC = { showWhen: { audioReactive: true } };

export const inkCloudControls: ParamControl[] = [
  old('emitterCount', 'Emitters', 'Emitters'),
  old('spread', 'Emitters', 'Ring radius'),
  old('spawnY', 'Emitters', 'Height'),
  old('spawnJitter', 'Emitters', 'Spawn spread'),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((k) => old(`emitterColor${k}`, 'Ink colors', `Color ${k}`, k > 1 ? { showWhen: { emitterCount: Array.from({ length: 9 - k }, (_, i) => k + i) } } : {})),

  old('particleCount', 'Ink', 'Count'),
  old('avgLifetime', 'Ink', 'Lifetime (s)'),
  old('lifetimeVar', 'Ink', 'Lifetime variation'),
  old('sizeStart', 'Ink', 'Size at birth'),
  old('sizeEnd', 'Ink', 'Size at death'),
  old('alphaScale', 'Ink', 'Density'),
  old('density', 'Ink', 'Edge falloff'),
  slider('Ink', 'selfShadow', 'Self shadow', 0, 1, 0.55),
  slider('Ink', 'glow', 'Glow', 0, 4, 0.7),
  old('brightness', 'Ink', 'Brightness'),
  old('colorFadeAmount', 'Ink', 'Fade over life'),
  old('fadeColor', 'Ink', 'Fade color'),

  old('buoyancy', 'Motion', 'Buoyancy'),
  old('damping', 'Motion', 'Damping'),
  old('windX', 'Motion', 'Wind X'),
  old('windY', 'Motion', 'Wind Y'),
  old('windZ', 'Motion', 'Wind Z'),

  old('curl1Strength', 'Turbulence', 'Swirl'),
  old('curl1Scale', 'Turbulence', 'Swirl scale'),
  old('curl1TimeFlow', 'Turbulence', 'Swirl evolution'),
  old('curl2Strength', 'Turbulence', 'Fine detail'),
  old('curl2Scale', 'Turbulence', 'Detail scale'),
  old('curl2TimeFlow', 'Turbulence', 'Detail evolution'),

  old('vortexEnabled', 'Vortex', 'Vortex'),
  old('vortexStrength', 'Vortex', 'Strength', VORTEX),
  old('vortexRadius', 'Vortex', 'Reach', VORTEX),
  old('vortexAxisX', 'Vortex', 'Axis X', VORTEX),
  old('vortexAxisY', 'Vortex', 'Axis Y', VORTEX),
  old('vortexAxisZ', 'Vortex', 'Axis Z', VORTEX),

  slider('Atmosphere', 'haze', 'Haze', 0, 3, 0.08),
  color('Atmosphere', 'hazeColor', 'Haze color', [190, 205, 255]),
  slider('Atmosphere', 'anisotropy', 'Forward glow', -0.9, 0.9, 0.45),
  slider('Atmosphere', 'mist', 'Floor mist', 0, 1, 0.3, 0.01, FLOOR),
  old('bgColor', 'Atmosphere', 'Background color'),
  old('bgOpacity', 'Atmosphere', 'Background'),

  slider('Light', 'lightX', 'Key X', -2, 2, -0.35),
  slider('Light', 'lightY', 'Key Y', -2, 2, 1.1),
  slider('Light', 'lightZ', 'Key Z', -2, 2, 0.55),
  slider('Light', 'lightStrength', 'Key strength', 0, 2, 0.8),
  color('Light', 'lightColor', 'Key color', [255, 238, 220]),
  slider('Light', 'spotAngle', 'Beam angle', 5, 120, 26, 1),
  slider('Light', 'rim', 'Rim light', 0, 3, 0.5),
  color('Light', 'rimColor', 'Rim color', [140, 180, 255]),
  { kind: 'select', group: 'Light', key: 'room', label: 'Lighting room', default: 'void', options: [
    { value: 'studio', label: 'Dark studio' },
    ...ENVIRONMENT_ROOMS.map((r) => ({ value: r.value, label: r.label })),
  ] },

  { kind: 'toggle', group: 'Floor', key: 'groundEnabled', label: 'Floor', default: true },
  slider('Floor', 'groundHeight', 'Floor height', -4, 0, -1.3, 0.01, FLOOR),
  color('Floor', 'groundColor', 'Floor color', [18, 20, 26], FLOOR),
  slider('Floor', 'groundGloss', 'Floor reflections', 0, 1, 0.6, 0.01, FLOOR),

  old('audioReactive', 'Audio', 'Music reactive'),
  slider('Audio', 'musicResponse', 'Music response', 0, 2, 1, 0.01, MUSIC),
  old('audioBurstStrength', 'Audio', 'Burst on hits', MUSIC),
  old('shimmerStrength', 'Audio', 'Shimmer', MUSIC),

  old('rotateX', 'Camera', 'Pitch'),
  old('rotateY', 'Camera', 'Yaw'),
  old('rotateZ', 'Camera', 'Roll'),
  old('autoRotateX', 'Camera', 'Sway (°/s)'),
  old('autoRotateY', 'Camera', 'Orbit (°/s)'),
  old('autoRotateZ', 'Camera', 'Drift (°/s)'),
  old('fovDeg', 'Camera', 'Field of view'),
  old('cameraZ', 'Camera', 'Distance'),
  slider('Camera', 'focus', 'Depth of field', 0, 1, 0.25),

  slider('Lens', 'bloom', 'Bloom', 0, 0.5, 0.14),
  slider('Lens', 'streak', 'Lens streak', 0, 0.5, 0.03),
  slider('Lens', 'dispersion', 'Chromatic fringe', 0, 0.02, 0.002, 0.0005),
  slider('Lens', 'exposure', 'Exposure', 0.1, 4, 1),
  ...apparitionControls.filter((c) => LENS_KEYS.has(c.key)).map((c) => ({ ...c, group: c.key === 'taa' || c.key === 'renderScale' ? 'Render' : c.key === 'giMode' || c.key === 'giStrength' ? 'Light' : 'Lens' })),
];

export const inkCloudDefaults = deriveDefaults(inkCloudControls);

/** One-click looks: each its own ink, flow, light and room. */
export const INK_CLOUD_LOOKS: GpuShaderLook[] = [
  { id: 'indigo-bloom', label: 'Indigo Bloom', params: {
    emitterCount: 1, spread: 0, spawnY: -0.55, spawnJitter: 0.05, emitterColor1: [40, 70, 220], particleCount: 160000, avgLifetime: 4.5, lifetimeVar: 0.35,
    sizeStart: 0.01, sizeEnd: 0.07, alphaScale: 0.5, buoyancy: 0.22, damping: 0.7, curl1Strength: 0.42, curl1Scale: 1.3, curl2Strength: 0.24, curl2Scale: 4.5,
    colorFadeAmount: 0.7, fadeColor: [120, 150, 255], glow: 0.35, selfShadow: 0.8, haze: 0.1, hazeColor: [170, 190, 255], lightX: 0.6, lightY: 1.4, lightZ: 0.3,
    lightColor: [235, 240, 255], lightStrength: 1.1, spotAngle: 22, rim: 1.1, rimColor: [120, 160, 255], bgColor: [4, 6, 14], room: 'void', bloom: 0.16 } },
  { id: 'sumi', label: 'Sumi', params: {
    emitterCount: 3, spread: 0.32, spawnY: 0.85, spawnJitter: 0.03, emitterColor1: [22, 20, 24], emitterColor2: [30, 26, 34], emitterColor3: [16, 18, 22],
    particleCount: 150000, avgLifetime: 5, lifetimeVar: 0.3, sizeStart: 0.01, sizeEnd: 0.08, alphaScale: 0.7, brightness: 0.6, buoyancy: -0.16, damping: 0.8,
    curl1Strength: 0.36, curl1Scale: 1.8, curl2Strength: 0.2, colorFadeAmount: 0.5, fadeColor: [70, 68, 76], glow: 0, selfShadow: 0.7, curl2Scale: 7,
    bgColor: [232, 228, 220], bgOpacity: 1, room: 'studio-softbox', groundEnabled: false, haze: 0, hazeColor: [255, 250, 240],
    lightStrength: 1.2, lightColor: [255, 248, 236], rim: 0.2, bloom: 0.04, streak: 0, exposure: 1 } },
  { id: 'ember-plume', label: 'Ember Plume', params: {
    emitterCount: 2, spread: 0.18, spawnY: -0.8, emitterColor1: [255, 110, 30], emitterColor2: [255, 60, 20], particleCount: 180000, avgLifetime: 3.5,
    sizeStart: 0.008, sizeEnd: 0.07, alphaScale: 0.45, buoyancy: 0.42, damping: 0.6, curl1Strength: 0.5, curl1Scale: 1.6, curl2Strength: 0.28, curl2Scale: 6,
    colorFadeAmount: 1, fadeColor: [40, 20, 24], glow: 2.2, selfShadow: 0.5, haze: 0.14, hazeColor: [255, 180, 130], lightColor: [255, 170, 110], lightX: -1, lightY: 0.9, lightZ: -0.4,
    rimColor: [255, 120, 60], rim: 1.2, bgColor: [10, 4, 2], room: 'void', groundColor: [26, 18, 14], bloom: 0.26, streak: 0.08 } },
  { id: 'aurora-veil', label: 'Aurora Veil', params: {
    emitterCount: 3, spread: 0.6, spawnY: -0.7, emitterColor1: [40, 255, 170], emitterColor2: [60, 180, 255], emitterColor3: [190, 80, 255],
    particleCount: 170000, avgLifetime: 5.5, sizeStart: 0.01, sizeEnd: 0.075, alphaScale: 0.4, buoyancy: 0.2, damping: 0.6, windX: 0.14,
    curl1Strength: 0.34, curl1Scale: 1, curl2Strength: 0.3, curl2Scale: 3.5, curl2TimeFlow: 0.3, colorFadeAmount: 0.5, fadeColor: [30, 60, 120],
    glow: 1.6, selfShadow: 0.35, haze: 0.1, hazeColor: [150, 220, 255], lightStrength: 0.5, rim: 1, rimColor: [120, 255, 210], bgColor: [2, 6, 12],
    rotateX: 6, autoRotateY: 3, bloom: 0.22, focus: 0.4 } },
  { id: 'vortex-drain', label: 'Vortex Drain', params: {
    emitterCount: 4, spread: 0.7, spawnY: 0.1, emitterColor1: [255, 40, 160], emitterColor2: [140, 60, 255], emitterColor3: [255, 120, 220], emitterColor4: [80, 120, 255],
    particleCount: 180000, avgLifetime: 4, sizeStart: 0.008, sizeEnd: 0.06, alphaScale: 0.5, buoyancy: -0.12, damping: 0.9, curl1Strength: 0.25, curl2Strength: 0.15,
    vortexEnabled: true, vortexStrength: 1.6, vortexRadius: 0.8, colorFadeAmount: 0.8, fadeColor: [20, 10, 40], glow: 1.2, selfShadow: 0.6,
    haze: 0.12, hazeColor: [230, 170, 255], room: 'neon-corridor', groundColor: [10, 8, 16], rotateX: 24, cameraZ: 2.8, bloom: 0.2, streak: 0.06 } },
  { id: 'milk-bath', label: 'Milk Bath', params: {
    emitterCount: 4, spread: 0.45, spawnY: -0.6, emitterColor1: [255, 150, 170], emitterColor2: [140, 200, 255], emitterColor3: [255, 220, 140], emitterColor4: [170, 240, 200],
    particleCount: 150000, avgLifetime: 4.5, sizeStart: 0.01, sizeEnd: 0.08, alphaScale: 0.55, brightness: 1, buoyancy: 0.16, damping: 0.75,
    colorFadeAmount: 0.65, fadeColor: [250, 246, 240], glow: 0.15, selfShadow: 0.45, bgColor: [236, 232, 228], bgOpacity: 1, room: 'studio-softbox',
    groundEnabled: false, haze: 0, hazeColor: [255, 255, 255], lightStrength: 1.1, rim: 0.3, bloom: 0.05, streak: 0 } },
  { id: 'venom-spill', label: 'Venom Spill', params: {
    emitterCount: 2, spread: 0.3, spawnY: 0.9, emitterColor1: [150, 255, 40], emitterColor2: [40, 255, 140], particleCount: 160000, avgLifetime: 6,
    sizeStart: 0.012, sizeEnd: 0.1, alphaScale: 0.55, buoyancy: -0.3, damping: 0.7, curl1Strength: 0.3, curl1Scale: 2.2, curl2Strength: 0.22, groundHeight: -1,
    colorFadeAmount: 0.6, fadeColor: [10, 60, 30], glow: 1.4, selfShadow: 0.6, haze: 0.12, hazeColor: [170, 255, 190], mist: 0.6, room: 'void',
    lightColor: [210, 255, 200], groundColor: [8, 14, 10], groundGloss: 0.8, rotateX: 12, bloom: 0.2 } },
  { id: 'v3-sumi-brush-3d', label: 'Sumi-e Brush Wash 3D', params: {
    emitterCount: 2, spread: 0.26, spawnY: 0.65, emitterColor1: [28, 24, 34], emitterColor2: [186, 46, 42], particleCount: 160000, avgLifetime: 5,
    sizeStart: 0.01, sizeEnd: 0.085, alphaScale: 0.65, buoyancy: -0.14, damping: 0.78, curl1Strength: 0.42, curl1Scale: 1.6, curl2Strength: 0.24,
    selfShadow: 0.72, bgColor: [236, 232, 224], bgOpacity: 1, room: 'studio-softbox', groundEnabled: false,
    artMedium: 'sumi-e', artStrength: 0.9, denoise: 0.2 } },
  { id: 'v3-nrc-nebula-ink', label: 'Glowing Nebula · NRC', params: {
    emitterCount: 3, spread: 0.48, spawnY: -0.6, emitterColor1: [64, 178, 255], emitterColor2: [255, 68, 176], emitterColor3: [255, 198, 72],
    particleCount: 180000, avgLifetime: 4.8, sizeStart: 0.01, sizeEnd: 0.075, alphaScale: 0.48, buoyancy: 0.24, damping: 0.65, curl1Strength: 0.44, curl2Strength: 0.26,
    glow: 1.85, selfShadow: 0.48, haze: 0.14, hazeColor: [188, 198, 255], room: 'neon-corridor', bgColor: [4, 5, 14], bloom: 0.24, streak: 0.08,
    giMode: 'nrc', giStrength: 1.05, halation: 0.4, starburst: 0.36, cinematic: true, grain: 0.12 } },
];

const hsl = (h: number, s: number, l: number) => {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
};

/** A random ink: a look's flow and room with fresh colours, count and swirl. */
export function randomInkCloud(rand: () => number = Math.random): Params {
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length) % list.length];
  const base = pick(INK_CLOUD_LOOKS).params;
  const hue = rand();
  const spread = 0.06 + rand() * 0.3;
  const colors = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((k) => [`emitterColor${k}`, hsl((hue + spread * (k - 1)) % 1, 0.85, 0.55)]));
  return {
    ...base,
    ...colors,
    emitterCount: 1 + Math.floor(rand() * 5),
    curl1Strength: Math.round((0.2 + rand() * 0.4) * 100) / 100,
    vortexEnabled: rand() < 0.25,
    glow: Math.round(rand() * 200) / 100,
  };
}

const RAD = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Most puffs the engine draws. Soft puffs overdraw, so past this the ink is
 * drawn by this many fuller puffs (each more opaque) rather than more of them.
 */
export const INK_PUFF_CAP = 60000;

export function inkCloudSceneParams(values?: Params | null): { forge: Record<string, unknown> } {
  const defaults = inkCloudDefaults;
  const p: Params = { ...defaults, ...(values ?? {}) };
  const control = (key: string) => inkCloudControls.find((c) => c.key === key);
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

  const count = Math.round(n('particleCount'));
  const emitters = Math.round(n('emitterCount'));
  const spawn = [0, n('spawnY'), 0];
  const life = n('avgLifetime');
  const variation = n('lifetimeVar');
  const sizeStart = n('sizeStart');
  // The old forces against the old drag: the flow is the velocity they settle to.
  const drag = Math.max(n('damping'), 0.15);
  const s1 = n('curl1Strength');
  const s2 = n('curl2Strength');
  const lead = Math.max(s1, 1e-3);
  const reactive = p.audioReactive !== false;
  const vortex = p.vortexEnabled === true;
  const axis = [n('vortexAxisX'), n('vortexAxisY'), n('vortexAxisZ')];
  const axisLen = Math.hypot(axis[0], axis[1], axis[2]);
  const vortexAxis = axisLen < 1e-4 ? [0, 1, 0] : axis.map((v) => v / axisLen);
  const groundOn = p.groundEnabled !== false;
  const ground = n('groundHeight');
  const puffs = Math.min(count, INK_PUFF_CAP);
  // The old count's body, carried by the puffs drawn.
  const body = Math.sqrt(Math.min(count, 150000) / puffs);
  const center = [0, 0.15, 0];

  const ink: Record<string, unknown> = {
    kind: 'particleField',
    count: puffs,
    seed: 11,
    start: { shape: 'emitters', size: Math.max(n('spread'), 0.05), center: spawn, n: emitters, jitter: n('spawnJitter') },
    target: [0, 0, 0, 0],
    curl: [s1 / drag, n('curl1Scale'), n('curl1TimeFlow'), s2 / lead],
    drift: [0, 0, 0, drag],
    swirl: vortex ? [...vortexAxis, n('vortexStrength') / drag] : [0, 1, 0, 0],
    swirlCenter: [0, 0, 0, 0],
    // Ink that sinks pools on the floor (its puffs resting on it, not cut by it).
    phys: [-n('buoyancy'), groundOn ? ground + n('sizeEnd') * 1.3 : -50, 0, 0],
    emit: [5, life * (1 - variation), life * (1 + variation), n('spread')],
    emitCenter: [...spawn, 0.02],
    dye: {
      colors: [1, 2, 3, 4, 5, 6, 7, 8].map((k) => rgb(`emitterColor${k}`).map((c) => c * c)),
      emitters,
    },
    modes: { grains: false, puffs: 1 },
    // The dye, not a palette: every particle keeps its emitter's colour.
    palette: { a: [0, 0, 0, 0], b: [0, 0, 0, 1], c: [0, 0, 0, 1], d: [0, 0, 0, 0] },
    look: [0, 0, n('brightness'), 0.35],
    // Grains are the ink's dense core: matte, never a glint.
    look2: [n('alphaScale') * 0.6, 0.05, 1, 0],
    look3: [n('anisotropy') * 0.5, 0.35, 1, 0],
    // Fewer, fuller puffs than the old discs carry the same body; the rest are fine grains.
    puff: [sizeStart, 0.08, clamp(n('alphaScale') * body, 0, 1.5), 6],
    puff2: [n('glow') * 0.6, 1, 0, 0],
    softHalf: true,
    ink: [...lin('fadeColor'), n('colorFadeAmount')],
    ink2: [n('windX'), n('windY'), n('windZ'), reactive ? n('shimmerStrength') * 8 : 0],
    ink3: [n('sizeEnd') / sizeStart, 1, vortex ? n('vortexRadius') : 0, n('density')],
    ink4: [emitters, n('spawnJitter'), reactive ? n('audioBurstStrength') : 0, n('curl2Scale') / Math.max(n('curl1Scale'), 0.05)],
    volumeCenter: center,
    volumeHalf: 1.7,
    volumeRes: 72,
    density: n('selfShadow') * 0.1 * (150000 / puffs),
    extinction: 8,
    occlusion: 1.2,
    musicGain: reactive ? n('musicResponse') : 0,
    shockGain: 0,
    shockOrigin: spawn,
  };

  // The camera, as the old instrument framed the ink.
  const distance = n('cameraZ');
  const position = fieldCameraPosition(n('rotateX'), n('rotateY'), distance);
  const dof = n('focus');
  const sway = Math.abs(n('autoRotateX')) + Math.abs(n('autoRotateZ'));

  // The key: a shadowed spot from above, with its beam through the haze.
  const keyAxis = [n('lightX'), n('lightY'), n('lightZ')];
  const len = Math.hypot(keyAxis[0], keyAxis[1], keyAxis[2]);
  const dir = len < 1e-4 ? [0, 1, 0] : keyAxis.map((v) => v / len);
  const reach = 5.5;
  const key = dir.map((v) => v * reach);
  const angle = clamp(n('spotAngle') * 0.5 * RAD, 0.03, 1.2);
  const lights: Array<Record<string, unknown>> = [
    { position: key, target: center, color: lin('lightColor'), intensity: n('lightStrength') * 600, angle, innerAngle: angle * 0.35, softness: 1.4, shadow: true },
  ];
  if (n('rim') > 0) {
    // A back light from above, its lamp out of frame: it edges the billows.
    lights.push({ position: [-key[0] * 0.4, reach * 0.95, -reach * 0.7], target: center, color: lin('rimColor'), intensity: n('rim') * 300,
      angle: 0.42, innerAngle: 0.18, softness: 1.2, shadow: false });
  }
  const room = String(p.room ?? 'void');
  const fill = lin('rimColor').map((c) => c * 0.01 + 0.004);
  const background = rgb('bgColor');
  const opacity = n('bgOpacity');
  const producers: Array<Record<string, unknown>> = [];
  if (groundOn) {
    producers.push({ kind: 'primitive', shape: 'plane', position: [0, ground, 0], scale: [60, 1, 60], shadow: false,
      material: { albedo: lin('groundColor'), roughness: clamp(0.6 - n('groundGloss') * 0.5, 0.05, 1), metallic: 0, fade: Math.max(6, distance * 2.5) } });
  }
  producers.push(ink);

  return {
    forge: {
      camera: {
        position,
        target: [0, 0, 0],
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
        density: n('haze') * 0.13,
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
