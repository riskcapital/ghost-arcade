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
import type { GPULayerContent, Layer } from '$lib/types';

export type ForgeMatterPreset = 'gyroid-glass' | 'morph-glass' | 'gold-pour' | 'viscous-ink' | 'gold-over-glass';

export const FORGE_MATTER_PRESETS: { value: ForgeMatterPreset; label: string }[] = [
  { value: 'morph-glass', label: 'Morphing glass' },
  { value: 'gyroid-glass', label: 'Gyroid glass' },
  // The liquids ('gold-pour', 'viscous-ink', 'gold-over-glass') stay
  // buildable, so projects that use one keep playing, but are not offered:
  // this layer is Glass.
];

/** The glass presets: both take the shape, glass and backdrop controls. */
const GLASS_PRESETS: ForgeMatterPreset[] = ['morph-glass', 'gyroid-glass'];
const GLASS = { preset: GLASS_PRESETS };
/** Liquid presets: offered no longer, still played (and their controls shown) where a project uses one. */
const LIQUID_PRESETS = ['gold-pour', 'viscous-ink', 'gold-over-glass'];
const LIQUID = { preset: 'viscous-ink' };
// What the ink pours over (the picked layer's type: the panel reads
// `<key>@type`): a model, a flat layer (logo, shape, text, image), anything.
const FLAT_TYPES = ['svg', 'text', 'media'];
const OVER_ANY = { ...LIQUID, 'pourOver@type': ['model3d', ...FLAT_TYPES] };
const OVER_MODEL_ONLY = { ...LIQUID, 'pourOver@type': 'model3d' };
const OVER_FLAT = { ...LIQUID, 'pourOver@type': FLAT_TYPES };
const FILLING = { ...OVER_ANY, pourMode: 'fill' };
const POURING_OVER = { ...LIQUID, pourMode: 'over' };

