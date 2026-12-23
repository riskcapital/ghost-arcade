/**
 * Lumen Flora (`forge-lumen-flora`): Macro UV-fluorescence & bioluminescent
 * stacked botanical time-lapse Specter.
 *
 * Flowers bloom strictly UPWARD along a living vertical stalk: out of each
 * incandescent translucent calyx heart a slender stem shoots up to bloom the
 * next unique tier — from stacked UV violet-and-gold chalices with sweeping
 * teardrop whip-tendrils to coral-and-cyan floret crowns studded with glossy
 * royal-violet anther cylinders and forked curling turquoise stigmas.
 */
import type { GpuShaderDef, GpuShaderLook, ParamControl } from '$lib/renderer/gpuShaderTypes';
import type { LiveEmitterSet } from '$lib/control/liveEmitters';
import { APPARITION_CATEGORY } from './apparition';
import { apparitionControls, apparitionOptics } from './apparitionLook';
import { compileGraph } from '$lib/apparition/compiler';
import { apparitionParams } from '$lib/apparition/scene';
import type { ApparitionGraph, GraphNode, ParamValue } from '$lib/apparition/studio/graph';
import { connect } from '$lib/apparition/studio/creative';
import { layoutGraph } from '$lib/apparition/studio/templates';
import { NODE_BY_TYPE, defaultValues } from '$lib/apparition/studio/nodes';
import type { ApparitionBundle } from '$lib/apparition/schema';
import {
  LUMEN_FLORA_NODE,
  LUMEN_FLORA_PARTS,
  LUMEN_FLORA_SPECIES_OPTIONS,
  LUMEN_FLORA_TEXTURE_OPTIONS,
  type LumenFloraSpecies,
  type LumenFloraTexture,
} from '$lib/apparition/studio/lumenFloraNode';

export {
  LUMEN_FLORA_NODE,
  LUMEN_FLORA_PARTS,
  LUMEN_FLORA_SPECIES_OPTIONS,
  LUMEN_FLORA_TEXTURE_OPTIONS,
  type LumenFloraSpecies,
  type LumenFloraTexture,
};

