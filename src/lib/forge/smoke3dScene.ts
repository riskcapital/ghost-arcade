/**
 * 3D Smoke on Apparition: the GPU layer's settings as a Forge scene drawn by
 * the engine's smoke volume (native-renderer/src/ghost_forge/smoke_volume.rs).
 * The instrument keeps its shader id and every old key; a saved layer opens
 * as the same coloured smoke in the same box, now a lit medium in a room: a
 * shadowed key spot lights it through its own density and cuts a beam
 * through the haze, a back light edges it, it glows from its emitters, mist
 * lies on a reflective floor, and the lens blooms, streaks and focuses.
 */
import { deriveDefaults, type GpuShaderLook, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { smoke3DParamSchema } from '$lib/renderer/shaders/webgpu3DSmokeShader';
import { apparitionControls, apparitionOptics } from './apparitionLook';
import { ENVIRONMENT_ROOMS, isEnvironmentRoom } from './environmentRooms';
import { fieldCameraPosition } from './particleFieldScene';

type Params = Record<string, unknown>;

function slider(group: string, key: string, label: string, min: number, max: number, value: number, step = 0.01, extra: Partial<ParamControl> = {}): ParamControl {
  return { kind: 'slider', group, key, label, min, max, step, default: value, ...extra } as ParamControl;
}
const color = (group: string, key: string, label: string, value: number[], extra: Partial<ParamControl> = {}): ParamControl =>
  ({ kind: 'color', group, key, label, default: value, ...extra }) as ParamControl;

const LENS_KEYS = new Set(['taa', 'renderScale', 'giMode', 'giStrength', 'halation', 'starburst', 'denoise', 'artMedium', 'artStrength', 'cinematic', 'grain', 'tone']);

const OLD = new Map(smoke3DParamSchema.map((c) => [c.key, c]));
function old(key: string, group: string, label: string, extra: Partial<ParamControl> = {}): ParamControl {
  const c = OLD.get(key);
  if (!c) throw new Error(`3D Smoke has no old key ${key}`);
  return { ...c, group, label, ...extra } as ParamControl;
}

const FLOOR = { showWhen: { groundEnabled: true } };
const MUSIC = { showWhen: { audioReactive: true } };

export const smoke3dControls: ParamControl[] = [
  old('emitterCount', 'Emitters', 'Emitters'),
  old('spread', 'Emitters', 'Ring radius'),
  old('spawnY', 'Emitters', 'Height'),
  old('splatRadius', 'Emitters', 'Softness'),
  old('splatStrength', 'Emitters', 'Strength'),
  old('splatVelocityMag', 'Emitters', 'Upward push'),
  old('splatRate', 'Emitters', 'Puffs a second'),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((k) => old(`emitterColor${k}`, 'Smoke colors', `Color ${k}`, k > 1 ? { showWhen: { emitterCount: Array.from({ length: 9 - k }, (_, i) => k + i) } } : {})),

  old('velocityDecay', 'Flow', 'Velocity persistence'),
  old('densityDecay', 'Flow', 'Smoke persistence'),
  slider('Flow', 'lift', 'Buoyancy', -2, 3, 0.6),
  old('windX', 'Flow', 'Wind X'),
  old('windY', 'Flow', 'Wind Y'),
  old('windZ', 'Flow', 'Wind Z'),
  old('turbStrength', 'Flow', 'Turbulence'),
  old('turbScale', 'Flow', 'Turbulence scale'),
  slider('Flow', 'turbEvolve', 'Turbulence evolution', 0, 2, 0.3),

  old('density', 'Smoke', 'Density'),
  old('emission', 'Smoke', 'Glow'),
  slider('Smoke', 'scatter', 'Light response', 0, 4, 2),
  slider('Smoke', 'wisps', 'Wisps', 0, 0.95, 0.6),
  slider('Smoke', 'wispScale', 'Wisp scale', 0.3, 3, 1),
  old('shadowSteps', 'Smoke', 'Self shadow steps'),
  old('shadowStepLen', 'Smoke', 'Self shadow reach'),
  old('volumeScaleX', 'Smoke', 'Volume width'),
  old('volumeScaleZ', 'Smoke', 'Volume depth'),
  old('gridSize', 'Smoke', 'Resolution'),

  old('lightDirX', 'Light', 'Key X'),
  old('lightDirY', 'Light', 'Key Y'),
  old('lightDirZ', 'Light', 'Key Z'),
  old('lightStrength', 'Light', 'Key strength'),
  old('lightColor', 'Light', 'Key color'),
  slider('Light', 'spotAngle', 'Beam angle', 5, 120, 34, 1),
  old('ambient', 'Light', 'Ambient'),
  slider('Light', 'rim', 'Rim light', 0, 3, 0.6),
  color('Light', 'rimColor', 'Rim color', [140, 180, 255]),
  { kind: 'select', group: 'Light', key: 'room', label: 'Lighting room', default: 'void', options: [
    { value: 'studio', label: 'Dark studio' },
    ...ENVIRONMENT_ROOMS.map((r) => ({ value: r.value, label: r.label })),
  ] },

  slider('Atmosphere', 'haze', 'Haze', 0, 3, 0.1),
  color('Atmosphere', 'hazeColor', 'Haze color', [200, 210, 255]),
  slider('Atmosphere', 'anisotropy', 'Forward glow', -0.9, 0.9, 0.4),
  slider('Atmosphere', 'mist', 'Floor mist', 0, 1, 0.12, 0.01, FLOOR),
  old('fogColor', 'Atmosphere', 'Background color'),
  old('fogOpacity', 'Atmosphere', 'Background'),

  { kind: 'toggle', group: 'Floor', key: 'groundEnabled', label: 'Floor', default: true },
  slider('Floor', 'groundHeight', 'Floor height', -4, 0, -1.2, 0.01, FLOOR),
  color('Floor', 'groundColor', 'Floor color', [16, 18, 24], FLOOR),
  slider('Floor', 'groundGloss', 'Floor reflections', 0, 1, 0.6, 0.01, FLOOR),

  old('audioReactive', 'Audio', 'Music reactive'),
  slider('Audio', 'musicResponse', 'Music response', 0, 2, 1, 0.01, MUSIC),
  old('audioBurst', 'Audio', 'Burst on hits'),

  old('rotateX', 'Camera', 'Pitch'),
  old('rotateY', 'Camera', 'Yaw'),
  old('rotateZ', 'Camera', 'Roll'),
  old('autoRotateX', 'Camera', 'Sway (°/s)'),
  old('autoRotateY', 'Camera', 'Orbit (°/s)'),
  old('autoRotateZ', 'Camera', 'Drift (°/s)'),
  old('fovDeg', 'Camera', 'Field of view'),
  old('cameraZ', 'Camera', 'Distance'),
  // Off by default: the smoke carries no depth of its own, so a lens would blur it as background.
  slider('Camera', 'focus', 'Depth of field', 0, 1, 0),

  slider('Lens', 'bloom', 'Bloom', 0, 0.5, 0.16),
  slider('Lens', 'streak', 'Lens streak', 0, 0.5, 0.03),
  slider('Lens', 'dispersion', 'Chromatic fringe', 0, 0.02, 0.002, 0.0005),
  slider('Lens', 'exposure', 'Exposure', 0.1, 4, 1),
  ...apparitionControls.filter((c) => LENS_KEYS.has(c.key)).map((c) => ({ ...c, group: c.key === 'taa' || c.key === 'renderScale' ? 'Render' : c.key === 'giMode' || c.key === 'giStrength' ? 'Light' : 'Lens' })),
];

export const smoke3dDefaults = deriveDefaults(smoke3dControls);

export const SMOKE_3D_LOOKS: GpuShaderLook[] = [
  { id: 'stage-fog', label: 'Stage Fog', params: {
    emitterCount: 2, spread: 0.7, spawnY: -0.85, emitterColor1: [200, 210, 230], emitterColor2: [180, 190, 215], splatStrength: 2.5, splatVelocityMag: 0.35,
    lift: 0.3, turbStrength: 0.8, turbScale: 2, density: 2.5, emission: 0.3, scatter: 2, lightDirX: -0.5, lightDirY: 0.9, lightDirZ: -0.3, lightStrength: 1.4,
    lightColor: [255, 236, 210], spotAngle: 22, rim: 1.2, rimColor: [120, 170, 255], haze: 0.25, fogColor: [4, 5, 8], bloom: 0.2 } },
  { id: 'incense', label: 'Incense', params: {
    emitterCount: 1, spread: 0, spawnY: -0.75, splatRadius: 0.06, splatStrength: 5, splatVelocityMag: 1.6, emitterColor1: [220, 200, 180],
    lift: 1.2, turbStrength: 0.7, turbScale: 5, velocityDecay: 0.99, densityDecay: 0.995, wisps: 0.8, density: 4, emission: 0.2, scatter: 2.2, lightDirX: 0.8, lightDirY: 0.4, lightDirZ: 0.2,
    lightColor: [255, 214, 160], lightStrength: 1.3, spotAngle: 18, rim: 0.4, fogColor: [6, 5, 4], room: 'cathedral', groundColor: [22, 18, 14], bloom: 0.12 } },
  { id: 'neon-storm', label: 'Neon Storm', params: {
    emitterCount: 4, spread: 0.55, emitterColor1: [255, 40, 170], emitterColor2: [40, 200, 255], emitterColor3: [150, 60, 255], emitterColor4: [40, 255, 190],
    turbStrength: 1.6, turbScale: 3, splatVelocityMag: 0.9, density: 3.5, emission: 4, scatter: 1.4, autoRotateY: 6, haze: 0.08, hazeColor: [230, 170, 255],
    lightColor: [255, 120, 220], rimColor: [80, 220, 255], rim: 1.4, groundColor: [8, 6, 14], bloom: 0.28, streak: 0.08 } },
  { id: 'wildfire', label: 'Wildfire', params: {
    emitterCount: 3, spread: 0.3, spawnY: -0.9, emitterColor1: [255, 120, 30], emitterColor2: [255, 70, 20], emitterColor3: [255, 180, 60], splatVelocityMag: 1.4,
    lift: 1.6, turbStrength: 1.2, turbScale: 3.5, densityDecay: 0.98, density: 2.5, emission: 6, scatter: 1, lightColor: [255, 170, 110], ambient: 0.05,
    fogColor: [6, 2, 1], hazeColor: [255, 170, 120], haze: 0.05, rimColor: [255, 110, 50], bloom: 0.3, streak: 0.06 } },
  { id: 'arctic-breath', label: 'Arctic Breath', params: {
    emitterCount: 2, spread: 0.4, spawnY: 0.2, emitterColor1: [180, 230, 255], emitterColor2: [230, 245, 255], splatVelocityMag: 0.2, windX: 0.6,
    lift: -0.4, turbStrength: 0.6, turbScale: 1.8, density: 2, emission: 0.2, scatter: 2.4, lightDirX: 0.9, lightDirY: 0.6, lightDirZ: 0.5, lightColor: [210, 230, 255],
    room: 'studio-softbox', fogColor: [14, 18, 26], mist: 0.6, groundColor: [30, 36, 46], groundGloss: 0.85, bloom: 0.1 } },
  { id: 'chroma-bloom', label: 'Chroma Bloom', params: {
    emitterCount: 6, spread: 0.65, spawnY: -0.3, emitterColor1: [255, 70, 70], emitterColor2: [255, 200, 60], emitterColor3: [80, 255, 120], emitterColor4: [60, 190, 255],
    emitterColor5: [140, 90, 255], emitterColor6: [255, 90, 220], splatVelocityMag: 0.5, splatRadius: 0.08, turbStrength: 0.7, density: 3, emission: 1.6, scatter: 1,
    rotateX: 24, autoRotateY: 8, haze: 0.12, bloom: 0.22 } },
  { id: 'v3-halation-plume', label: 'Cinema Halation Plume', params: {
    emitterCount: 3, spread: 0.42, spawnY: -0.82, emitterColor1: [255, 132, 58], emitterColor2: [255, 62, 132], emitterColor3: [92, 196, 255],
    splatVelocityMag: 1.25, lift: 1.2, turbStrength: 1.35, turbScale: 3.2, density: 3.2, emission: 4.2, scatter: 1.8, lightColor: [255, 212, 174],
    rimColor: [110, 210, 255], rim: 1.4, haze: 0.16, fogColor: [5, 4, 10], bloom: 0.26, streak: 0.1,
    giMode: 'nrc', giStrength: 1.0, halation: 0.48, starburst: 0.34, cinematic: true, grain: 0.16 } },
  { id: 'v3-thermal-plume', label: 'Thermal Plume Scan', params: {
    emitterCount: 2, spread: 0.32, spawnY: -0.8, emitterColor1: [255, 180, 70], emitterColor2: [255, 76, 48],
    splatVelocityMag: 1.3, lift: 1.4, turbStrength: 1.15, density: 3.4, emission: 3.5, scatter: 1.6, fogColor: [4, 4, 8], bloom: 0.18,
    artMedium: 'thermal', artStrength: 0.88, denoise: 0.2 } },
];

const hsl = (h: number, s: number, l: number) => {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
};

export function randomSmoke3d(rand: () => number = Math.random): Params {
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length) % list.length];
  const base = pick(SMOKE_3D_LOOKS).params;
  const hue = rand();
  const spread = 0.08 + rand() * 0.3;
  return {
    ...base,
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((k) => [`emitterColor${k}`, hsl((hue + spread * (k - 1)) % 1, 0.85, 0.58)])),
    emitterCount: 1 + Math.floor(rand() * 6),
    turbStrength: Math.round((0.3 + rand() * 1.4) * 100) / 100,
    emission: Math.round(rand() * 300) / 100,
  };
}