export const forgeMatterParamSchema: ParamControl[] = [
  { kind: 'select', key: 'preset', label: 'Preset', options: FORGE_MATTER_PRESETS, default: 'morph-glass' },
  {
    kind: 'select',
    key: 'backdrop',
    label: 'Behind the glass',
    options: [
      { value: 'layer', label: 'Layer below' },
      { value: 'space', label: 'Light sphere' },
    ],
    default: 'layer',
    group: 'Glass',
    showWhen: GLASS,
  },
  { kind: 'slider', key: 'size', label: 'Size', min: 0.2, max: 3, step: 0.01, default: 1, group: 'Shape', showWhen: GLASS },
  { kind: 'slider', key: 'deform', label: 'Deform', min: 0, max: 1, step: 0.01, default: 0.2, group: 'Shape', showWhen: GLASS },
  { kind: 'slider', key: 'detail', label: 'Ripple detail', min: 0.3, max: 8, step: 0.05, default: 1.6, group: 'Shape', showWhen: GLASS },
  { kind: 'slider', key: 'drift', label: 'Drift apart', min: 0, max: 5, step: 0.05, default: 1, group: 'Shape', showWhen: GLASS },
  { kind: 'slider', key: 'goo', label: 'Melt', min: 0.1, max: 3, step: 0.05, default: 1, group: 'Shape', showWhen: GLASS },
  { kind: 'slider', key: 'twist', label: 'Twist', min: -4, max: 4, step: 0.05, default: 1, group: 'Shape', showWhen: GLASS },
  { kind: 'slider', key: 'offsetX', label: 'Move X', min: -3, max: 3, step: 0.01, default: 0, group: 'Shape', showWhen: GLASS },
  { kind: 'slider', key: 'offsetY', label: 'Move Y', min: -2, max: 2, step: 0.01, default: 0, group: 'Shape', showWhen: GLASS },
  { kind: 'slider', key: 'ior', label: 'Bend', min: 1, max: 2.4, step: 0.01, default: 1.55, group: 'Glass', showWhen: GLASS },
  { kind: 'slider', key: 'dispersion', label: 'Rainbow', min: 0, max: 0.12, step: 0.002, default: 0.03, group: 'Glass', showWhen: GLASS },
  { kind: 'slider', key: 'frost', label: 'Frost', min: 0, max: 0.6, step: 0.01, default: 0, group: 'Glass', showWhen: GLASS },
  { kind: 'color', key: 'tint', label: 'Tint', default: [255, 115, 190], group: 'Glass', showWhen: GLASS },
  { kind: 'slider', key: 'tintAmount', label: 'Tint strength', min: 0, max: 1, step: 0.01, default: 0, group: 'Glass', showWhen: GLASS },
  { kind: 'layer', key: 'pourOver', label: 'Pour over', layerTypes: ['model3d', 'svg', 'text', 'media'], none: 'The ink form', default: '', group: 'Pour over', showWhen: LIQUID },
  {
    kind: 'select',
    key: 'pourMode',
    label: 'Mode',
    options: [
      { value: 'over', label: 'Pour over it' },
      { value: 'fill', label: 'Fill it' },
    ],
    default: 'over',
    group: 'Pour over',
    showWhen: OVER_ANY,
  },
  {
    kind: 'select',
    key: 'walls',
    label: 'Walls',
    options: [
      { value: 'glass', label: 'Glass' },
      { value: 'hidden', label: 'Hidden (liquid only)' },
    ],
    default: 'glass',
    group: 'Pour over',
    showWhen: FILLING,
  },
  { kind: 'slider', key: 'pourWidth', label: 'Spout width', min: 0, max: 1, step: 0.01, default: 0, group: 'Pour over', showWhen: LIQUID },
  { kind: 'slider', key: 'modelSize', label: 'Size', min: 0.3, max: 1.5, step: 0.01, default: 1, group: 'Pour over', showWhen: OVER_ANY },
  { kind: 'slider', key: 'modelX', label: 'Move X', min: -0.7, max: 0.7, step: 0.01, default: 0, group: 'Pour over', showWhen: OVER_ANY },
  { kind: 'slider', key: 'modelHeight', label: 'Height', min: -0.5, max: 0.8, step: 0.01, default: 0, group: 'Pour over', showWhen: OVER_ANY },
  { kind: 'slider', key: 'modelZ', label: 'Move Z', min: -0.7, max: 0.7, step: 0.01, default: 0, group: 'Pour over', showWhen: OVER_ANY },
  { kind: 'slider', key: 'modelTurn', label: 'Turn', min: -180, max: 180, step: 1, default: 0, group: 'Pour over', showWhen: OVER_ANY },
  { kind: 'slider', key: 'modelTilt', label: 'Tilt', min: -180, max: 180, step: 1, default: 0, group: 'Pour over', showWhen: OVER_MODEL_ONLY },
  { kind: 'slider', key: 'modelRoll', label: 'Roll', min: -180, max: 180, step: 1, default: 0, group: 'Pour over', showWhen: OVER_MODEL_ONLY },
  { kind: 'slider', key: 'modelSpin', label: 'Model spin', min: -1, max: 1, step: 0.01, default: 0, group: 'Pour over', showWhen: { ...OVER_MODEL_ONLY, pourMode: 'over' } },
  {
    kind: 'select',
    key: 'modelLook',
    label: 'Model look',
    options: [
      { value: 'layer', label: 'As on its 3D layer' },
      { value: 'ceramic', label: 'White ceramic' },
    ],
    default: 'layer',
    group: 'Pour over',
    showWhen: OVER_MODEL_ONLY,
  },
  { kind: 'slider', key: 'logoDepth', label: 'Logo depth', min: 0.02, max: 0.6, step: 0.01, default: 0.16, group: 'Pour over', showWhen: OVER_FLAT },
  { kind: 'slider', key: 'logoBevel', label: 'Logo bevel', min: 0, max: 0.08, step: 0.002, default: 0.012, group: 'Pour over', showWhen: OVER_FLAT },
  { kind: 'slider', key: 'amount', label: 'Amount', min: 0.05, max: 1, step: 0.01, default: 0.4, group: 'Pour over', showWhen: LIQUID },
  { kind: 'button', key: 'pourTake', label: 'Pour again', default: 0, group: 'Pour over', showWhen: LIQUID },
  { kind: 'pad', key: 'pourAt', label: 'Spout (seen from above)', x: 'pourX', y: 'pourZ', min: -0.7, max: 0.7, group: 'Pour over', showWhen: POURING_OVER },
  { kind: 'slider', key: 'pourX', label: 'Pour X', min: -0.7, max: 0.7, step: 0.01, default: 0, group: 'Pour over', showWhen: POURING_OVER },
  { kind: 'slider', key: 'pourZ', label: 'Pour Z', min: -0.7, max: 0.7, step: 0.01, default: 0, group: 'Pour over', showWhen: POURING_OVER },
  { kind: 'toggle', key: 'floor', label: 'Floor', default: true, group: 'Pour over', showWhen: POURING_OVER },
  {
    kind: 'select',
    key: 'inkBackdrop',
    label: 'Behind the ink',
    options: [
      { value: 'layer', label: 'Layer below' },
      { value: 'black', label: 'Black' },
      { value: 'space', label: 'Light sphere' },
    ],
    default: 'layer',
    group: 'Pour over',
    showWhen: LIQUID,
  },
  {
    kind: 'select',
    key: 'liquidStyle',
    label: 'Liquid',
    options: [
      { value: 'ink', label: 'Ink (own colour)' },
      { value: 'water', label: 'Water' },
      { value: 'lava', label: 'Lava' },
      { value: 'chocolate', label: 'Chocolate' },
    ],
    default: 'ink',
    group: 'Matter',
    showWhen: OVER_ANY,
  },
  { kind: 'color', key: 'liquidColour', label: 'Liquid colour', default: [255, 40, 150], group: 'Matter', showWhen: { ...LIQUID, liquidStyle: ['ink', 'water'] } },
  { kind: 'slider', key: 'clarity', label: 'Clarity', min: 0, max: 1, step: 0.01, default: 0.6, group: 'Matter', showWhen: { ...LIQUID, liquidStyle: ['ink', 'water'] } },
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
  { kind: 'slider', key: 'morphSpeed', label: 'Morph speed', min: 0, max: 3, step: 0.05, default: 1, group: 'Motion' },
  { kind: 'slider', key: 'impulse', label: 'Impulse', min: 0, max: 1, step: 0.01, default: 0, group: 'Motion' },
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
  optics: { exposure: number; bloom: number; streak: number; aa?: boolean };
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

/** Ink over a model: no room and no haze; a dark studio whose softbox
 *  strips put long highlights on the liquid, a key, a rim and a top light. */
const OVER_MODEL: Stage = {
  camera: camera([1.3, 1.25, 3.1], [0, 0.78, 0], 45, 5.6),
  lights: [
    spot([-2.2, 3.6, 2.4], [0, 0.8, 0], [1, 0.97, 0.93], 700, 0.3, 1.4),
    spot([1.8, 3.2, -2.6], [0, 0.9, 0], [0.82, 0.88, 1], 900, 0.26, 1.2),
    spot([0.2, 5.2, 0.4], [0, 0.6, 0], [1, 1, 1], 350, 0.32, 1.6),
  ],
  fog: { ...fog(0, [1, 1, 1]), ambient: 0 },
  optics: { exposure: 1.1, bloom: 0.04, streak: 0, aa: true },
  environment: { kind: 'studio', sun: [0.7, 0.45, 30, 7] },
  props: [],
};

/** Glass over the layer below or the light sphere: no room, no lamps; the
 *  picture is the world.
 *  The camera sits at z = 3.2 (the core keeps grown forms in front of it). */
const OVER_LAYER: Stage = {
  camera: { ...camera([0, 1, 3.2], [0, 1, 0], 40, 22) },
  lights: [],
  fog: { ...fog(0, [1, 1, 1]), ambient: 0 },
  optics: { exposure: 1, bloom: 0.03, streak: 0 },
  environment: { kind: 'dusk', sun: [0.6, 0.12, 380, 3] },
  props: [],
};

const GLASS_DEFAULTS = Object.fromEntries(
  forgeMatterParamSchema.filter((c) => c.kind === 'slider' && (c.group === 'Shape' || c.group === 'Glass')).map((c) => [c.key, c]),
) as Record<string, Extract<ParamControl, { kind: 'slider' }>>;

/** The glass shape and look keys the core reads (matter_layer.rs GlassShape). */
function glassParams(p: Record<string, unknown>, layerBelowId: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, c] of Object.entries(GLASS_DEFAULTS)) out[key] = num(p[key], c.default, c.min, c.max);
  // The panel's colours are 0..255; the core takes 0..1.
  const tint = (Array.isArray(p.tint) && p.tint.length >= 3 ? p.tint.slice(0, 3) : [255, 115, 190]).map((v) => num(v, 255, 0, 255) / 255);
  out.tint = tint;
  // The layer below when there is one, else the light sphere (a saved
  // 'studio' plays as the sphere too).
  out.backdrop = p.backdrop !== 'space' && p.backdrop !== 'studio' && layerBelowId ? 'layer' : 'space';
  return out;
}