const slider = (group: string, key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamControl => ({
  kind: 'slider',
  group,
  key,
  label,
  min,
  max,
  step,
  default: def,
});

const LENS_EXTRA_KEYS = new Set(['giMode', 'giStrength', 'halation', 'starburst', 'denoise', 'artMedium', 'artStrength', 'cinematic', 'grain', 'tone']);

export const LUMEN_FLORA_CAMERA_MODES = [
  { value: 'hero-low', label: 'Hero Low Macro (Chalice Glow)' },
  { value: 'portrait', label: 'Vertical Botanical Portrait' },
  { value: 'follow', label: 'Follow Climb (3/4 Macro)' },
  { value: 'top-down', label: 'Into the Glowing Heart' },
  { value: 'orbit-slow', label: 'Slow Macro Turntable' },
] as const;

export type LumenFloraCameraMode = (typeof LUMEN_FLORA_CAMERA_MODES)[number]['value'];

const controls: ParamControl[] = [
  {
    kind: 'select',
    group: 'Botany',
    key: 'species',
    label: 'Botanical Species',
    default: 'chalice',
    options: LUMEN_FLORA_SPECIES_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  },
  {
    kind: 'select',
    group: 'Material',
    key: 'texture',
    label: 'Surface Material',
    default: 'uv-gelatin',
    options: LUMEN_FLORA_TEXTURE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  },
  slider('Botany', 'speed', 'Time-Lapse Speed', 0.02, 3.0, 0.55, 0.02),
  slider('Botany', 'mutation', 'Tier Mutation', 0, 1, 0.35, 0.02),
  slider('Botany', 'fullness', 'Bloom Fullness', 0.45, 1.75, 1.05, 0.02),
  slider('Botany', 'tierSpacing', 'Tier Spacing', 0.65, 2.2, 1.18, 0.02),
  slider('Botany', 'tendrilReach', 'Tendril Reach', 0.4, 2.2, 1.15, 0.02),
  slider('Botany', 'heartGlow', 'Heart Fluorescence', 0.2, 3.0, 1.25, 0.05),
  slider('Botany', 'seed', 'Botanical Seed', 0, 50, 11, 1),
  slider('Botany', 'drive', 'Audio Bloom Pulse', 0, 2, 0.75, 0.05),

  { kind: 'color', group: 'Fluorescence', key: 'stemColor', label: 'Stem & Base Pigment', default: [86, 28, 128] },
  { kind: 'color', group: 'Fluorescence', key: 'calyxColor', label: 'Calyx / Cushion Pigment', default: [158, 52, 212] },
  { kind: 'color', group: 'Fluorescence', key: 'heartColor', label: 'Heart Fluorescence', default: [255, 138, 58] },
  { kind: 'color', group: 'Fluorescence', key: 'stamenColor', label: 'Stamen / Anther Pigment', default: [248, 108, 162] },
  { kind: 'color', group: 'Fluorescence', key: 'tipColor', label: 'Tendril / Stigma Tip', default: [78, 48, 242] },

  slider('Hair & Fuzz', 'hairLength', 'Trichome Length', 0.04, 0.55, 0.16, 0.01),
  slider('Hair & Fuzz', 'hairDensity', 'Trichome Density', 32, 220, 140, 4),
  slider('Hair & Fuzz', 'hairCurl', 'Trichome Curl', 0, 1, 0.35, 0.02),

  {
    kind: 'select',
    group: 'Camera',
    key: 'cameraMode',
    label: 'Camera Framing',
    default: 'hero-low',
    options: LUMEN_FLORA_CAMERA_MODES.map((o) => ({ value: o.value, label: o.label })),
  },
  slider('Camera', 'orbit', 'Camera Orbit', -3.14, 3.14, 0.18, 0.01),
  slider('Camera', 'elevation', 'Camera Elevation (°)', -55, 75, 10, 0.5),
  slider('Camera', 'distance', 'Macro Distance', 1.4, 7.5, 4.45, 0.05),
  slider('Camera', 'cameraX', 'Camera Pan X', -2.5, 2.5, 0, 0.02),
  slider('Camera', 'cameraY', 'Height Offset', -2.0, 2.0, 0.26, 0.02),
  slider('Camera', 'cameraRoll', 'Camera Roll (°)', -180, 180, 0, 0.5),
  slider('Camera', 'autoOrbit', 'Auto-Orbit Speed', -1.5, 1.5, 0.12, 0.02),
  slider('Camera', 'sway', 'Macro Breath Sway', 0, 1.0, 0.15, 0.02),
  slider('Camera', 'lens', 'Macro Lens (mm)', 24, 135, 48, 1),
  slider('Camera', 'focusOffset', 'Focus Rack (m)', -2.5, 2.5, 0, 0.05),
  slider('Camera', 'aperture', 'Aperture (f-stop)', 1.0, 16, 2.4, 0.1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.45, 0.085, 0.005),
  slider('Camera', 'exposure', 'Exposure', 0.2, 2.4, 0.78, 0.02),

  ...apparitionControls
    .filter((c) => LENS_EXTRA_KEYS.has(c.key))
    .map((c) => ({ ...c, group: c.key === 'giMode' || c.key === 'giStrength' ? 'Lighting' : 'Lens' })),
];

function deriveDefaults(schema: ParamControl[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of schema) {
    out[c.key] = Array.isArray(c.default) ? [...c.default] : c.default;
  }
  return out;
}

export const lumenFloraLooks: GpuShaderLook[] = [
  {
    id: 'uv-violet-chalice',
    label: 'UV Violet & Gold Chalice',
    params: {
      species: 'chalice',
      texture: 'uv-gelatin',
      speed: 0.55,
      mutation: 0.3,
      fullness: 1.08,
      tierSpacing: 1.15,
      tendrilReach: 1.28,
      heartGlow: 1.25,
      stemColor: [86, 28, 128],
      calyxColor: [158, 52, 212],
      heartColor: [255, 138, 58],
      stamenColor: [248, 108, 162],
      tipColor: [78, 48, 242],
      cameraMode: 'hero-low',
      distance: 4.45,
      elevation: 10,
      cameraY: 0.26,
      lens: 48,
      aperture: 2.4,
      bloom: 0.085,
      exposure: 0.78,
      halation: 0.32,
      cinematic: true,
      grain: 0.12,
    },
  },
  {
    id: 'cyan-floret-crown',
    label: 'Cyan & Coral Floret Crown',
    params: {
      species: 'cyan-crown',
      texture: 'uv-gelatin',
      speed: 0.48,
      mutation: 0.22,
      fullness: 1.15,
      tierSpacing: 1.85,
      tendrilReach: 1.0,
      heartGlow: 1.1,
      stemColor: [242, 62, 88],
      calyxColor: [18, 186, 232],
      heartColor: [255, 214, 48],
      stamenColor: [74, 18, 162],
      tipColor: [56, 210, 236],
      cameraMode: 'portrait',
      distance: 4.35,
      elevation: 4,
      cameraY: 0.34,
      lens: 52,
      aperture: 2.6,
      bloom: 0.07,
      exposure: 0.76,
      halation: 0.18,
      cinematic: true,
      grain: 0.1,
    },
  },
  {
    id: 'evolving-uv-tower',
    label: 'Evolving UV Spire',
    params: {
      species: 'evolving',
      texture: 'uv-gelatin',
      speed: 0.68,
      mutation: 0.78,
      fullness: 1.08,
      tierSpacing: 1.22,
      tendrilReach: 1.22,
      heartGlow: 1.35,
      stemColor: [168, 56, 146],
      calyxColor: [142, 112, 255],
      heartColor: [255, 184, 86],
      stamenColor: [255, 96, 178],
      tipColor: [78, 218, 255],
      cameraMode: 'follow',
      distance: 3.55,
      elevation: 14,
      lens: 56,
      aperture: 2.4,
      halation: 0.34,
      giMode: 'nrc',
      giStrength: 0.85,
      cinematic: true,
      grain: 0.12,
    },
  },
  {
    id: 'anemone-nocturne',
    label: 'Magenta Anemone Plume',
    params: {
      species: 'anemone',
      texture: 'uv-gelatin',
      speed: 0.58,
      mutation: 0.42,
      fullness: 1.2,
      tierSpacing: 1.15,
      tendrilReach: 1.48,
      heartGlow: 1.5,
      stemColor: [112, 22, 98],
      calyxColor: [255, 58, 168],
      heartColor: [255, 210, 96],
      stamenColor: [120, 232, 255],
      tipColor: [152, 72, 255],
      cameraMode: 'top-down',
      distance: 3.4,
      elevation: 36,
      lens: 54,
      aperture: 2.0,
      bloom: 0.15,
      halation: 0.42,
      starburst: 0.28,
      cinematic: true,
      grain: 0.14,
    },
  },
  {
    id: 'fuzzy-trichome',
    label: 'Fuzzy UV Trichomes (GPU Strands)',
    params: {
      species: 'cyan-crown',
      texture: 'hair',
      speed: 0.46,
      mutation: 0.3,
      fullness: 1.12,
      tierSpacing: 1.38,
      heartGlow: 1.2,
      stemColor: [255, 86, 118],
      calyxColor: [56, 214, 252],
      heartColor: [255, 216, 108],
      stamenColor: [128, 44, 220],
      tipColor: [118, 238, 255],
      hairLength: 0.18,
      hairDensity: 164,
      hairCurl: 0.38,
      cameraMode: 'portrait',
      distance: 3.15,
      elevation: 6,
      cameraY: 0.28,
      lens: 68,
      aperture: 2.6,
      bloom: 0.08,
    },
  },
  {
    id: 'velvet-orchid-spire',
    label: 'Ray-Wave Velvet Spire',
    params: {
      species: 'bell-spire',
      texture: 'velvet',
      speed: 0.52,
      mutation: 0.45,
      fullness: 1.12,
      tierSpacing: 1.24,
      tendrilReach: 1.28,
      heartGlow: 1.25,
      stemColor: [64, 28, 92],
      calyxColor: [148, 52, 186],
      heartColor: [255, 192, 92],
      stamenColor: [255, 148, 128],
      tipColor: [96, 118, 255],
      cameraMode: 'orbit-slow',
      distance: 3.6,
      elevation: 12,
      lens: 58,
      giMode: 'nrc',
      giStrength: 0.95,
      halation: 0.32,
      cinematic: true,
      grain: 0.14,
    },
  },
  {
    id: 'opal-goo-chalice',
    label: 'Bioluminescent Opal Goo',
    params: {
      species: 'chalice',
      texture: 'goo',
      speed: 0.55,
      mutation: 0.38,
      fullness: 1.1,
      tierSpacing: 1.16,
      tendrilReach: 1.32,
      heartGlow: 1.4,
      stemColor: [42, 128, 168],
      calyxColor: [96, 218, 255],
      heartColor: [255, 178, 118],
      stamenColor: [255, 112, 224],
      tipColor: [144, 108, 255],
      cameraMode: 'hero-low',
      distance: 3.25,
      elevation: 10,
      lens: 64,
      starburst: 0.44,
      halation: 0.38,
      cinematic: true,
      grain: 0.1,
    },
  },
  {
    id: 'botanical-ink-plate',
    label: 'UV Botanical Ink Plate',
    params: {
      species: 'chalice',
      texture: 'ink',
      speed: 0.5,
      mutation: 0.4,
      fullness: 1.08,
      tierSpacing: 1.18,
      tendrilReach: 1.3,
      heartGlow: 1.2,
      stemColor: [28, 42, 62],
      calyxColor: [228, 232, 242],
      heartColor: [255, 86, 54],
      stamenColor: [142, 76, 224],
      tipColor: [72, 168, 255],
      cameraMode: 'portrait',
      distance: 3.4,
      elevation: 8,
      lens: 60,
      artMedium: 'signal-ink',
      artStrength: 0.9,
      denoise: 0.22,
    },
  },
];

export const lumenFloraDef: GpuShaderDef = {
  id: 'forge-lumen-flora',
  label: 'Lumen Flora',
  category: APPARITION_CATEGORY,
  nativeOnly: true,
  exactLoop: true,
  needsSource: false,
  description:
    'Macro UV-fluorescent stacked botanical time-lapse: translucent violet-gold chalices with teardrop whip-tendrils and coral-cyan floret crowns with violet anther tubes and forked curling stigmas bloom upward through darkfield studio light.',
  paramSchema: controls,
  defaultParams: deriveDefaults(controls),
  looks: lumenFloraLooks,
};

const bundleCache = new Map<LumenFloraTexture, ApparitionBundle>();

function materialForTexture(texture: LumenFloraTexture, partName: string): Record<string, unknown> {
  if (partName === 'UV Spores') {
    return { albedo: [200, 200, 200], metallic: 0.0, roughness: 0.2, clearcoat: 0.3, glow: 1.25 };
  }
  if (partName === 'Luminous Heart & Cushion') {
    return {
      albedo: [186, 186, 186],
      metallic: 0.0,
      roughness: texture === 'goo' ? 0.08 : 0.34,
      clearcoat: texture === 'goo' ? 0.95 : 0.32,
      sss: 0.9,
      glow: 0.62,
    };
  }
  if (partName === 'Stamens & Anthers') {
    return {
      albedo: [176, 176, 176],
      metallic: texture === 'metal' ? 0.92 : 0.28,
      roughness: texture === 'metal' ? 0.16 : 0.22,
      clearcoat: 0.78,
      iridescence: 0.35,
      sss: 0.45,
      glow: 0.48,
    };
  }
  if (partName === 'Forked Stigmas & Cilia') {
    return {
      albedo: [176, 176, 176],
      metallic: 0.05,
      roughness: 0.34,
      clearcoat: 0.4,
      sss: 0.65,
      glow: 0.52,
    };
  }
  switch (texture) {
    case 'uv-gelatin':
      return {
        albedo: [168, 168, 168],
        metallic: 0.0,
        roughness: 0.28,
        clearcoat: 0.44,
        iridescence: 0.26,
        sss: 0.88,
        glow: 0.42,
      };
    case 'velvet':
      return { albedo: [255, 255, 255], metallic: 0.0, roughness: 0.84, clearcoat: 0.0, sss: 0.48, finish: 'velvet', finishAmount: 0.92, glow: 0.55 };
    case 'silk':
      return { albedo: [255, 255, 255], metallic: 0.06, roughness: 0.32, clearcoat: 0.32, sss: 0.62, finish: 'satin', finishAmount: 0.9, glow: 0.62 };
    case 'hair':
      return { albedo: [255, 255, 255], metallic: 0.0, roughness: 0.86, clearcoat: 0.0, sss: 0.45, glow: 0.52 };
    case 'goo':
      return { albedo: [255, 255, 255], metallic: 0.18, roughness: 0.05, clearcoat: 1.0, iridescence: 0.95, diffraction: 0.22, gratingSpacingNm: 1180, sss: 0.75, glow: 0.72 };
    case 'metal':
      return { albedo: [255, 255, 255], metallic: 0.95, roughness: 0.14, clearcoat: 0.68, diffraction: 0.45, gratingSpacingNm: 1520, glow: 0.52 };
    case 'ink':
      return { albedo: [255, 255, 255], metallic: 0.0, roughness: 0.78, clearcoat: 0.0, glow: 0.62 };
  }
}

function addNode(g: ApparitionGraph, type: string, values: Record<string, ParamValue> = {}): GraphNode {
  const def = NODE_BY_TYPE.get(type);
  if (!def) throw new Error(`Unknown Apparition node type: ${type}`);
  const taken = new Set(g.nodes.map((n) => n.id));
  const base = type.replace(/[^a-z]/gi, '').slice(0, 10).toLowerCase() || 'node';
  let id = `${base}1`;
  for (let i = 1; taken.has(id); i++) id = `${base}${i}`;
  const node: GraphNode = { id, type, x: 0, y: 0, values: { ...defaultValues(def), ...values } };
  g.nodes.push(node);
  return node;
}

export function buildLumenFloraGraph(texture: LumenFloraTexture = 'uv-gelatin'): ApparitionGraph {
  const g: ApparitionGraph = {
    version: 1,
    id: `lumen-flora-${texture}`,
    label: 'Lumen Flora',
    description: lumenFloraDef.description,
    nodes: [],
    wires: [],
  };
  const out = addNode(g, 'output');

  const kSpecies = addNode(g, 'expose', { name: 'Species Idx', group: 'Botany', min: 0, max: 4, default: 0 });
  const kSpeed = addNode(g, 'expose', { name: 'Speed', group: 'Botany', min: 0.02, max: 3, default: 0.55 });
  const kMutation = addNode(g, 'expose', { name: 'Mutation', group: 'Botany', min: 0, max: 1, default: 0.35 });
  const kFullness = addNode(g, 'expose', { name: 'Fullness', group: 'Botany', min: 0.45, max: 1.75, default: 1.05 });
  const kSpacing = addNode(g, 'expose', { name: 'Tier Spacing', group: 'Botany', min: 0.65, max: 2.2, default: 1.18 });
  const kReach = addNode(g, 'expose', { name: 'Tendril Reach', group: 'Botany', min: 0.4, max: 2.2, default: 1.15 });
  const kHeart = addNode(g, 'expose', { name: 'Heart Glow', group: 'Botany', min: 0.2, max: 3.0, default: 1.25 });
  const kSeed = addNode(g, 'expose', { name: 'Seed', group: 'Botany', min: 0, max: 50, default: 11 });
  const kDrive = addNode(g, 'expose', { name: 'Drive', group: 'Botany', min: 0, max: 2, default: 0.75 });
  const kStemCol = addNode(g, 'colorControl', { name: 'Stem Color', group: 'Fluorescence', default: [86, 28, 128] });
  const kCalyxCol = addNode(g, 'colorControl', { name: 'Calyx Color', group: 'Fluorescence', default: [158, 52, 212] });
  const kHeartCol = addNode(g, 'colorControl', { name: 'Heart Color', group: 'Fluorescence', default: [255, 138, 58] });
  const kStamenCol = addNode(g, 'colorControl', { name: 'Stamen Color', group: 'Fluorescence', default: [248, 108, 162] });
  const kTipCol = addNode(g, 'colorControl', { name: 'Tip Color', group: 'Fluorescence', default: [78, 48, 242] });

  const sharedLinks: Array<[string, string]> = [
    [kSpecies.id, 'speciesIdx'],
    [kSpeed.id, 'speed'],
    [kMutation.id, 'mutation'],
    [kFullness.id, 'fullness'],
    [kSpacing.id, 'tierSpacing'],
    [kReach.id, 'tendrilReach'],
    [kHeart.id, 'heartGlow'],
    [kSeed.id, 'seed'],
    [kDrive.id, 'drive'],
    [kStemCol.id, 'stemColor'],
    [kCalyxCol.id, 'calyxColor'],
    [kHeartCol.id, 'heartColor'],
    [kStamenCol.id, 'stamenColor'],
    [kTipCol.id, 'tipColor'],
  ];

  for (const part of LUMEN_FLORA_PARTS) {
    const geom = addNode(g, 'lumenFlora', { part: part.name });
    for (const [src, port] of sharedLinks) {
      connect(g, { from: { node: src, port: 'out' }, to: { node: geom.id, port } });
    }
    const mat = addNode(g, 'materialLayer', materialForTexture(texture, part.name) as Record<string, any>);
    const dress = addNode(g, 'dressForm');
    connect(g, { from: { node: geom.id, port: 'out' }, to: { node: dress.id, port: 'in' } });
    connect(g, { from: { node: mat.id, port: 'out' }, to: { node: dress.id, port: 'material' } });
    connect(g, { from: { node: dress.id, port: 'out' }, to: { node: out.id, port: 'forms' } });
  }

  // Darkfield UV macro lighting rig: restrained dramatic spots so deep saturated UV pigments never clip white!
  const lHeartKey = addNode(g, 'spotlight', {
    x: 0.35,
    y: 4.2,
    z: 1.5,
    targetX: 0,
    targetY: 1.32,
    targetZ: 0,
    color: [255, 206, 152],
    intensity: texture === 'hair' ? 120 : 210,
    angle: 0.85,
  });
  const lUvRimL = addNode(g, 'spotlight', {
    x: -2.8,
    y: 2.0,
    z: -1.8,
    targetX: 0,
    targetY: 1.15,
    targetZ: 0,
    color: [112, 86, 255],
    intensity: texture === 'hair' ? 100 : 185,
    angle: 1.05,
  });
  const lUvRimR = addNode(g, 'spotlight', {
    x: 2.6,
    y: 1.6,
    z: -1.4,
    targetX: 0,
    targetY: 1.15,
    targetZ: 0,
    color: [72, 212, 255],
    intensity: texture === 'hair' ? 90 : 145,
    angle: 1.0,
  });
  connect(g, { from: { node: lHeartKey.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
  connect(g, { from: { node: lUvRimL.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
  connect(g, { from: { node: lUvRimR.id, port: 'out' }, to: { node: out.id, port: 'lights' } });

  // Pure darkfield black void environment (very low strips so the macro background stays jet black)
  const env = addNode(g, 'environment', { kind: 'studio', strips: 0.35, sunIntensity: 2.5 });
  connect(g, { from: { node: env.id, port: 'out' }, to: { node: out.id, port: 'environment' } });

  const lensFx = addNode(g, 'opticalLens', {
    halation: texture === 'uv-gelatin' || texture === 'goo' ? 0.34 : 0.18,
    starburst: texture === 'metal' || texture === 'goo' ? 0.38 : 0.12,
    catsEye: 0.28,
    denoise: 0.32,
    sssss: texture === 'uv-gelatin' || texture === 'silk' || texture === 'goo' ? 0.62 : 0.2,
    hrcGi: 0,
    caustics: 'off',
  });
  connect(g, { from: { node: lensFx.id, port: 'out' }, to: { node: out.id, port: 'opticalLens' } });

  if (texture === 'hair') {
    const kHLen = addNode(g, 'expose', { name: 'Hair Length', group: 'Hair', min: 0.04, max: 0.55, default: 0.16 });
    const kHDen = addNode(g, 'expose', { name: 'Hair Density', group: 'Hair', min: 32, max: 220, default: 140 });
    const kHCurl = addNode(g, 'expose', { name: 'Hair Curl', group: 'Hair', min: 0, max: 1, default: 0.35 });
    const fur = addNode(g, 'hairFur', {
      enabled: true,
      mode: 'strands',
      plume: true,
      length: 0.16,
      density: 140,
      thickness: 0.36,
      taper: 1.45,
      clump: 0.42,
      stiffness: 0.44,
      gravity: 0.12,
      curl: 0.35,
      windStrength: 0.35,
      windFreq: 1.5,
      rootColor: [64, 198, 246],
      tipColor: [212, 248, 255],
      roughness: 0.34,
    });
    connect(g, { from: { node: kHLen.id, port: 'out' }, to: { node: fur.id, port: 'length' } });
    connect(g, { from: { node: kHDen.id, port: 'out' }, to: { node: fur.id, port: 'density' } });
    connect(g, { from: { node: kHCurl.id, port: 'out' }, to: { node: fur.id, port: 'curl' } });
    connect(g, { from: { node: fur.id, port: 'out' }, to: { node: out.id, port: 'fur' } });
  }

  if (texture === 'ink') {
    const art = addNode(g, 'artMedium', {
      mode: 'signal-ink',
      amount: 0.9,
      strokeSize: 1.0,
      impasto: 0.75,
      edgeInk: 1.0,
      paperGrain: 0.35,
      boilFps: 12,
      pigmentMix: 1.0,
    });
    connect(g, { from: { node: art.id, port: 'out' }, to: { node: out.id, port: 'artMedium' } });
  }

  const cam = addNode(g, 'camera', {
    orbit: 0.18,
    distance: 3.35,
    height: 0.35,
    targetX: 0,
    targetY: 1.28,
    targetZ: 0,
    lens: 62,
    fStop: 2.2,
    bloom: 0.12,
    exposure: 1.04,
  });
  connect(g, { from: { node: cam.id, port: 'out' }, to: { node: out.id, port: 'camera' } });

  return layoutGraph(g);
}

function getLumenFloraBundle(texture: LumenFloraTexture): ApparitionBundle {
  const hit = bundleCache.get(texture);
  if (hit) return hit;
  const compiled = compileGraph(buildLumenFloraGraph(texture));
  if (!compiled.bundle) {
    throw new Error(`Lumen Flora (${texture}) compile error: ${compiled.issues.map((i) => i.message).join('; ')}`);
  }
  bundleCache.set(texture, compiled.bundle);
  return compiled.bundle;
}

const num = (v: unknown, fallback: number, lo: number, hi: number) => {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function lumenFloraParams(
  values?: Record<string, unknown> | null,
  live?: LiveEmitterSet | null,
): { forge: Record<string, any> } {
  const v = values ?? {};
  const texture = (LUMEN_FLORA_TEXTURE_OPTIONS.some((o) => o.value === v.texture) ? v.texture : 'uv-gelatin') as LumenFloraTexture;
  const speciesOpt = LUMEN_FLORA_SPECIES_OPTIONS.find((o) => o.value === v.species) ?? LUMEN_FLORA_SPECIES_OPTIONS[0];
  const bundle = getLumenFloraBundle(texture);

  const mapped: Record<string, unknown> = {
    ...v,
    speciesIdx: speciesOpt.idx,
  };
  const out = apparitionParams(bundle, mapped, live) as { forge: Record<string, any> };

  // Camera framing presets blended with full manual overrides
  const mode = String(v.cameraMode ?? 'hero-low') as LumenFloraCameraMode;
  const modeDefaults: Record<LumenFloraCameraMode, { elevBias: number; targetY: number; orbitSpeed: number }> = {
    'hero-low': { elevBias: 0, targetY: 1.38, orbitSpeed: 0.04 },
    portrait: { elevBias: -2, targetY: 1.44, orbitSpeed: 0.02 },
    follow: { elevBias: 6, targetY: 1.42, orbitSpeed: 0.06 },
    'top-down': { elevBias: 24, targetY: 1.42, orbitSpeed: 0.05 },
    'orbit-slow': { elevBias: 4, targetY: 1.42, orbitSpeed: 0.22 },
  };
  const md = modeDefaults[mode] ?? modeDefaults['hero-low'];

  const dist = num(v.distance, 4.45, 1.4, 7.5);
  const orbit = num(v.orbit, 0.18, -3.14, 3.14);
  const elevDeg = num(v.elevation, 10, -55, 75) + md.elevBias;
  const elevRad = (Math.max(-68, Math.min(80, elevDeg)) * Math.PI) / 180;
  const panX = num(v.cameraX, 0, -2.5, 2.5);
  const panY = num(v.cameraY, 0.26, -2.0, 2.0);
  const roll = num(v.cameraRoll, 0, -180, 180);
  const focusOffset = num(v.focusOffset, 0, -2.5, 2.5);
  const autoOrbit = num(v.autoOrbit, 0.12, -1.5, 1.5);
  const sway = num(v.sway, 0.15, 0, 1.0);
  const lens = num(v.lens, 48, 24, 135);
  const aperture = num(v.aperture, 2.4, 1.0, 16);

  const target: [number, number, number] = [panX, md.targetY + panY, 0];
  const horiz = dist * Math.cos(elevRad);

  if (out.forge?.camera) {
    out.forge.camera.position = [
      target[0] + horiz * Math.sin(orbit),
      target[1] + dist * Math.sin(elevRad),
      target[2] + horiz * Math.cos(orbit),
    ];
    out.forge.camera.target = target;
    out.forge.camera.roll = roll;
    out.forge.camera.focalLength = lens;
    out.forge.camera.fStop = aperture;
    out.forge.camera.focusDistance = Math.max(0.4, dist + focusOffset);
    const orbitRate = v.autoOrbit !== undefined ? autoOrbit * 0.35 : md.orbitSpeed;
    if (Math.abs(orbitRate) > 0.001 || sway > 0.001) {
      out.forge.camera.motion = {
        ...(Math.abs(orbitRate) > 0.001 ? { orbit: orbitRate } : {}),
        ...(sway > 0.001 ? { drift: sway * 0.18 } : {}),
      };
    } else {
      delete out.forge.camera.motion;
    }
  }

  // Merge user-chosen Visual v3 optics (GI, Halation, Starburst, Denoise, 3D Art FX, Cinema)
  const extraOptics = apparitionOptics(v);
  if (out.forge?.optics) {
    out.forge.optics = {
      ...out.forge.optics,
      bloom: num(v.bloom, 0.085, 0, 0.45),
      exposure: num(v.exposure, 0.78, 0.2, 2.4),
      vignette: 0.22,
      ...(extraOptics.hrc ? { hrc: extraOptics.hrc } : {}),
      ...(extraOptics.nrc ? { nrc: extraOptics.nrc } : {}),
      ...(v.halation !== undefined ? { halation: num(v.halation, 0, 0, 2) } : extraOptics.halation ? { halation: extraOptics.halation } : {}),
      ...(v.starburst !== undefined ? { starburst: num(v.starburst, 0, 0, 2) } : extraOptics.starburst ? { starburst: extraOptics.starburst } : {}),
      ...(v.denoise !== undefined ? { denoise: num(v.denoise, 0, 0, 1) } : extraOptics.denoise ? { denoise: extraOptics.denoise } : {}),
      ...(extraOptics.medium ? { medium: extraOptics.medium } : {}),
      ...(extraOptics.cinematic ? { cinematic: true, grain: extraOptics.grain, tone: extraOptics.tone } : {}),
    };
  }
  return out;
}
