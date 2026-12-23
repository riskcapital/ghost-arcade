/**
 * Eternal Bloom (`forge-eternal-bloom`): Infinite procedural time-lapse flower
 * fractal built on the Apparition Visual v3 GPU engine.
 *
 * A flower grows and blooms in 3D time-lapse; out of its glowing heart a
 * spiraling vine erupts with curling tendrils and unfurling leaves to birth
 * the next unique flower, while the camera follows seamlessly along the vine
 * through endless unique generations.
 */
import type { GpuShaderDef, GpuShaderLook, ParamControl } from '$lib/renderer/gpuShaderTypes';
import type { LiveEmitterSet } from '$lib/control/liveEmitters';
import { APPARITION_CATEGORY } from './apparition';
import { compileGraph } from '$lib/apparition/compiler';
import { apparitionParams } from '$lib/apparition/scene';
import type { ApparitionGraph, GraphNode, ParamValue } from '$lib/apparition/studio/graph';
import { connect } from '$lib/apparition/studio/creative';
import { layoutGraph } from '$lib/apparition/studio/templates';
import { NODE_BY_TYPE, defaultValues } from '$lib/apparition/studio/nodes';
import type { ApparitionBundle } from '$lib/apparition/schema';
import {
  ETERNAL_BLOOM_NODE,
  ETERNAL_BLOOM_PARTS,
  ETERNAL_BLOOM_SPECIES_OPTIONS,
  ETERNAL_BLOOM_TEXTURE_OPTIONS,
  type EternalBloomSpecies,
  type EternalBloomTexture,
} from '$lib/apparition/studio/eternalBloomNode';