const RAD = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function smoke3dSceneParams(values?: Params | null): { forge: Record<string, unknown> } {
  const defaults = smoke3dDefaults;
  const p: Params = { ...defaults, ...(values ?? {}) };
  const control = (key: string) => smoke3dControls.find((c) => c.key === key);
  const n = (key: string) => {
    const c = control(key);
    const fallback = typeof defaults[key] === 'number' ? defaults[key] as number : Number(defaults[key]) || 0;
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

  const grid = [32, 48, 64].includes(n('gridSize')) ? n('gridSize') : 48;
  const count = Math.round(n('emitterCount'));
  const spread = n('spread');
  const push = n('splatVelocityMag');
  const emitters = Array.from({ length: count }, (_, i) => {
    const a = count > 1 ? i / count * Math.PI * 2 : 0;
    return {
      at: [Math.cos(a) * spread * 0.5 + 0.5, n('spawnY') * 0.5 + 0.5, Math.sin(a) * spread * 0.5 + 0.5],
      color: lin(`emitterColor${i + 1}`),
      strength: n('splatStrength') * 1.0,
      // Uv a second: up the old push, and a little out from the ring.
      velocity: [Math.cos(a) * push * 0.2, push, Math.sin(a) * push * 0.2],
    };
  });
  const reactive = p.audioReactive !== false;
  const half = [n('volumeScaleX'), 1, n('volumeScaleZ')];
  const center = [0, 0, 0];

  const smoke: Record<string, unknown> = {
    kind: 'smokeVolume',
    grid,
    center,
    half,
    emitters,
    radius: n('splatRadius'),
    rate: n('splatRate'),
    velocityDecay: n('velocityDecay'),
    densityDecay: n('densityDecay'),
    lift: n('lift') * 0.15,
    wind: [n('windX') * 0.08, n('windY') * 0.08, n('windZ') * 0.08],
    turbulence: [n('turbStrength'), n('turbScale'), n('turbEvolve')],
    density: n('density') * 2,
    detail: 12 * Math.max(0.3, n('turbScale') / 2.5) ** 0.5 / n('wispScale'),
    erosion: n('wisps'),
    // The old glow was the whole picture; here it tints a lit medium.
    emission: n('emission') * 0.12,
    shadowSteps: Math.round(n('shadowSteps')),
    // Steps across the plume, not one cell: the grid is coarse, the light reaches through.
    shadowStep: n('shadowStepLen') * 6,
    ambient: n('ambient'),
    ambientColor: lin('rimColor').map((c) => c * 0.3 + 0.03),
    scatter: n('scatter'),
    lights: 2,
    burst: reactive ? n('audioBurst') : 0,
    hold: 0.015,
    musicGain: reactive ? n('musicResponse') : 0,
  };

  const distance = n('cameraZ');
  const position = fieldCameraPosition(n('rotateX'), n('rotateY'), distance);
  const dof = n('focus');
  const sway = Math.abs(n('autoRotateX')) + Math.abs(n('autoRotateZ'));
  // The old directional light, as a shadowed spot from the same side.
  const axis = [n('lightDirX'), n('lightDirY'), n('lightDirZ')];
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  const dir = len < 1e-4 ? [0, 1, 0] : axis.map((v) => v / len);
  const reach = 6;
  const key = dir.map((v) => v * reach);
  const angle = clamp(n('spotAngle') * 0.5 * RAD, 0.03, 1.2);
  const lights: Array<Record<string, unknown>> = [
    { position: key, target: center, color: lin('lightColor'), intensity: n('lightStrength') * 900, angle, innerAngle: angle * 0.4, softness: 1.4, shadow: true },
  ];
  if (n('rim') > 0) {
    lights.push({ position: [-key[0] * 0.4, reach * 0.95, -reach * 0.7], target: center, color: lin('rimColor'), intensity: n('rim') * 300,
      angle: 0.45, innerAngle: 0.2, softness: 1.2, shadow: false });
  }
  const room = String(p.room ?? 'void');
  const fill = lin('rimColor').map((c) => c * 0.01 + 0.004);
  const groundOn = p.groundEnabled !== false;
  const ground = n('groundHeight');
  const background = rgb('fogColor');
  const opacity = n('fogOpacity');
  const producers: Array<Record<string, unknown>> = [];
  if (groundOn) {
    producers.push({ kind: 'primitive', shape: 'plane', position: [0, ground, 0], scale: [60, 1, 60], shadow: false,
      material: { albedo: lin('groundColor'), roughness: clamp(0.6 - n('groundGloss') * 0.5, 0.05, 1), metallic: 0, fade: Math.max(6, distance * 2.5) } });
  }
  producers.push(smoke);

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