/**
 * The layer a Glass layer refracts: the next visible layer under it in the
 * stack (index 0 is the top), or null.
 */
export function forgeLayerBelow(layerId: string, layers: readonly Layer[] | null | undefined): string | null {
  if (!layers) return null;
  const at = layers.findIndex((l) => l.id === layerId);
  if (at < 0) return null;
  for (let i = at + 1; i < layers.length; i++) {
    const l = layers[i];
    if (l.visible !== false && l.type !== 'mask') return l.id;
  }
  return null;
}

/** White glazed ceramic, as the ink form. */
const CERAMIC = { albedo: [0.86, 0.85, 0.82], roughness: 0.12, clearcoat: 0.3 };

/** model3dNative.ts `MATERIALS`: the index the core's model look reads. */
const MODEL_MATERIALS = [
  'source', 'standard', 'wireframe', 'glass', 'chrome', 'hologram', 'lava', 'ice',
  'neon', 'xray', 'toon', 'matcap', 'fresnel', 'dissolve', 'glitch', 'normal', 'depth',
];

/** A 0-255 sRGB colour as linear 0-1 (the forge lights in linear). */
const linear = (rgb: unknown, fallback: Vec3): Vec3 => {
  const c = Array.isArray(rgb) && rgb.length >= 3 ? rgb : fallback;
  return [0, 1, 2].map((i) => Math.pow(num(c[i], fallback[i], 0, 255) / 255, 2.2)) as Vec3;
};