export {
  ETERNAL_BLOOM_NODE,
  ETERNAL_BLOOM_PARTS,
  ETERNAL_BLOOM_SPECIES_OPTIONS,
  ETERNAL_BLOOM_TEXTURE_OPTIONS,
  type EternalBloomSpecies,
  type EternalBloomTexture,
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

const controls: ParamControl[] = [
  {
    kind: 'select',
    group: 'Botany',
    key: 'species',
    label: 'Flower Species',
    default: 'evolving',
    options: ETERNAL_BLOOM_SPECIES_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  },
  {
    kind: 'select',
    group: 'Material',
    key: 'texture',
    label: 'Flower Texture',
    default: 'velvet',
    options: ETERNAL_BLOOM_TEXTURE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  },
  slider('Botany', 'speed', 'Time-Lapse Speed', 0.05, 3.0, 0.85, 0.05),
  slider('Botany', 'mutation', 'Unique Mutation', 0, 1, 0.78, 0.02),
  slider('Botany', 'fullness', 'Bloom Fullness', 0.4, 1.6, 1.0, 0.02),
  slider('Botany', 'vineCurve', 'Vine Spiral Curve', 0, 1.8, 0.9, 0.02),
  slider('Botany', 'seed', 'Botanical Seed', 0, 50, 7, 1),
  slider('Botany', 'drive', 'Audio Bloom Pulse', 0, 2, 0.85, 0.05),
  { kind: 'color', group: 'Color', key: 'petalA', label: 'Inner Heart Pigment', default: [92, 18, 86] },
  { kind: 'color', group: 'Color', key: 'petalB', label: 'Outer Petal Pigment', default: [255, 62, 128] },
  { kind: 'color', group: 'Color', key: 'accent', label: 'Stamen & Tip Glow', default: [255, 206, 86] },
  { kind: 'color', group: 'Color', key: 'vineColor', label: 'Vine & Calyx Pigment', default: [32, 128, 84] },
  slider('Hair & Fur', 'hairLength', 'Hair Strand Length', 0.05, 0.75, 0.28, 0.01),
  slider('Hair & Fur', 'hairDensity', 'Hair Density', 32, 220, 148, 4),
  slider('Hair & Fur', 'hairCurl', 'Hair Curl', 0, 1, 0.42, 0.02),
  slider('Camera', 'orbit', 'Camera Orbit', -3.14, 3.14, 0.16, 0.01),
  slider('Camera', 'cameraPitch', 'Camera Elevation (°)', -65, 65, 0, 0.5),
  slider('Camera', 'distance', 'Follow Distance', 1.8, 7.5, 4.1, 0.05),
  slider('Camera', 'height', 'Camera Height', -1.8, 2.4, 0.28, 0.02),
  slider('Camera', 'cameraX', 'Camera Pan X', -2.5, 2.5, 0, 0.02),
  slider('Camera', 'cameraY', 'Camera Pan Y', -1.8, 1.8, 0, 0.02),
  slider('Camera', 'cameraRoll', 'Camera Roll (°)', -180, 180, 0, 0.5),
  slider('Camera', 'autoOrbit', 'Auto-Orbit Speed', -1.5, 1.5, 0, 0.02),
  slider('Camera', 'sway', 'Camera Drift', 0, 1.0, 0, 0.02),
  slider('Camera', 'lens', 'Lens (mm)', 22, 135, 38, 1),
  slider('Camera', 'focusOffset', 'Focus Shift (m)', -2.5, 2.5, 0, 0.05),
  slider('Camera', 'aperture', 'Aperture (f-stop)', 1.0, 16, 3.4, 0.1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.4, 0.065, 0.005),
  slider('Camera', 'exposure', 'Exposure', 0.2, 2.4, 1.02, 0.02),
];

function deriveDefaults(schema: ParamControl[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of schema) {
    out[c.key] = Array.isArray(c.default) ? [...c.default] : c.default;
  }
  return out;
}

export const eternalBloomLooks: GpuShaderLook[] = [
  {
    id: 'velvet-lotus-endless',
    label: 'Velvet Lotus Endless',
    params: {
      species: 'evolving',
      texture: 'velvet',
      speed: 0.85,
      mutation: 0.82,
      fullness: 1.05,
      vineCurve: 0.95,
      petalA: [78, 14, 88],
      petalB: [255, 58, 124],
      accent: [255, 208, 92],
      vineColor: [28, 122, 82],
      exposure: 1.04,
      bloom: 0.065,
    },
  },
  {
    id: 'hairy-flora-strands',
    label: 'Hairy Flora (GPU Strands)',
    params: {
      species: 'peony',
      texture: 'hair',
      speed: 0.72,
      mutation: 0.75,
      fullness: 1.0,
      vineCurve: 0.75,
      petalA: [34, 42, 255],
      petalB: [255, 22, 96],
      accent: [255, 168, 64],
      vineColor: [36, 98, 128],
      hairLength: 0.34,
      hairDensity: 168,
      hairCurl: 0.45,
      exposure: 1.0,
      bloom: 0.045,
    },
  },
  {
    id: 'molten-gold-dahlia',
    label: 'Molten Gold Fractal',
    params: {
      species: 'dahlia',
      texture: 'metal',
      speed: 0.9,
      mutation: 0.7,
      fullness: 1.12,
      vineCurve: 1.05,
      petalA: [185, 118, 28],
      petalB: [255, 214, 118],
      accent: [255, 246, 205],
      vineColor: [112, 92, 54],
      exposure: 1.05,
      bloom: 0.085,
    },
  },
  {
    id: 'iridescent-goo-orchid',
    label: 'Iridescent Goo Orchid',
    params: {
      species: 'orchid',
      texture: 'goo',
      speed: 0.82,
      mutation: 0.85,
      fullness: 1.15,
      vineCurve: 1.1,
      petalA: [22, 210, 235],
      petalB: [195, 56, 255],
      accent: [255, 228, 108],
      vineColor: [24, 162, 148],
      exposure: 1.06,
      bloom: 0.09,
    },
  },
  {
    id: 'silk-peony-garden',
    label: 'Silk Peony Garden',
    params: {
      species: 'peony',
      texture: 'silk',
      speed: 0.78,
      mutation: 0.65,
      fullness: 1.08,
      vineCurve: 0.8,
      petalA: [224, 92, 134],
      petalB: [255, 228, 234],
      accent: [255, 198, 98],
      vineColor: [58, 136, 92],
      exposure: 1.02,
      bloom: 0.055,
    },
  },
  {
    id: 'porcelain-kintsugi',
    label: 'Porcelain & Kintsugi',
    params: {
      species: 'lotus',
      texture: 'porcelain',
      speed: 0.75,
      mutation: 0.6,
      fullness: 1.02,
      vineCurve: 0.85,
      petalA: [210, 206, 198],
      petalB: [248, 245, 238],
      accent: [255, 184, 52],
      vineColor: [44, 62, 58],
      exposure: 1.04,
      bloom: 0.05,
    },
  },
  {
    id: 'botanical-ink-print',
    label: 'Botanical Ink Print',
    params: {
      species: 'evolving',
      texture: 'ink',
      speed: 0.88,
      mutation: 0.9,
      fullness: 1.08,
      vineCurve: 1.15,
      petalA: [24, 34, 46],
      petalB: [236, 240, 238],
      accent: [255, 52, 22],
      vineColor: [18, 42, 36],
      exposure: 1.08,
      bloom: 0.035,
    },
  },
];

export const eternalBloomDef: GpuShaderDef = {
  id: 'forge-eternal-bloom',
  label: 'Eternal Bloom',
  category: APPARITION_CATEGORY,
  nativeOnly: true,
  exactLoop: true,
  needsSource: false,
  description:
    'Procedural time-lapse flower fractal: each flower grows and blooms, birthing a spiraling vine from its heart that grows the next unique flower while the camera glides along. Switch species, Velvet/Silk/Hair/Metal/Goo/Porcelain/Ink textures, and mutation live.',
  paramSchema: controls,
  defaultParams: deriveDefaults(controls),
  looks: eternalBloomLooks,
};

// ── Material & Bundle Cache per Texture Mode ─────────────────────────────
const bundleCache = new Map<EternalBloomTexture, ApparitionBundle>();

function materialForTexture(texture: EternalBloomTexture, partName: string): Record<string, unknown> {
  if (partName === 'Stamen Crown') {
    return { albedo: [255, 255, 255], metallic: 0.25, roughness: 0.25, clearcoat: 0.4, glow: 1.35 };
  }
  if (partName === 'Vine & Leaves' || partName === 'Sepals & Calyx') {
    if (texture === 'metal') return { albedo: [255, 255, 255], metallic: 0.92, roughness: 0.22, clearcoat: 0.5, glow: 0.1 };
    if (texture === 'goo') return { albedo: [255, 255, 255], metallic: 0.18, roughness: 0.08, clearcoat: 1.0, iridescence: 0.85, sss: 0.45, glow: 0.18 };
    if (texture === 'hair') return { albedo: [255, 255, 255], metallic: 0.0, roughness: 0.88, clearcoat: 0.0, glow: 0.05 };
    return { albedo: [255, 255, 255], metallic: 0.04, roughness: 0.56, clearcoat: 0.18, sss: 0.32, finish: 'velvet', finishAmount: 0.55, glow: 0.08 };
  }
  switch (texture) {
    case 'velvet':
      return { albedo: [255, 255, 255], metallic: 0.0, roughness: 0.86, clearcoat: 0.0, sss: 0.38, finish: 'velvet', finishAmount: 0.92, glow: 0.12 };
    case 'silk':
      return { albedo: [255, 255, 255], metallic: 0.06, roughness: 0.34, clearcoat: 0.28, sss: 0.52, finish: 'satin', finishAmount: 0.88, glow: 0.16 };
    case 'hair':
      return { albedo: [255, 255, 255], metallic: 0.0, roughness: 0.92, clearcoat: 0.0, sss: 0.2, glow: 0.08 };
    case 'metal':
      return { albedo: [255, 255, 255], metallic: 0.96, roughness: 0.14, clearcoat: 0.65, glitter: 0.38, glitterScale: 160, glow: 0.18 };
    case 'goo':
      return { albedo: [255, 255, 255], metallic: 0.22, roughness: 0.05, clearcoat: 1.0, iridescence: 1.0, diffraction: 0.16, gratingSpacingNm: 1180, sss: 0.55, glow: 0.28 };
    case 'porcelain':
      return {
        albedo: [255, 255, 255],
        metallic: 0.08,
        roughness: 0.26,
        clearcoat: 0.85,
        growthMode: 'kintsugi',
        growthAmount: 0.042,
        growthScale: 2.1,
        growthTint: [255, 186, 62],
        pomScale: 0.025,
        glow: 0.12,
      };
    case 'ink':
      return { albedo: [255, 255, 255], metallic: 0.0, roughness: 0.82, clearcoat: 0.0, glow: 0.15 };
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

export function buildEternalBloomGraph(texture: EternalBloomTexture = 'velvet'): ApparitionGraph {
  const g: ApparitionGraph = {
    version: 1,
    id: `eternal-bloom-${texture}`,
    label: 'Eternal Bloom',
    description: eternalBloomDef.description,
    nodes: [],
    wires: [],
  };
  const out = addNode(g, 'output');

  const kSpecies = addNode(g, 'expose', { name: 'Species Idx', group: 'Botany', min: 0, max: 5, default: 5 });
  const kSpeed = addNode(g, 'expose', { name: 'Speed', group: 'Botany', min: 0.05, max: 3, default: 0.85 });
  const kMutation = addNode(g, 'expose', { name: 'Mutation', group: 'Botany', min: 0, max: 1, default: 0.78 });
  const kFullness = addNode(g, 'expose', { name: 'Fullness', group: 'Botany', min: 0.4, max: 1.6, default: 1.0 });
  const kVine = addNode(g, 'expose', { name: 'Vine Curve', group: 'Botany', min: 0, max: 1.8, default: 0.9 });
  const kSeed = addNode(g, 'expose', { name: 'Seed', group: 'Botany', min: 0, max: 50, default: 7 });
  const kDrive = addNode(g, 'expose', { name: 'Drive', group: 'Botany', min: 0, max: 2, default: 0.85 });
  const kPetalA = addNode(g, 'colorControl', { name: 'Petal A', group: 'Color', default: [92, 18, 86] });
  const kPetalB = addNode(g, 'colorControl', { name: 'Petal B', group: 'Color', default: [255, 62, 128] });
  const kAccent = addNode(g, 'colorControl', { name: 'Accent', group: 'Color', default: [255, 206, 86] });
  const kVineCol = addNode(g, 'colorControl', { name: 'Vine Color', group: 'Color', default: [32, 128, 84] });

  const sharedLinks: Array<[string, string]> = [
    [kSpecies.id, 'speciesIdx'],
    [kSpeed.id, 'speed'],
    [kMutation.id, 'mutation'],
    [kFullness.id, 'fullness'],
    [kVine.id, 'vineCurve'],
    [kSeed.id, 'seed'],
    [kDrive.id, 'drive'],
    [kPetalA.id, 'petalA'],
    [kPetalB.id, 'petalB'],
    [kAccent.id, 'accent'],
    [kVineCol.id, 'vineColor'],
  ];

  for (const part of ETERNAL_BLOOM_PARTS) {
    const geom = addNode(g, 'eternalBloom', { part: part.name });
    for (const [src, port] of sharedLinks) {
      connect(g, { from: { node: src, port: 'out' }, to: { node: geom.id, port } });
    }
    const mat = addNode(g, 'materialLayer', materialForTexture(texture, part.name) as Record<string, any>);
    const dress = addNode(g, 'dressForm');
    connect(g, { from: { node: geom.id, port: 'out' }, to: { node: dress.id, port: 'in' } });
    connect(g, { from: { node: mat.id, port: 'out' }, to: { node: dress.id, port: 'material' } });
    connect(g, { from: { node: dress.id, port: 'out' }, to: { node: out.id, port: 'forms' } });
  }

  const lKey = addNode(g, 'spotlight', { x: -2.4, y: 3.8, z: 2.6, targetX: 0, targetY: 1.08, targetZ: 0, color: [255, 228, 198], intensity: texture === 'hair' ? 140 : 780, angle: 0.95 });
  const lRim = addNode(g, 'spotlight', { x: 2.5, y: 2.2, z: -1.6, targetX: 0, targetY: 1.08, targetZ: 0, color: [92, 214, 255], intensity: texture === 'hair' ? 120 : 620, angle: 1.1 });
  const lFill = addNode(g, 'areaLight', { kind: 'rect', x: 0.4, y: 2.9, z: 2.4, targetX: 0, targetY: 1.08, targetZ: 0, width: 2.8, height: 1.4, kelvin: 4800, intensity: texture === 'hair' ? 3.5 : 18, visible: 0 });
  connect(g, { from: { node: lKey.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
  connect(g, { from: { node: lRim.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
  connect(g, { from: { node: lFill.id, port: 'out' }, to: { node: out.id, port: 'lights' } });

  const env = addNode(g, 'environment', { kind: 'studio-softbox', strips: 4, sunIntensity: 16 });
  connect(g, { from: { node: env.id, port: 'out' }, to: { node: out.id, port: 'environment' } });

  const lensFx = addNode(g, 'opticalLens', {
    halation: texture === 'metal' || texture === 'goo' ? 0.34 : 0.16,
    starburst: texture === 'metal' ? 0.38 : 0.12,
    catsEye: 0.24,
    denoise: 0.38,
    sssss: texture === 'velvet' || texture === 'silk' || texture === 'goo' ? 0.35 : 0,
    hrcGi: texture === 'velvet' || texture === 'porcelain' ? 0.32 : 0,
    caustics: 'off',
  });
  connect(g, { from: { node: lensFx.id, port: 'out' }, to: { node: out.id, port: 'opticalLens' } });

  if (texture === 'hair') {
    const kHLen = addNode(g, 'expose', { name: 'Hair Length', group: 'Hair', min: 0.05, max: 0.75, default: 0.28 });
    const kHDen = addNode(g, 'expose', { name: 'Hair Density', group: 'Hair', min: 32, max: 220, default: 148 });
    const kHCurl = addNode(g, 'expose', { name: 'Hair Curl', group: 'Hair', min: 0, max: 1, default: 0.42 });
    const fur = addNode(g, 'hairFur', {
      enabled: true,
      mode: 'strands',
      plume: true,
      length: 0.28,
      density: 148,
      thickness: 0.44,
      taper: 1.35,
      clump: 0.56,
      stiffness: 0.38,
      gravity: 0.22,
      curl: 0.42,
      windStrength: 0.52,
      windFreq: 1.75,
      rootColor: [24, 10, 42],
      tipColor: [255, 206, 182],
      roughness: 0.38,
    });
    connect(g, { from: { node: kHLen.id, port: 'out' }, to: { node: fur.id, port: 'length' } });
    connect(g, { from: { node: kHDen.id, port: 'out' }, to: { node: fur.id, port: 'density' } });
    connect(g, { from: { node: kHCurl.id, port: 'out' }, to: { node: fur.id, port: 'curl' } });
    connect(g, { from: { node: fur.id, port: 'out' }, to: { node: out.id, port: 'fur' } });
  }

  if (texture === 'ink') {
    const art = addNode(g, 'artMedium', {
      mode: 'signal-ink',
      amount: 0.94,
      strokeSize: 1.05,
      impasto: 0.85,
      edgeInk: 1.05,
      paperGrain: 0.38,
      boilFps: 12,
      pigmentMix: 1.0,
    });
    connect(g, { from: { node: art.id, port: 'out' }, to: { node: out.id, port: 'artMedium' } });
  }

  const cam = addNode(g, 'camera', {
    orbit: 0.16,
    distance: 4.1,
    height: 0.28,
    targetX: 0,
    targetY: 1.08,
    targetZ: 0,
    lens: 38,
    fStop: 3.4,
    bloom: 0.065,
    exposure: 1.02,
  });
  connect(g, { from: { node: cam.id, port: 'out' }, to: { node: out.id, port: 'camera' } });

  return layoutGraph(g);
}

function getEternalBloomBundle(texture: EternalBloomTexture): ApparitionBundle {
  const hit = bundleCache.get(texture);
  if (hit) return hit;
  const compiled = compileGraph(buildEternalBloomGraph(texture));
  if (!compiled.bundle) {
    throw new Error(`Eternal Bloom (${texture}) compile error: ${compiled.issues.map((i) => i.message).join('; ')}`);
  }
  bundleCache.set(texture, compiled.bundle);
  return compiled.bundle;
}

export function eternalBloomParams(
  values?: Record<string, unknown> | null,
  live?: LiveEmitterSet | null,
): { forge: Record<string, any> } {
  const v = values ?? {};
  const texture = (ETERNAL_BLOOM_TEXTURE_OPTIONS.some((o) => o.value === v.texture) ? v.texture : 'velvet') as EternalBloomTexture;
  const speciesOpt = ETERNAL_BLOOM_SPECIES_OPTIONS.find((o) => o.value === v.species) ?? ETERNAL_BLOOM_SPECIES_OPTIONS[0];
  const bundle = getEternalBloomBundle(texture);

  const mapped: Record<string, unknown> = {
    ...v,
    speciesIdx: speciesOpt.idx,
  };
  const out = apparitionParams(bundle, mapped, live) as { forge: Record<string, any> };
  const dist = typeof v.distance === 'number' && Number.isFinite(v.distance) ? v.distance : 4.1;
  const height = typeof v.height === 'number' && Number.isFinite(v.height) ? v.height : 0.28;
  const orbit = typeof v.orbit === 'number' && Number.isFinite(v.orbit) ? v.orbit : 0.16;
  const pitchDeg = typeof v.cameraPitch === 'number' && Number.isFinite(v.cameraPitch) ? v.cameraPitch : 0;
  const pitchRad = (Math.max(-65, Math.min(65, pitchDeg)) * Math.PI) / 180;
  const panX = typeof v.cameraX === 'number' && Number.isFinite(v.cameraX) ? v.cameraX : 0;
  const panY = typeof v.cameraY === 'number' && Number.isFinite(v.cameraY) ? v.cameraY : 0;
  const roll = typeof v.cameraRoll === 'number' && Number.isFinite(v.cameraRoll) ? v.cameraRoll : 0;
  const focusOffset = typeof v.focusOffset === 'number' && Number.isFinite(v.focusOffset) ? v.focusOffset : 0;
  const autoOrbit = typeof v.autoOrbit === 'number' && Number.isFinite(v.autoOrbit) ? v.autoOrbit : 0;
  const sway = typeof v.sway === 'number' && Number.isFinite(v.sway) ? v.sway : 0;
  const target: [number, number, number] = [panX, 1.08 + panY, 0];
  const horiz = dist * Math.cos(pitchRad);
  if (out.forge?.camera) {
    out.forge.camera.position = [
      target[0] + horiz * Math.sin(orbit),
      target[1] + height + dist * Math.sin(pitchRad),
      target[2] + horiz * Math.cos(orbit),
    ];
    out.forge.camera.target = target;
    out.forge.camera.roll = roll;
    out.forge.camera.focusDistance = Math.max(0.4, dist + focusOffset);
    if (Math.abs(autoOrbit) > 0.001 || sway > 0.001) {
      out.forge.camera.motion = {
        ...(Math.abs(autoOrbit) > 0.001 ? { orbit: autoOrbit * 0.35 } : {}),
        ...(sway > 0.001 ? { drift: sway * 0.28 } : {}),
      };
    }
  }
  return out;
}
