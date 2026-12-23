/**
 * Flythrough on Apparition: the GPU layer's settings as a Forge scene drawn by
 * the engine's particle field (native-renderer/src/ghost_forge/particle_field.rs)
 * in its picture mode with a tunnel. The instrument keeps its shader id and
 * every old key; a saved layer opens as the same endless tunnel through its
 * source, now lit: the picture's pixels are grains with real depth, stacked
 * into slabs one behind another that slide toward the lens and wrap, with
 * slabs of lit haze between them, a key light whose beam crosses the tunnel,
 * and the lens focusing, blooming and streaking.
 *
 * The old renderer moved the slabs past a fixed camera; so does this one, so
 * the camera's yaw and pitch still aim into the tunnel. The old velocity eased
 * toward the flow plus the anchor pull at six per second; the engine's flow
 * response and seek are set to the same rates. The travel snaps to a whole
 * number of slabs a period, so Perfect Loop closes the flight.
 */
import { deriveDefaults, type GpuShaderLook, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { flythroughParamSchema } from '$lib/renderer/shaders/webgpuFlythroughShader';
import { apparitionControls, apparitionOptics } from './apparitionLook';
import { ENVIRONMENT_ROOMS, isEnvironmentRoom } from './environmentRooms';

type Params = Record<string, unknown>;

function slider(group: string, key: string, label: string, min: number, max: number, value: number, step = 0.01, extra: Partial<ParamControl> = {}): ParamControl {
  return { kind: 'slider', group, key, label, min, max, step, default: value, ...extra } as ParamControl;
}
const color = (group: string, key: string, label: string, value: number[], extra: Partial<ParamControl> = {}): ParamControl =>
  ({ kind: 'color', group, key, label, default: value, ...extra }) as ParamControl;

/** The engine-wide picture controls the tunnel uses. */
const LENS_KEYS = new Set(['taa', 'renderScale', 'giMode', 'giStrength', 'halation', 'starburst', 'denoise', 'artMedium', 'artStrength', 'cinematic', 'grain', 'tone']);

/** Old keys keep their kind, range and default; only the label, group and visibility move to the Specter's panel. */
const OLD = new Map(flythroughParamSchema.map((c) => [c.key, c]));
function old(key: string, group: string, label: string, extra: Partial<ParamControl> = {}): ParamControl {
  const c = OLD.get(key);
  if (!c) throw new Error(`Flythrough has no old key ${key}`);
  const { showWhen: _drop, ...rest } = c as ParamControl & { showWhen?: unknown };
  return { ...rest, group, label, ...extra } as ParamControl;
}

const STROKES = { showWhen: { topology: 'strokes' } };
const POINTS = { showWhen: { topology: 'points' } };
const LIT = { showWhen: { grainShading: 'lit' } };
const WANDER = { showWhen: { limitWander: true } };
const MUSIC = { showWhen: { audioReactive: true } };
const DIRECTOR = { showWhen: { directorEnabled: true } };

export const flythroughControls: ParamControl[] = [
  old('source', 'Source', 'Source'),
  old('mirrorX', 'Source', 'Mirror horizontally'),
  old('depthSource', 'Source', 'Depth from'),
  old('depthStrength', 'Source', 'Depth strength'),

  old('topology', 'Grains', 'Drawn as'),
  old('strokeLength', 'Grains', 'Stroke length', STROKES),
  old('strokeWidth', 'Grains', 'Stroke width', STROKES),
  old('baseSize', 'Grains', 'Point size', POINTS),
  old('particleCount', 'Grains', 'Count'),
  old('opacity', 'Grains', 'Opacity'),
  old('grainShading', 'Grains', 'Shading'),
  slider('Grains', 'glow', 'Glow', 0, 3, 0.6),

  old('flySpeed', 'Tunnel', 'Fly speed'),
  old('tunnelDepth', 'Tunnel', 'Slab spacing'),
  old('slabCount', 'Tunnel', 'Slabs'),

  old('flowStrength', 'Flow', 'Flow strength'),
  old('flowScale', 'Flow', 'Flow scale'),
  slider('Flow', 'flowEvolution', 'Flow evolution', 0, 1, 0.1),
  old('anchorPull', 'Flow', 'Anchor pull'),
  old('limitWander', 'Flow', 'Limit wander'),
  old('wanderRadius', 'Flow', 'Wander radius', WANDER),

  slider('Atmosphere', 'haze', 'Haze slabs', 0, 1, 0.35),
  slider('Atmosphere', 'hazeSize', 'Haze size', 0.05, 1, 0.22),
  color('Atmosphere', 'hazeColor', 'Haze color', [170, 160, 255]),
  slider('Atmosphere', 'fog', 'Fog', 0, 2, 0.25),
  slider('Atmosphere', 'anisotropy', 'Forward glow', -0.9, 0.9, 0.5),
  color('Atmosphere', 'bgColor', 'Background color', [3, 3, 8]),

  old('lightX', 'Light', 'Key X', LIT),
  old('lightY', 'Light', 'Key Y', LIT),
  old('lightZ', 'Light', 'Key Z', LIT),
  old('lightIntensity', 'Light', 'Key strength'),
  old('lightAmbient', 'Light', 'Ambient'),
  old('grainSpecular', 'Light', 'Sheen', LIT),
  color('Light', 'lightColor', 'Key color', [255, 236, 214]),
  slider('Light', 'spotAngle', 'Beam angle', 5, 120, 34, 1),
  slider('Light', 'rim', 'Rim light', 0, 3, 0.6),
  color('Light', 'rimColor', 'Rim color', [130, 170, 255]),
  { kind: 'select', group: 'Light', key: 'room', label: 'Lighting room', default: 'void', options: [
    { value: 'studio', label: 'Dark studio' },
    ...ENVIRONMENT_ROOMS.map((r) => ({ value: r.value, label: r.label })),
  ] },

  old('audioReactive', 'Audio', 'Music reactive'),
  slider('Audio', 'musicResponse', 'Music response', 0, 2, 1, 0.01, MUSIC),
  slider('Audio', 'musicBoost', 'Speed on the beat', 0, 3, 1.8, 0.01, MUSIC),
  old('motionReactive', 'Audio', 'Motion reactivity'),
  old('motionDecay', 'Audio', 'Motion recovery'),

  old('fovDeg', 'Camera', 'Field of view'),
  old('cameraYaw', 'Camera', 'Yaw'),
  old('cameraPitch', 'Camera', 'Pitch'),
  old('directorEnabled', 'Camera', 'Auto camera'),
  old('directorPace', 'Camera', 'Pace', DIRECTOR),
  old('directorCloseness', 'Camera', 'Closeness', DIRECTOR),
  old('directorDepthOfField', 'Camera', 'Shallow focus on details', DIRECTOR),
  old('directorBeatSync', 'Camera', 'Move on the beat', DIRECTOR),
  old('directorSeed', 'Camera', 'Variation', DIRECTOR),
  old('aperture', 'Camera', 'Aperture'),
  old('focusDistance', 'Camera', 'Focus distance'),

  slider('Lens', 'bloom', 'Bloom', 0, 0.5, 0.16),
  slider('Lens', 'streak', 'Lens streak', 0, 0.5, 0.05),
  slider('Lens', 'dispersion', 'Chromatic fringe', 0, 0.02, 0.002, 0.0005),
  slider('Lens', 'exposure', 'Exposure', 0.1, 4, 1),
  ...apparitionControls.filter((c) => LENS_KEYS.has(c.key)).map((c) => ({ ...c, group: c.key === 'taa' || c.key === 'renderScale' ? 'Render' : c.key === 'giMode' || c.key === 'giStrength' ? 'Light' : 'Lens' })),
];

export const flythroughDefaults = deriveDefaults(flythroughControls);

/** One-click looks: each its own flight, grain, light and haze. */
export const FLYTHROUGH_LOOKS: GpuShaderLook[] = [
  { id: 'warp-drive', label: 'Warp Drive', params: {
    topology: 'strokes', strokeLength: 0.22, strokeWidth: 0.004, flySpeed: 2.6, tunnelDepth: 1.6, slabCount: 6, flowStrength: 0.25, flowScale: 2.5,
    anchorPull: 1.6, glow: 1.4, haze: 0.2, hazeColor: [120, 170, 255], fog: 0.15, lightColor: [200, 220, 255], rim: 1.2, rimColor: [90, 140, 255],
    bloom: 0.26, streak: 0.16, bgColor: [1, 2, 8] } },
  { id: 'dream-hall', label: 'Dream Hall', params: {
    topology: 'points', baseSize: 0.006, grainShading: 'soft', flySpeed: 0.45, tunnelDepth: 2.4, slabCount: 5, flowStrength: 0.55, flowScale: 1.4,
    anchorPull: 0.9, glow: 0.9, haze: 0.6, hazeSize: 0.45, hazeColor: [255, 190, 230], fog: 0.4, anisotropy: 0.6, lightColor: [255, 214, 236],
    rim: 0.5, rimColor: [190, 150, 255], aperture: 0.6, focusDistance: 2.2, bloom: 0.2, room: 'void', bgColor: [8, 4, 10] } },
  { id: 'lit-gallery', label: 'Lit Gallery', params: {
    topology: 'points', baseSize: 0.005, grainShading: 'lit', lightX: -0.6, lightY: 0.8, lightZ: 0.4, lightIntensity: 1.6, lightAmbient: 0.2,
    grainSpecular: 0.7, flySpeed: 0.6, tunnelDepth: 2, slabCount: 4, flowStrength: 0.2, anchorPull: 1.8, depthStrength: 0.8, glow: 0.2,
    haze: 0.25, hazeColor: [255, 236, 214], fog: 0.3, spotAngle: 26, lightColor: [255, 232, 205], rim: 0.3, room: 'studio-softbox', bloom: 0.1, streak: 0.02 } },
  { id: 'neon-rain', label: 'Neon Rain', params: {
    topology: 'strokes', strokeLength: 0.32, strokeWidth: 0.003, flySpeed: 1.4, tunnelDepth: 1.4, slabCount: 7, flowStrength: 0.7, flowScale: 4,
    anchorPull: 0.8, glow: 2, haze: 0.4, hazeColor: [255, 80, 200], fog: 0.35, lightColor: [120, 220, 255], rim: 1.6, rimColor: [255, 60, 180],
    room: 'neon-corridor', bloom: 0.3, streak: 0.2, dispersion: 0.006, bgColor: [6, 2, 10] } },
  { id: 'deep-current', label: 'Deep Current', params: {
    topology: 'points', baseSize: 0.004, grainShading: 'soft', flySpeed: 0.3, tunnelDepth: 3, slabCount: 4, flowStrength: 1.1, flowScale: 1.1,
    flowEvolution: 0.25, anchorPull: 0.5, limitWander: true, wanderRadius: 0.35, glow: 0.7, haze: 0.7, hazeSize: 0.6, hazeColor: [40, 140, 170],
    fog: 0.6, anisotropy: 0.7, lightColor: [150, 230, 255], lightIntensity: 1, rim: 0.4, rimColor: [40, 200, 200], bloom: 0.18, bgColor: [0, 6, 10] } },
  { id: 'ember-tunnel', label: 'Ember Tunnel', params: {
    topology: 'strokes', strokeLength: 0.12, strokeWidth: 0.006, flySpeed: 1, tunnelDepth: 1.8, slabCount: 5, flowStrength: 0.45, flowScale: 2,
    anchorPull: 1.1, glow: 1.8, haze: 0.45, hazeColor: [255, 130, 60], fog: 0.3, lightColor: [255, 160, 90], rim: 1, rimColor: [255, 90, 40],
    room: 'void', bloom: 0.28, streak: 0.1, bgColor: [10, 3, 1] } },
  { id: 'still-water', label: 'Still Water', params: {
    topology: 'points', baseSize: 0.008, grainShading: 'lit', lightX: 0.3, lightY: 0.9, lightZ: 0.6, lightIntensity: 1.3, lightAmbient: 0.35,
    grainSpecular: 1, flySpeed: 0.15, tunnelDepth: 2.8, slabCount: 3, flowStrength: 0.1, anchorPull: 2.2, depthStrength: 1, glow: 0.1,
    haze: 0.15, hazeColor: [210, 230, 255], fog: 0.2, aperture: 0.4, focusDistance: 1.6, room: 'studio-softbox', bloom: 0.08, streak: 0 } },
  { id: 'v3-signal-ink-canyon', label: 'Signal Ink Canyon', params: {
    topology: 'strokes', strokeLength: 0.18, strokeWidth: 0.005, flySpeed: 1.2, tunnelDepth: 1.8, slabCount: 5, flowStrength: 0.42, flowScale: 2.2,
    anchorPull: 1.3, glow: 0.9, haze: 0.3, fog: 0.22, bloom: 0.14, artMedium: 'signal-ink', artStrength: 0.9, denoise: 0.2 } },
  { id: 'v3-nrc-neon-tunnel', label: 'NRC Neon Tunnel', params: {
    topology: 'strokes', strokeLength: 0.28, strokeWidth: 0.004, flySpeed: 1.8, tunnelDepth: 1.5, slabCount: 6, flowStrength: 0.62, flowScale: 3.4,
    anchorPull: 1.0, glow: 2.1, haze: 0.42, hazeColor: [255, 96, 212], fog: 0.3, lightColor: [110, 224, 255], rim: 1.6, rimColor: [255, 68, 186],
    room: 'neon-corridor', bloom: 0.26, streak: 0.18, dispersion: 0.006, bgColor: [4, 2, 10],
    giMode: 'nrc', giStrength: 1.05, halation: 0.42, starburst: 0.48, cinematic: true, grain: 0.14 } },
];

/** A random flight: a look's light and haze with a fresh speed, grain and flow. */
export function randomFlythrough(rand: () => number = Math.random): Params {
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length) % list.length];
  const base = pick(FLYTHROUGH_LOOKS).params;
  return {
    ...base,
    topology: rand() < 0.5 ? 'strokes' : 'points',
    flySpeed: Math.round((0.2 + rand() * 2.4) * 100) / 100,
    slabCount: 3 + Math.floor(rand() * 5),
    flowStrength: Math.round((0.1 + rand() * 0.9) * 100) / 100,
    flowScale: Math.round((1 + rand() * 3) * 100) / 100,
    haze: Math.round(rand() * 70) / 100,
    glow: Math.round(rand() * 200) / 100,
    cameraYaw: Math.round((rand() * 2 - 1) * 12),
  };
}