/** A 3D model layer's material as the forge draws it: the surface and the
 *  mode with its settings (`ModelLook` in the core). */
export function modelLayerLook(layer: Layer) {
  const c = layer.model3dContent!;
  const mode = Math.max(0, MODEL_MATERIALS.indexOf(c.materialType ?? 'source'));
  const emissive = linear(c.materialEmissive, [0, 0, 0]).map((v) => v * num(c.materialEmissiveIntensity, 0, 0, 8)) as Vec3;
  const p: Record<string, [number, number, number, number]> = {
    glass: [num(c.glassIOR, 1.5, 1, 2.5), num(c.glassThickness, 1, 0, 3), 0, 0],
    chrome: [num(c.chromeReflectivity, 0.9, 0, 1), 0, 0, 0],
    hologram: [num(c.hologramScanSpeed, 2, 0.05, 20), num(c.hologramScanCount, 30, 4, 120), 0, 0],
    lava: [num(c.lavaFlowSpeed, 1, 0, 10), num(c.lavaCrackIntensity, 1, 0, 3), 0, 0],
    ice: [num(c.iceFrostIntensity, 0.5, 0, 1), 0, 0, 0],
    toon: [num(c.toonLevels, 4, 2, 12), 0, 0, 0],
    fresnel: [num(c.fresnelPower, 2, 0.3, 8), 0, 0, 0],
    dissolve: [num(c.dissolveAmount, 0, 0, 1), num(c.dissolveEdgeWidth, 0.05, 0, 0.5), 0, 0],
  };
  const rimColour = c.materialType === 'fresnel' ? c.fresnelColor : c.hologramRimColor;
  const auxColour = c.materialType === 'dissolve' ? c.dissolveEdgeColor : c.lavaGlowColor;
  return {
    material: {
      albedo: linear(c.materialColor, [200, 200, 200]),
      roughness: num(c.materialRoughness, 0.5, 0.02, 1),
      // Its own colours light as plain paint, as on the 3D layer.
      metallic: mode === 0 ? 0 : num(c.materialMetalness, 0, 0, 1),
      emissive,
      clearcoat: 0,
    },
    look: {
      mode,
      p: p[c.materialType] ?? [0, 0, 0, 0],
      rim: [...linear(rimColour, [80, 200, 255]), num(c.hologramGlitchIntensity, 0, 0, 2)],
      aux: [...linear(auxColour, [255, 120, 20]), 0],
    },
  };
}

/**
 * The 3D model layer the ink pours over, as a Forge `model` producer: the
 * core loads its mesh (normalized to a 4-unit longest side, centred), draws
 * it as on its own layer (or in ceramic) and voxelizes it as the liquid's collider.
 */
function pourOverModel(p: Record<string, unknown>, layers: readonly Layer[] | null | undefined) {
  const id = typeof p.pourOver === 'string' ? p.pourOver : '';
  const picked = id ? layers?.find((l) => l.id === id) : null;
  // A flat layer (SVG, text, image): its picture stands up as a bevelled
  // slab the core builds from the layer's frame.
  if (picked && picked.type !== 'model3d') {
    return {
      sourceId: `logo:${picked.id}`,
      producer: null,
      logoSource: `layer-frame:${picked.id}`,
      logo: {
        size: 1.2 * num(p.modelSize, 1, 0.3, 1.5),
        depth: num(p.logoDepth, 0.16, 0.02, 0.6),
        bevel: num(p.logoBevel, 0.012, 0, 0.08),
        // Its centre at the camera's aim: the pour runs over it and drips
        // off to the pool below.
        height: 0.8 + num(p.modelHeight, 0, -0.5, 0.8),
        turn: (num(p.modelTurn, 0, -180, 180) * Math.PI) / 180,
        x: num(p.modelX, 0, -0.7, 0.7),
        z: num(p.modelZ, 0, -0.7, 0.7),
      },
    };
  }
  const layer = picked && picked.model3dContent?.modelData ? picked : null;
  if (!layer) return null;
  const sourceId = `gpu:${layer.id}:model3d`;
  // Longest side 1.2 m at size 1, standing on the floor.
  const s = 0.3 * num(p.modelSize, 1, 0.3, 1.5);
  return {
    sourceId,
    logoSource: null,
    logo: null,
    producer: {
      kind: 'model',
      sourceId,
      position: [num(p.modelX, 0, -0.7, 0.7), 0.62 * (s / 0.3) + num(p.modelHeight, 0, -0.5, 0.8), num(p.modelZ, 0, -0.7, 0.7)],
      scale: [s, s, s],
      rotationY: (num(p.modelTurn, 0, -180, 180) * Math.PI) / 180,
      rotationX: (num(p.modelTilt, 0, -180, 180) * Math.PI) / 180,
      rotationZ: (num(p.modelRoll, 0, -180, 180) * Math.PI) / 180,
      // A filled model holds still: its inside is measured once.
      spin: p.pourMode === 'fill' ? 0 : num(p.modelSpin, 0, -1, 1),
      ...(p.modelLook === 'ceramic' ? { material: CERAMIC } : modelLayerLook(layer)),
    },
  };
}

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