const RAD = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Most grain copies (grains x slabs x stroke steps) the tunnel splats a frame. */
export const FLYTHROUGH_GRAIN_BUDGET = 1_200_000;
/** Most haze puffs a slab. */
export const FLYTHROUGH_HAZE_PUFFS = 1200;
/** The picture plane: the old anchors ran from -1 to 1. */
const PLANE = 2;

/** Stroke steps: splats along a stroke, about one every 2.5 cm. */
export function flythroughStrokeSteps(length: number): number {
  return clamp(Math.round(length / 0.025) + 1, 2, 8);
}

export function flythroughSceneParams(values?: Params | null): { forge: Record<string, unknown> } {
  const defaults = flythroughDefaults;
  const p: Params = { ...defaults, ...(values ?? {}) };
  const control = (key: string) => flythroughControls.find((c) => c.key === key);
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

  const strokes = p.topology !== 'points';
  const lit = p.grainShading === 'lit';
  const slabs = Math.round(n('slabCount'));
  const gap = n('tunnelDepth');
  const steps = strokes ? flythroughStrokeSteps(n('strokeLength')) : 1;
  const count = Math.round(n('particleCount'));
  const grains = Math.max(5000, Math.min(count, Math.floor(FLYTHROUGH_GRAIN_BUDGET / (slabs * steps))));
  // The old count's body, carried by the grains drawn.
  const body = Math.sqrt(count / grains);
  const reactive = p.audioReactive === true;
  const hazeOn = n('haze') > 0.001;
  // Bigger puffs overdraw more: fewer of them carry the same haze.
  const puffs = hazeOn ? Math.round(FLYTHROUGH_HAZE_PUFFS * clamp((0.22 / n('hazeSize')) ** 2, 0.15, 1)) : 0;
  const total = grains + puffs;
  // Depth from the picture: luma pushes bright pixels down the tunnel, inverse luma dark ones (edges read as luma).
  const ds = n('depthStrength');
  const inverse = p.depthSource === 'inverse-luminance';
  const relief = inverse ? ds : -ds;
  const plane = [0, 0, inverse ? -ds : 0];
  // A hard wander limit stiffens the anchor (the engine has no clamp).
  const wander = p.limitWander === true ? 1 + 0.25 / Math.max(n('wanderRadius'), 0.05) : 1;
  const hasSource = !!p.source && typeof p.source === 'object';

  const field: Record<string, unknown> = {
    kind: 'particleField',
    count: total,
    seed: 23,
    start: { shape: 'picture', size: 1, center: plane },
    ...(hasSource ? { pictureSource: 'input' } : {}),
    target: [3, 6 * n('anchorPull') * wander, 0, 0],
    target2: [0, 0, 0, 0],
    curl: [n('flowStrength'), n('flowScale') * 0.5, n('flowEvolution'), 0.35],
    drift: [0, 0, 0, 6],
    swirl: [0, 1, 0, 0],
    phys: [0, -50, 0, 0],
    layer: [...plane, PLANE],
    layer2: [PLANE, relief, 0, 0],
    tunnel: [slabs, gap, n('flySpeed'), strokes ? n('strokeLength') : 0],
    tunnel2: [steps, p.mirrorX === true ? 1 : 0, reactive ? n('musicBoost') : 0, 0],
    modes: {
      grains: true,
      grainSize: clamp(strokes ? n('strokeWidth') * 0.5 : n('baseSize') * 0.6, 0.0005, 0.05),
      puffs: puffs / total,
    },
    // The picture's own colour on every grain (a cool ramp with no source).
    palette: hasSource
      ? { a: [0, 0, 0, 0], b: [0, 0, 0, 1], c: [0, 0, 0, 1], d: [0, 0, 0, 0] }
      : { a: [0.45, 0.45, 0.6, 2], b: [0.4, 0.35, 0.4, 0.6], c: [1, 1, 1, 0], d: [0.6, 0.75, 0.9, 0] },
    look: [lit ? clamp(n('grainSpecular') * 0.08, 0, 0.12) : 0, 2, 1, lit ? n('lightAmbient') * 2 : 0.4 + n('lightAmbient')],
    // Thin enough to see down the tunnel through the near slabs.
    look2: [clamp(n('opacity') * 0.5 * Math.min(body, 1.6), 0, 2), 0.05, 1, lit ? 0.9 : 0.1],
    look3: [n('anisotropy') * 0.5, lit ? 0.5 : 0.2, 1, 0.12],
    puff: [n('hazeSize'), 0.25, n('haze') * 0.085 / Math.sqrt(puffs / FLYTHROUGH_HAZE_PUFFS || 1), 1.6],
    puff2: [n('glow') * 0.15, 1, 0, 0],
    softHalf: true,
    volumeCenter: [0, 0, 0],
    volumeHalf: 1.5,
    volumeRes: 32,
    density: 0,
    extinction: 4,
    occlusion: 0,
    musicGain: reactive ? n('musicResponse') : 0,
    shockGain: 0,
  };

  // The camera at the mouth of the tunnel, aimed by the old yaw and pitch.
  const yaw = n('cameraYaw') * RAD;
  const pitch = n('cameraPitch') * RAD;
  const target = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const aperture = n('aperture');
  const director = p.directorEnabled === true;
  const closeness = n('directorCloseness');

  // The key: from the old light direction, a spot whose beam crosses the tunnel.
  const axis = [n('lightX'), n('lightY'), n('lightZ')];
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  const dir = len < 1e-4 ? [0, 1, 0] : axis.map((v) => v / len);
  const aim = [0, 0, -gap * Math.min(slabs, 3) * 0.5];
  const reach = 4.5;
  const key = dir.map((v, i) => aim[i] + v * reach);
  const angle = clamp(n('spotAngle') * 0.5 * RAD, 0.03, 1.2);
  const lights: Array<Record<string, unknown>> = [
    { position: key, target: aim, color: lin('lightColor'), intensity: n('lightIntensity') * 420, angle, innerAngle: angle * 0.4, softness: 1.4, shadow: false },
  ];
  if (n('rim') > 0) {
    // A back light deep in the tunnel: it rims the slabs and glows through the haze.
    lights.push({ position: [0, 1.4, -gap * slabs - 1], target: [0, 0, 0], color: lin('rimColor'), intensity: n('rim') * 220,
      angle: 0.5, innerAngle: 0.2, softness: 1.2, shadow: false });
  }
  const room = String(p.room ?? 'void');
  const fill = lin('rimColor').map((c) => c * 0.01 + n('lightAmbient') * 0.01);

  return {
    forge: {
      camera: {
        position: [0, 0, 0],
        target,
        fovY: n('fovDeg'),
        focusDistance: director && p.directorDepthOfField !== false ? 1 + (1 - closeness) * 2 : n('focusDistance'),
        fStop: aperture > 0 ? clamp(5.6 / (aperture * 2), 0.9, 22) : 22,
        ...(director ? { motion: { drift: 0.04 + closeness * 0.12 } } : {}),
      },
      environment: isEnvironmentRoom(room) ? { kind: room, intensity: 0.5 } : { kind: 'studio', sun: [0, 0, 0, 0] },
      ambient: { sky: fill, ground: fill.map((c) => c * 0.4), strips: 0.05 },
      lights,
      fog: {
        density: n('fog') * 0.08,
        anisotropy: n('anisotropy'),
        noise: 0.5,
        heightFalloff: 0,
        albedo: rgb('hazeColor'),
        ambient: 0.002,
        far: Math.max(12, gap * slabs * 1.5),
      },
      optics: {
        bloom: n('bloom'),
        streak: n('streak'),
        dispersion: n('dispersion'),
        exposure: n('exposure'),
        vignette: 0.35,
        maxCoc: aperture > 0 || director ? 18 : 0,
        ambientOcclusion: 0,
        softShadows: true,
        ...apparitionOptics(p, { taa: true, reflections: 0 }),
        ssr: 0,
        background: lin('bgColor'),
      },
      producers: [field],
    },
  };
}