/** The `forge` graph layer's params for a Glass & Liquid layer. With the
 *  glass over the layer below, `backdropSource` names that layer's frame. */
export function forgeMatterParams(
  params: Record<string, unknown> | null | undefined,
  layerBelowId: string | null = null,
  layers?: readonly Layer[] | null,
  live?: LiveEmitterSet | null,
): { forge: Record<string, unknown> } {
  const p = params ?? {};
  const preset: ForgeMatterPreset = isForgeMatterPreset(p.preset) ? p.preset : 'morph-glass';
  const glass = GLASS_PRESETS.includes(preset) ? glassParams(p, layerBelowId) : null;
  const overLayer = glass?.backdrop === 'layer';
  const model = preset === 'viscous-ink' ? pourOverModel(p, layers) : null;
  const stage = glass ? OVER_LAYER : model ? OVER_MODEL : STAGES[preset];
  const floor = !model || p.floor !== false;
  // The layer poured over is never also the picture behind.
  const below = layerBelowId && layerBelowId !== p.pourOver ? layerBelowId : null;
  const inkBackdrop = model ? (p.inkBackdrop === 'black' || p.inkBackdrop === 'space' ? p.inkBackdrop : below ? 'layer' : 'black') : null;
  const liquidColour = (Array.isArray(p.liquidColour) && p.liquidColour.length >= 3 ? p.liquidColour.slice(0, 3) : [255, 40, 150]).map((v) => num(v, 128, 0, 255) / 255);
  const material = typeof p.material === 'string' && ['gold', 'ink', 'jelly'].includes(p.material) ? p.material : 'auto';
  return {
    forge: {
      ...(overLayer || inkBackdrop === 'layer' ? { backdropSource: `layer-frame:${overLayer ? layerBelowId : below}` } : {}),
      ...(model?.logoSource ? { logoSource: model.logoSource } : {}),
      camera: stage.camera,
      lights: stage.lights,
      fog: stage.fog,
      optics: { ...stage.optics, exposure: stage.optics.exposure * num(p.exposure, 1, 0.25, 3) },
      environment: stage.environment,
      producers: [
        // Over a model the floor is invisible: it only makes the pour pool.
        ...(glass || model || !floor ? [] : [FLOOR]),
        ...stage.props,
        ...(model?.producer ? [model.producer] : []),
        {
          kind: 'matter',
          preset,
          material,
          viscosity: num(p.viscosity, 1, 0.25, 4),
          pour: num(p.pour, 1, 0, 2),
          morphSpeed: num(p.morphSpeed, 1, 0, 3),
          impulse: num(p.impulse, 0, 0, 1),
          ...liveMatterFields(live, num(p.pour, 1, 0, 2)),
          ...(glass ?? {}),
          ...(model ? {
            collider: model.sourceId,
            backdrop: inkBackdrop,
            liquidColour,
            clarity: num(p.clarity, 0.6, 0, 1),
            amount: num(p.amount, 0.4, 0.05, 1),
            floor,
            pourTake: num(p.pourTake, 0, 0, 1e6),
            pourX: num(p.pourX, 0, -0.7, 0.7),
            pourZ: num(p.pourZ, 0, -0.7, 0.7),
            ...(model.logo ? { logo: model.logo } : {}),
            pourWidth: num(p.pourWidth, 0, 0, 1),
            style: typeof p.liquidStyle === 'string' && ['water', 'lava', 'chocolate'].includes(p.liquidStyle) ? p.liquidStyle : 'ink',
            // Filling: a model's inside, or a flat shape's outline as a room.
            ...(p.pourMode === 'fill' ? { fill: true, walls: p.walls === 'hidden' ? 'hidden' : 'glass' } : {}),
          } : {}),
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
