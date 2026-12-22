/**
 * 3D Specter Creator: a 3D-first visual scene authoring model that compiles
 * 1-to-1 into a genuine ApparitionGraph (and therefore into real `.apparition`
 * bundles, live Metal GPU renders, Stage objects, and Apparition Studio graphs).
 *
 * Every item — independent Optical Lenses (Chrono Orrery crown-glass family),
 * 3D kinetic forms, GPU particle swarms, and 3D models/splats/text — has its
 * own 3D placement, look, motion, and Lock flag for Random Mode.
 */
import type { StageLight, StageEnvironmentConfig, Vec3 } from '../forge/stageLighting';
import { buildLightingPresetParams, createDefaultStageLight, stageEnvironmentOf, stageLightsOf } from '../forge/stageLighting';
import type { LightingRigId } from '../forge/lightingRigs';
import type { OpticalLensStyle } from '../forge/opticalLens';
import type { ApparitionGraph, GraphNode, ParamValue } from './studio/graph';
import { NODE_BY_TYPE, defaultValues } from './studio/nodes';
import { connect } from './studio/creative';
import { layoutGraph } from './studio/templates';
import { prng } from './studio/random';

export type CreatorFormType =
  | 'gimbalRings'
  | 'petals'
  | 'helix'
  | 'ribbonArray'
  | 'mirrorOrbs'
  | 'peelFoils'
  | 'whorl'
  | 'archStrings'
  | 'torusKnot'
  | 'faultSlabs'
  | 'splitLattice'
  | 'blockRing';

export type CreatorMotionType =
  | 'none'
  | 'curl'
  | 'twist'
  | 'standingWave'
  | 'radialWave'
  | 'vortex'
  | 'kickBurst';

export type CreatorMaterialPreset =
  | 'chrome'
  | 'gold'
  | 'porcelain'
  | 'obsidian'
  | 'oilslick'
  | 'pearl'
  | 'copper'
  | 'velvet'
  | 'diffraction'
  | 'glitter'
  | 'neon';

export type CreatorAudioDrive = 'none' | 'bass' | 'mid' | 'high' | 'level';

export type CreatorArtMedium =
  | 'none'
  | 'oil'
  | 'ink'
  | 'watercolor'
  | 'cel'
  | 'risograph'
  | 'woodblock'
  | 'stained-glass'
  | 'claymation'
  | 'cyanotype';

export type CreatorRandomStyle = 'wild' | 'lenses' | 'sculpture' | 'prism-lab' | 'swarm' | 'editorial';
export type CreatorRandomIntensity = 'subtle' | 'balanced' | 'wild';

export interface CreatorItemBase {
  id: string;
  label: string;
  enabled: boolean;
  locked: boolean;
  position: Vec3;
  turn: number;
  pitch: number;
  roll: number;
  scale: number;
}

export interface CreatorLensItem extends CreatorItemBase {
  kind: 'lens';
  style: OpticalLensStyle;
  radius: number;
  thickness: number;
  warp: number;
  warpFreq: number;
  warpSpeed: number;
  erode: number;
  spin: number;
  twist: number;
  ior: number;
  dispersion: number;
  frost: number;
  tint: [number, number, number];
  tintAmount: number;
}

export interface CreatorFormItem extends CreatorItemBase {
  kind: 'form';
  formType: CreatorFormType;
  count: number;
  motion: CreatorMotionType;
  motionAmount: number;
  material: CreatorMaterialPreset;
  color: [number, number, number];
  glow: number;
  audioDrive: CreatorAudioDrive;
}

export interface CreatorParticlesItem extends CreatorItemBase {
  kind: 'particles';
  count: number;
  spread: number;
  size: number;
  flow: number;
  color: [number, number, number];
}

export interface CreatorMediaItem extends CreatorItemBase {
  kind: 'media';
  mediaKind: 'model' | 'splat' | 'svg' | 'text';
  source: string;
  text: string;
  spin: number;
  scatter: boolean;
  scatterLayout: 'sphere' | 'ring' | 'spiral' | 'wave';
}

export type CreatorItem =
  | CreatorLensItem
  | CreatorFormItem
  | CreatorParticlesItem
  | CreatorMediaItem;

export interface CreatorCamera {
  orbit: number;
  distance: number;
  height: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  lens: number;
  fStop: number;
  focus: number;
  autoFocus: boolean;
  orbitSpeed: number;
  roll: number;
}

export interface CreatorOptics {
  bloom: number;
  exposure: number;
  halation: number;
  starburst: number;
  catsEye: number;
  streak: number;
  dispersion: number;
  vignette: number;
  caustics: 'auto' | 'full' | 'floor' | 'off';
  haze: number;
}

export interface CreatorScene {
  id: string;
  name: string;
  items: CreatorItem[];
  lights: StageLight[];
  lightingPackage: string;
  environment: StageEnvironmentConfig;
  camera: CreatorCamera;
  optics: CreatorOptics;
  artMedium: CreatorArtMedium;
  artMediumStrength: number;
  furEnabled: boolean;
  furLength: number;
  furSway: number;
}

export const CREATOR_FORM_OPTIONS: ReadonlyArray<{ value: CreatorFormType; label: string; category: string }> = [
  { value: 'gimbalRings', label: 'Gimbal Rings', category: 'Orbital' },
  { value: 'petals', label: 'Petal Fan', category: 'Organic' },
  { value: 'helix', label: 'Helix Coil', category: 'Orbital' },
  { value: 'ribbonArray', label: 'Ribbon Array', category: 'Kinetic' },
  { value: 'mirrorOrbs', label: 'Mirror Orbs', category: 'Orbital' },
  { value: 'peelFoils', label: 'Peel Foils', category: 'Kinetic' },
  { value: 'whorl', label: 'Whorl Blades', category: 'Organic' },
  { value: 'archStrings', label: 'Cathedral Strings', category: 'Architectural' },
  { value: 'torusKnot', label: 'Torus Knot', category: 'Orbital' },
  { value: 'faultSlabs', label: 'Fracture Slabs', category: 'Architectural' },
  { value: 'splitLattice', label: 'Split Lattice', category: 'Architectural' },
  { value: 'blockRing', label: 'Shard Ring', category: 'Architectural' },
];

export const CREATOR_MATERIAL_OPTIONS: ReadonlyArray<{ value: CreatorMaterialPreset; label: string }> = [
  { value: 'chrome', label: 'Mirror Chrome' },
  { value: 'gold', label: 'Brushed Gold' },
  { value: 'porcelain', label: 'Porcelain' },
  { value: 'obsidian', label: 'Obsidian' },
  { value: 'oilslick', label: 'Iridescent Oil' },
  { value: 'pearl', label: 'Opal Pearl' },
  { value: 'copper', label: 'Hammered Copper' },
  { value: 'velvet', label: 'Velvet Fabric' },
  { value: 'diffraction', label: 'Rainbow Grating' },
  { value: 'glitter', label: 'Micro-Flake Glitter' },
  { value: 'neon', label: 'Emissive Neon' },
];

export const CREATOR_MOTION_OPTIONS: ReadonlyArray<{ value: CreatorMotionType; label: string }> = [
  { value: 'none', label: 'Still / Own Motion' },
  { value: 'curl', label: 'Curl Flow' },
  { value: 'twist', label: 'Twist' },
  { value: 'standingWave', label: 'Standing Wave' },
  { value: 'radialWave', label: 'Radial Wave' },
  { value: 'vortex', label: 'Vortex Swirl' },
  { value: 'kickBurst', label: 'Kick Burst' },
];

export const CREATOR_RANDOM_STYLES: ReadonlyArray<{ id: CreatorRandomStyle; label: string; blurb: string }> = [
  { id: 'wild', label: 'Everything (Wild)', blurb: 'Sculptures + independent Optical Lenses + swarms + cinema rig' },
  { id: 'lenses', label: 'Optical Lenses & Glass', blurb: '2–4 independent warping crown, meniscus, prism & halo lenses' },
  { id: 'sculpture', label: 'Kinetic Sculpture', blurb: 'Hero kinetic forms with floating optical accent lenses' },
  { id: 'prism-lab', label: 'Refractive Prism Lab', blurb: 'Twisted prisms, compound eyes, rainbow diffraction & streaks' },
  { id: 'swarm', label: 'Particle & Lens Swarm', blurb: 'GPU dust clouds refracted through floating gravity lenses' },
  { id: 'editorial', label: 'Minimal Editorial', blurb: 'Gallery-grade sculpture + single crown lens + softbox rig' },
];

export const CREATOR_ART_MEDIUMS: ReadonlyArray<{ value: CreatorArtMedium; label: string }> = [
  { value: 'none', label: 'Photoreal (Off)' },
  { value: 'oil', label: 'Oil Impasto' },
  { value: 'ink', label: 'Hand-Drawn Ink' },
  { value: 'watercolor', label: 'Watercolor Wash' },
  { value: 'cel', label: 'Cel & Halftone' },
  { value: 'risograph', label: 'Risograph Print' },
  { value: 'woodblock', label: 'Woodblock Ukiyo-e' },
  { value: 'stained-glass', label: 'Stained Glass' },
  { value: 'claymation', label: 'Claymation' },
  { value: 'cyanotype', label: 'Cyanotype' },
];

let uid = 1;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(uid++).toString(36)}`;

export function createLensItem(
  style: OpticalLensStyle = 'biconvex',
  overrides: Partial<CreatorLensItem> = {},
): CreatorLensItem {
  const names: Record<OpticalLensStyle, string> = {
    biconvex: 'Crown Lens',
    concave: 'Gravity Meniscus',
    toric: 'Halo Torus Lens',
    prism: 'Prism Bar Lens',
    droplet: 'Droplet Cluster',
    pill: 'Anamorphic Rod',
    eye: 'Compound Eye Lens',
  };
  return {
    id: nextId('lens'),
    kind: 'lens',
    label: names[style],
    enabled: true,
    locked: false,
    position: [0, 0, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    style,
    radius: style === 'biconvex' ? 0.62 : 0.68,
    thickness: 1.0,
    warp: style === 'concave' || style === 'droplet' ? 0.32 : 0.1,
    warpFreq: 2.2,
    warpSpeed: 0.55,
    erode: 0,
    spin: style === 'biconvex' ? 0 : 0.35,
    twist: 1.4,
    ior: 1.56,
    dispersion: 0.042,
    frost: 0.018,
    tint: [236, 245, 255],
    tintAmount: 0.14,
    ...overrides,
  };
}

export function createFormItem(
  formType: CreatorFormType = 'gimbalRings',
  overrides: Partial<CreatorFormItem> = {},
): CreatorFormItem {
  const meta = CREATOR_FORM_OPTIONS.find((f) => f.value === formType);
  const defaultCount =
    formType === 'gimbalRings' ? 7
      : formType === 'faultSlabs' ? 12
      : formType === 'splitLattice' ? 14
      : formType === 'blockRing' ? 32
      : 64;
  return {
    id: nextId('form'),
    kind: 'form',
    label: meta?.label ?? formType,
    enabled: true,
    locked: false,
    position: [0, 0, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    formType,
    count: defaultCount,
    motion: 'curl',
    motionAmount: 0.12,
    material: 'chrome',
    color: [232, 224, 210],
    glow: 0.4,
    audioDrive: 'bass',
    ...overrides,
  };
}

export function createParticlesItem(overrides: Partial<CreatorParticlesItem> = {}): CreatorParticlesItem {
  return {
    id: nextId('pts'),
    kind: 'particles',
    label: 'Particle Swarm',
    enabled: true,
    locked: false,
    position: [0, 0.3, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    count: 140000,
    spread: 3.4,
    size: 0.006,
    flow: 0.38,
    color: [195, 225, 255],
    ...overrides,
  };
}

export function createMediaItem(overrides: Partial<CreatorMediaItem> = {}): CreatorMediaItem {
  return {
    id: nextId('media'),
    kind: 'media',
    label: overrides.mediaKind === 'splat' ? '3D Splat' : overrides.mediaKind === 'model' ? '3D Model' : '3D Text',
    enabled: true,
    locked: false,
    position: [0, 0.9, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    mediaKind: 'text',
    source: '',
    text: 'GHOST',
    spin: 0.25,
    scatter: false,
    scatterLayout: 'sphere',
    ...overrides,
  };
}

function lightingPackage(rigId: LightingRigId): { id: LightingRigId; lights: StageLight[]; environment: StageEnvironmentConfig } {
  const params = buildLightingPresetParams(rigId);
  return {
    id: rigId,
    lights: stageLightsOf(params),
    environment: stageEnvironmentOf(params),
  };
}

/** Starter 3D Specter: Chrono-inspired Crown Lens + Gimbal Rings + studio rig. */
export function createStarterCreatorScene(): CreatorScene {
  const pkg = lightingPackage('fashion-softbox-studio');
  return {
    id: 'custom-specter',
    name: 'Crown Refract',
    items: [
      createLensItem('biconvex', {
        label: 'Center Crown Lens',
        radius: 0.56,
        warp: 0.08,
        ior: 1.56,
        dispersion: 0.044,
        position: [0, 0, 0.15],
      }),
      createFormItem('gimbalRings', {
        label: 'Orbital Rings',
        count: 7,
        material: 'gold',
        color: [238, 212, 165],
        motion: 'none',
        audioDrive: 'bass',
      }),
    ],
    lights: pkg.lights.length ? pkg.lights : [createDefaultStageLight('spot'), createDefaultStageLight('rect')],
    lightingPackage: pkg.id,
    environment: pkg.environment,
    camera: {
      orbit: 0.28,
      distance: 4.2,
      height: 0.55,
      targetX: 0,
      targetY: 0.94,
      targetZ: 0,
      lens: 42,
      fStop: 3.2,
      focus: 4.2,
      autoFocus: true,
      orbitSpeed: 0.12,
      roll: 0,
    },
    optics: {
      bloom: 0.065,
      exposure: 0.98,
      halation: 0.22,
      starburst: 0.18,
      catsEye: 0.25,
      streak: 0.015,
      dispersion: 0.004,
      vignette: 0.28,
      caustics: 'auto',
      haze: 0.012,
    },
    artMedium: 'none',
    artMediumStrength: 0.85,
    furEnabled: false,
    furLength: 0.08,
    furSway: 0.5,
  };
}

// ── Graph Compiler: CreatorScene -> real ApparitionGraph ─────────────────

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

function addMaterialNode(g: ApparitionGraph, preset: CreatorMaterialPreset, color: [number, number, number], glow: number): GraphNode {
  if (preset === 'velvet') {
    return addNode(g, 'clothMaterial', {
      fabric: 'velvet',
      weave: 'plain',
      albedo: color,
      sheen: 0.9,
      sheenSoftness: 0.35,
      fuzz: 0.7,
      glow,
    });
  }
  if (preset === 'diffraction') {
    return addNode(g, 'materialLayer', {
      albedo: color,
      metallic: 0.85,
      roughness: 0.12,
      clearcoat: 0.5,
      glow,
      diffraction: 1.45,
      gratingSpacingNm: 920,
    });
  }
  if (preset === 'glitter') {
    return addNode(g, 'materialLayer', {
      albedo: color,
      metallic: 0.72,
      roughness: 0.22,
      clearcoat: 0.6,
      glow,
      glitter: 1.5,
      glitterScale: 140,
      glitterSpread: 0.38,
    });
  }
  const map: Record<string, Record<string, ParamValue>> = {
    chrome: { albedo: [225, 232, 242], metallic: 1, roughness: 0.04, clearcoat: 0.6, finish: 'polished', glow },
    gold: { albedo: [242, 198, 118], metallic: 1, roughness: 0.18, clearcoat: 0.35, finish: 'brushed', glow },
    porcelain: { albedo: color, metallic: 0.02, roughness: 0.18, clearcoat: 0.9, finish: 'porcelain', glow },
    obsidian: { albedo: [22, 24, 34], metallic: 0.35, roughness: 0.08, clearcoat: 0.95, finish: 'polished', glow: Math.max(glow, 0.25) },
    oilslick: { albedo: color, metallic: 0.88, roughness: 0.14, clearcoat: 0.85, finish: 'iridescent', finishAmount: 0.95, glow },
    pearl: { albedo: color, metallic: 0.12, roughness: 0.16, clearcoat: 0.8, finish: 'opal', finishAmount: 0.85, glow },
    copper: { albedo: [228, 134, 88], metallic: 0.96, roughness: 0.22, clearcoat: 0.25, finish: 'hammered', finishAmount: 0.7, glow },
    neon: { albedo: color, metallic: 0.15, roughness: 0.25, clearcoat: 0.4, finish: 'polished', glow: Math.max(glow, 3.8) },
  };
  return addNode(g, 'pbrMetal', map[preset] ?? { albedo: color, metallic: 0.8, roughness: 0.16, glow });
}

function safeId(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'specter'
  );
}

/** Compile a 3D CreatorScene into a full, GPU-ready ApparitionGraph. */
export function compileCreatorToGraph(scene: CreatorScene): ApparitionGraph {
  const g: ApparitionGraph = {
    version: 1,
    id: safeId(scene.name || scene.id),
    label: scene.name.trim() || 'Untitled Specter',
    description: 'Built in the 3D Specter Creator.',
    nodes: [],
    wires: [],
  };
  const out = addNode(g, 'output');
  const activeItems = scene.items.filter((it) => it.enabled);

  // Shared audio bands node if any form uses audio reactivity
  let bandsNode: GraphNode | null = null;
  const ensureBands = () => {
    if (!bandsNode) bandsNode = addNode(g, 'audioBands');
    return bandsNode;
  };

  // 1. Optical Lenses (up to 7 independent placed volumetric crown-glass cores)
  const lenses = activeItems.filter((it): it is CreatorLensItem => it.kind === 'lens').slice(0, 7);
  for (const lens of lenses) {
    const n = addNode(g, 'crownLens', {
      style: lens.style,
      radius: lens.radius,
      thickness: lens.thickness,
      warp: lens.warp,
      warpFreq: lens.warpFreq,
      warpSpeed: lens.warpSpeed,
      erode: lens.erode,
      spin: lens.spin,
      twist: lens.twist,
      ior: lens.ior,
      dispersion: lens.dispersion,
      frost: lens.frost,
      tint: lens.tint,
      tintAmount: lens.tintAmount,
      x: lens.position[0],
      y: lens.position[1],
      z: lens.position[2],
      turn: lens.turn,
      pitch: lens.pitch,
      roll: lens.roll,
      scale: lens.scale,
    });
    connect(g, { from: { node: n.id, port: 'out' }, to: { node: out.id, port: 'lenses' } });
  }

  // 2. Sculptural 3D Forms (each independently dressed & 3D-placed!)
  const forms = activeItems.filter((it): it is CreatorFormItem => it.kind === 'form').slice(0, 6);
  forms.forEach((form, idx) => {
    const formDef = NODE_BY_TYPE.get(form.formType);
    const formVals: Record<string, ParamValue> = {};
    if (formDef?.params.some((p) => p.key === 'count')) formVals.count = form.count;
    const fNode = addNode(g, form.formType, formVals);
    let tail: GraphNode = fNode;

    // Optional motion deformer
    if (form.motion !== 'none') {
      const mVals: Record<string, ParamValue> =
        form.motion === 'curl' ? { amount: form.motionAmount, scale: 1.6, speed: 0.28 }
          : form.motion === 'twist' ? { amount: form.motionAmount * 8 }
          : form.motion === 'standingWave' ? { amplitude: form.motionAmount * 0.45, speed: 2.2 }
          : form.motion === 'radialWave' ? { amplitude: form.motionAmount * 0.5, speed: 1.8 }
          : form.motion === 'vortex' ? { swirl: form.motionAmount * 9, speed: 0.45 }
          : { amount: form.motionAmount * 0.8 };
      const mNode = addNode(g, form.motion, mVals);
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: mNode.id, port: 'in' } });
      if (form.audioDrive !== 'none') {
        const bands = ensureBands();
        const drivePort =
          form.motion === 'standingWave' || form.motion === 'radialWave'
            ? 'amplitude'
            : form.motion === 'vortex'
              ? 'swirl'
              : 'amount';
        if (connect(g, { from: { node: bands.id, port: form.audioDrive }, to: { node: mNode.id, port: drivePort } })) {
          const w = g.wires[g.wires.length - 1];
          w.range = [Math.max(0.01, form.motionAmount * 0.35), Math.min(2, form.motionAmount * 2.2 + 0.08)];
        }
      }
      tail = mNode;
    }

    // 3D placement via transform node (always emitted if offset/scaled/turned)
    const needsTransform =
      form.position[0] !== 0 ||
      form.position[1] !== 0 ||
      form.position[2] !== 0 ||
      form.scale !== 1 ||
      form.turn !== 0;
    if (needsTransform) {
      const xform = addNode(g, 'transform', {
        x: form.position[0],
        y: form.position[1],
        z: form.position[2],
        scale: form.scale,
        turn: Number(((form.turn * Math.PI) / 180).toFixed(4)),
      });
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: xform.id, port: 'in' } });
      tail = xform;
    }

    const matNode = addMaterialNode(g, form.material, form.color, form.glow);
    if (idx === 0) {
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: out.id, port: 'meshA' } });
      connect(g, { from: { node: matNode.id, port: 'out' }, to: { node: out.id, port: 'materialA' } });
    } else if (idx === 1) {
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: out.id, port: 'meshB' } });
      connect(g, { from: { node: matNode.id, port: 'out' }, to: { node: out.id, port: 'materialB' } });
    } else {
      const dress = addNode(g, 'dressForm');
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: dress.id, port: 'in' } });
      connect(g, { from: { node: matNode.id, port: 'out' }, to: { node: dress.id, port: 'material' } });
      connect(g, { from: { node: dress.id, port: 'out' }, to: { node: out.id, port: 'forms' } });
    }
  });

  // 3. GPU Particle Swarm
  const swarm = activeItems.find((it): it is CreatorParticlesItem => it.kind === 'particles');
  if (swarm) {
    const pNode = addNode(g, 'particleSwarm', {
      count: swarm.count,
      centerY: Math.max(-1, Math.min(5, swarm.position[1] + 0.9)),
      spread: swarm.spread * swarm.scale,
      height: Math.max(0.5, swarm.spread * 0.72 * swarm.scale),
      size: swarm.size,
      flow: swarm.flow,
      color: swarm.color,
    });
    connect(g, { from: { node: pNode.id, port: 'out' }, to: { node: out.id, port: 'particles' } });
  }

  // 4. 3D Models, Splats, SVGs, or 3D Text
  const medias = activeItems.filter((it): it is CreatorMediaItem => it.kind === 'media').slice(0, 4);
  for (const m of medias) {
    const mNode = addNode(g, 'mediaForm', {
      kind: m.mediaKind,
      source: m.source,
      text: m.text || 'GHOST',
      x: m.position[0],
      y: m.position[1],
      z: m.position[2],
      scale: m.scale,
      turn: m.turn,
      spin: m.spin,
    });
    if (m.scatter && (m.mediaKind === 'text' || m.mediaKind === 'svg')) {
      const sc = addNode(g, 'scatter', { layout: m.scatterLayout, spread: 1.1, scale: 0.75, keep: 0.55 });
      const mat = addMaterialNode(g, 'chrome', [235, 240, 250], 0.5);
      const dress = addNode(g, 'dressForm');
      connect(g, { from: { node: mNode.id, port: 'shape' }, to: { node: sc.id, port: 'in' } });
      connect(g, { from: { node: sc.id, port: 'out' }, to: { node: dress.id, port: 'in' } });
      connect(g, { from: { node: mat.id, port: 'out' }, to: { node: dress.id, port: 'material' } });
      connect(g, { from: { node: dress.id, port: 'out' }, to: { node: out.id, port: 'forms' } });
    } else {
      connect(g, { from: { node: mNode.id, port: 'out' }, to: { node: out.id, port: 'media' } });
    }
  }

  // Fallback: if the user hid/deleted all items, keep a subtle crown lens so the graph always compiles cleanly.
  if (lenses.length === 0 && forms.length === 0 && !swarm && medias.length === 0) {
    const fallback = addNode(g, 'crownLens', { style: 'biconvex', radius: 0.52 });
    connect(g, { from: { node: fallback.id, port: 'out' }, to: { node: out.id, port: 'lenses' } });
  }

  // 5. Lights (Spots & LTC Area Lights)
  const enabledLights = scene.lights.filter((l) => l.enabled);
  const srgb255 = (lin?: Vec3): [number, number, number] =>
    lin
      ? ([0, 1, 2].map((i) => Math.round(Math.pow(Math.max(0, Math.min(1, lin[i])), 1 / 2.2) * 255)) as [number, number, number])
      : [255, 236, 212];
  for (const l of enabledLights.slice(0, 8)) {
    if (l.kind === 'spot') {
      const n = addNode(g, 'spotlight', {
        x: l.position[0],
        y: l.position[1],
        z: l.position[2],
        targetX: l.target[0],
        targetY: l.target[1],
        targetZ: l.target[2],
        color: srgb255(l.color),
        intensity: Math.min(6000, Math.max(10, l.intensity)),
        angle: l.angle ?? 0.45,
        softness: l.softness ?? 1.2,
      });
      connect(g, { from: { node: n.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
    } else {
      const n = addNode(g, 'areaLight', {
        kind: l.kind,
        x: l.position[0],
        y: l.position[1],
        z: l.position[2],
        targetX: l.target[0],
        targetY: l.target[1],
        targetZ: l.target[2],
        roll: l.roll ?? 0,
        width: l.width ?? 2.0,
        height: l.height ?? 1.6,
        radius: l.radius ?? 0.85,
        intensity: Math.min(400, Math.max(1, l.intensity)),
        kelvin: l.kelvin ?? 5600,
        gel: l.gel ?? 'none',
        visible: l.visible ?? 0,
      });
      connect(g, { from: { node: n.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
    }
  }

  // 6. Environment (Physical Sky or IBL Room)
  if (scene.environment.mode === 'physical-sky') {
    const sky = addNode(g, 'physicalSky', {
      sunElevationDeg: scene.environment.sunElevationDeg ?? 18,
      sunAzimuthDeg: scene.environment.sunAzimuthDeg ?? -35,
      turbidity: scene.environment.turbidity ?? 2.8,
      ozone: scene.environment.ozone ?? 1.2,
      cloudCover: scene.environment.cloudCover ?? 0.25,
      eclipse: scene.environment.eclipse ?? 0,
      intensity: scene.environment.intensity ?? 1.0,
    });
    connect(g, { from: { node: sky.id, port: 'out' }, to: { node: out.id, port: 'environment' } });
  } else {
    const env = addNode(g, 'environment', {
      kind: scene.environment.preset ?? 'studio-softbox',
      strips: 6,
    });
    connect(g, { from: { node: env.id, port: 'out' }, to: { node: out.id, port: 'environment' } });
  }

  // 7. Cinema Optics, Haze, Art Medium, Fur
  const lensFx = addNode(g, 'opticalLens', {
    halation: scene.optics.halation,
    starburst: scene.optics.starburst,
    catsEye: scene.optics.catsEye,
    streak: scene.optics.streak,
    dispersion: scene.optics.dispersion,
    vignette: scene.optics.vignette,
    caustics: scene.optics.caustics,
    causticStrength: 1.35,
  });
  connect(g, { from: { node: lensFx.id, port: 'out' }, to: { node: out.id, port: 'opticalLens' } });

  if (scene.optics.haze > 0.001) {
    const haze = addNode(g, 'smoke', { haze: scene.optics.haze });
    connect(g, { from: { node: haze.id, port: 'out' }, to: { node: out.id, port: 'smoke' } });
  }
  if (scene.artMedium !== 'none') {
    const art = addNode(g, 'artMedium', { mode: scene.artMedium, amount: scene.artMediumStrength });
    connect(g, { from: { node: art.id, port: 'out' }, to: { node: out.id, port: 'artMedium' } });
  }
  if (scene.furEnabled) {
    const fur = addNode(g, 'hairFur', { length: scene.furLength, sway: scene.furSway });
    connect(g, { from: { node: fur.id, port: 'out' }, to: { node: out.id, port: 'fur' } });
  }

  // 8. Cinema Camera Rig
  const cam = addNode(g, 'camera', {
    orbit: scene.camera.orbit,
    distance: scene.camera.distance,
    height: scene.camera.height,
    targetY: scene.camera.targetY,
    lens: scene.camera.lens,
    focus: scene.camera.autoFocus ? scene.camera.distance : scene.camera.focus,
    fStop: scene.camera.fStop,
    bloom: scene.optics.bloom,
    exposure: scene.optics.exposure,
    orbitSpeed: scene.camera.orbitSpeed,
  });
  connect(g, { from: { node: cam.id, port: 'out' }, to: { node: out.id, port: 'camera' } });

  return layoutGraph(g);
}

// ── Seeded Random Mode for 3D Specter Creator ────────────────────────────

const LENS_STYLES: OpticalLensStyle[] = ['biconvex', 'concave', 'toric', 'prism', 'droplet', 'pill', 'eye'];
const FORM_TYPES: CreatorFormType[] = [
  'gimbalRings', 'petals', 'helix', 'ribbonArray', 'mirrorOrbs', 'peelFoils',
  'whorl', 'archStrings', 'torusKnot', 'faultSlabs', 'splitLattice', 'blockRing',
];
const MOTIONS: CreatorMotionType[] = ['curl', 'twist', 'standingWave', 'radialWave', 'vortex', 'kickBurst'];
const MATERIALS: CreatorMaterialPreset[] = ['chrome', 'gold', 'porcelain', 'obsidian', 'oilslick', 'pearl', 'copper', 'velvet', 'diffraction', 'glitter'];
const LIGHTING_RIG_IDS: LightingRigId[] = [
  'fashion-softbox-studio',
  'caravaggio-chiaroscuro',
  'blade-runner-neon-rain',
  'cathedral-clerestory',
  'bioluminescent-abyss',
  'arena-truss-rig',
];

const PALETTES: Array<{ name: string; primary: [number, number, number]; tint: [number, number, number]; particle: [number, number, number] }> = [
  { name: 'Celadon Crown', primary: [215, 232, 224], tint: [155, 240, 220], particle: [180, 255, 235] },
  { name: 'Solar Amber', primary: [248, 206, 138], tint: [255, 195, 135], particle: [255, 220, 165] },
  { name: 'Prism Violet', primary: [188, 170, 255], tint: [195, 165, 255], particle: [220, 195, 255] },
  { name: 'Cobalt Ice', primary: [175, 215, 255], tint: [130, 205, 255], particle: [175, 230, 255] },
  { name: 'Rose Quartz', primary: [250, 180, 215], tint: [255, 160, 220], particle: [255, 200, 235] },
  { name: 'Obsidian Gold', primary: [240, 195, 105], tint: [245, 238, 225], particle: [255, 225, 160] },
];

const ADJ = ['Solar', 'Prism', 'Gravity', 'Velvet', 'Obsidian', 'Crown', 'Chromatic', 'Aether', 'Lumen', 'Meridian', 'Quartz', 'Glass'];
const NOUN = ['Orrery', 'Refractor', 'Loom', 'Lens', 'Cathedral', 'Array', 'Chorus', 'Vortex', 'Halo', 'Relic', 'Meniscus', 'Prism'];

/** Generate a fresh, coherent 3D Specter — preserving all locked items! */
export function randomizeCreatorScene(
  current: CreatorScene,
  options: { style: CreatorRandomStyle; intensity: CreatorRandomIntensity; seed: number },
): CreatorScene {
  const rand = prng(options.seed);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length) % arr.length];
  const range = (lo: number, hi: number) => Number((lo + rand() * (hi - lo)).toFixed(2));
  const palette = pick(PALETTES);
  const wildFactor = options.intensity === 'subtle' ? 0.55 : options.intensity === 'balanced' ? 0.85 : 1.15;

  // Keep every locked item verbatim!
  const kept: CreatorItem[] = current.items.filter((it) => it.locked).map((it) => JSON.parse(JSON.stringify(it)));
  const items: CreatorItem[] = [...kept];

  const makeRandLens = (pos: Vec3, styleOverride?: OpticalLensStyle): CreatorLensItem => {
    const style = styleOverride ?? pick(LENS_STYLES);
    return createLensItem(style, {
      position: pos,
      radius: range(0.42, 0.88),
      thickness: range(0.68, 1.45),
      warp: rand() < 0.75 ? range(0.08, Math.min(0.95, 0.62 * wildFactor)) : 0,
      warpFreq: range(1.3, 3.8),
      warpSpeed: range(0.3, 1.15),
      erode: rand() < 0.35 ? range(0.04, 0.24) : 0,
      spin: range(-0.7, 0.7),
      twist: range(-2.2, 2.4),
      ior: range(1.36, 1.96),
      dispersion: range(0.024, Math.min(0.115, 0.085 * wildFactor)),
      frost: rand() < 0.25 ? range(0.03, 0.14) : 0.015,
      tint: rand() < 0.7 ? palette.tint : [242, 248, 255],
      tintAmount: range(0.08, 0.34),
      turn: Math.round((rand() - 0.5) * 48),
      pitch: Math.round((rand() - 0.5) * 26),
      roll: Math.round((rand() - 0.5) * 28),
      scale: range(0.75, 1.25),
    });
  };

  const makeRandForm = (pos: Vec3, formOverride?: CreatorFormType): CreatorFormItem => {
    const ft = formOverride ?? pick(FORM_TYPES);
    return createFormItem(ft, {
      position: pos,
      turn: Math.round((rand() - 0.5) * 90),
      scale: range(0.75, 1.25),
      motion: rand() < 0.85 ? pick(MOTIONS) : 'none',
      motionAmount: range(0.06, 0.26 * wildFactor),
      material: pick(MATERIALS),
      color: palette.primary,
      glow: rand() < 0.5 ? range(0.2, 1.6) : 0.15,
      audioDrive: pick(['bass', 'mid', 'level', 'none'] as const),
    });
  };

  if (options.style === 'lenses') {
    const count = 2 + Math.floor(rand() * 3); // 2..4 independent Optical Lenses!
    for (let i = 0; i < count; i++) {
      const x = count === 2 ? (i === 0 ? -0.9 : 0.9) : (i - (count - 1) * 0.5) * 0.95;
      const y = range(-0.35, 0.45);
      const z = i === 0 ? range(0.1, 0.55) : range(-0.65, 0.55);
      items.push(makeRandLens([Number(x.toFixed(2)), y, z]));
    }
    if (rand() < 0.55) {
      items.push(createParticlesItem({ color: palette.particle, count: 120000, spread: 3.8, flow: range(0.25, 0.65) }));
    }
  } else if (options.style === 'prism-lab') {
    items.push(makeRandLens([0, 0.05, 0.45], pick(['prism', 'eye', 'toric'] as const)));
    items.push(makeRandLens([-1.15, range(-0.2, 0.3), -0.15], pick(['biconvex', 'pill', 'concave'] as const)));
    if (rand() < 0.7) items.push(makeRandLens([1.15, range(-0.2, 0.3), -0.15], pick(['prism', 'droplet', 'toric'] as const)));
    items.push(makeRandForm([0, 0, -0.45], pick(['ribbonArray', 'gimbalRings', 'splitLattice', 'helix'] as const)));
  } else if (options.style === 'swarm') {
    items.push(createParticlesItem({ color: palette.particle, count: Math.round(160000 + rand() * 180000), spread: range(2.8, 4.8), size: range(0.004, 0.011), flow: range(0.3, 0.9) }));
    const lensCount = 1 + Math.floor(rand() * 2);
    for (let i = 0; i < lensCount; i++) {
      const x = lensCount === 1 ? 0 : i === 0 ? -0.95 : 0.95;
      items.push(makeRandLens([x, range(-0.2, 0.35), range(0.1, 0.65)]));
    }
    if (rand() < 0.65) items.push(makeRandForm([0, 0, -0.3]));
  } else if (options.style === 'editorial') {
    items.push(makeRandForm([0, 0, -0.25], pick(['gimbalRings', 'archStrings', 'whorl', 'faultSlabs', 'petals'] as const)));
    items.push(makeRandLens([0, 0, 0.55], pick(['biconvex', 'concave', 'eye'] as const)));
  } else if (options.style === 'sculpture') {
    items.push(makeRandForm([0, 0, 0]));
    if (rand() < 0.65) items.push(makeRandForm([range(-0.6, 0.6), 0, range(-0.5, 0.3)]));
    if (rand() < 0.75) items.push(makeRandLens([range(-0.9, 0.9), range(-0.15, 0.35), range(0.4, 0.85)]));
  } else {
    // 'wild': rich multi-item showcase combining sculptures + 1..3 independent Optical Lenses + optional swarm
    items.push(makeRandForm([0, 0, -0.2]));
    const lensCount = 1 + Math.floor(rand() * (options.intensity === 'wild' ? 3 : 2));
    for (let i = 0; i < lensCount; i++) {
      const x = lensCount === 1 ? range(-0.35, 0.35) : (i - (lensCount - 1) * 0.5) * range(0.9, 1.35);
      items.push(makeRandLens([Number(x.toFixed(2)), range(-0.3, 0.4), range(0.25, 0.9)]));
    }
    if (rand() < 0.5) items.push(makeRandForm([range(-0.8, 0.8), 0, range(-0.7, -0.1)]));
    if (rand() < 0.45) items.push(createParticlesItem({ color: palette.particle, count: 140000, spread: 3.6, flow: range(0.25, 0.7) }));
  }

  const rigId: LightingRigId =
    options.style === 'prism-lab' ? pick(['blade-runner-neon-rain', 'arena-truss-rig'] as const)
      : options.style === 'editorial' ? pick(['fashion-softbox-studio', 'caravaggio-chiaroscuro'] as const)
      : pick(LIGHTING_RIG_IDS);
  const pkg = lightingPackage(rigId);

  return {
    ...current,
    name: `${pick(ADJ)} ${pick(NOUN)}`,
    items,
    lights: pkg.lights.length ? pkg.lights : current.lights,
    lightingPackage: pkg.id,
    environment: pkg.environment,
    camera: {
      ...current.camera,
      orbit: range(-0.85, 0.85),
      distance: range(3.5, 5.2),
      height: range(0.15, 1.1),
      targetX: 0,
      targetY: 0.94,
      targetZ: 0,
      lens: Math.round(range(30, 62)),
      fStop: range(1.8, 4.5),
      autoFocus: true,
      orbitSpeed: range(-0.22, 0.28),
      roll: 0,
    },
    optics: {
      ...current.optics,
      bloom: range(0.04, 0.14),
      halation: options.style === 'prism-lab' ? range(0.35, 0.85) : range(0.1, 0.45),
      starburst: options.style === 'prism-lab' ? range(0.25, 0.65) : range(0.05, 0.35),
      streak: options.style === 'prism-lab' ? range(0.02, 0.06) : range(0.004, 0.024),
      dispersion: range(0.002, 0.009),
      caustics: 'auto',
      haze: range(0.006, 0.022),
    },
    artMedium: options.intensity === 'wild' && rand() < 0.22 ? pick(['oil', 'ink', 'risograph', 'stained-glass'] as const) : 'none',
    furEnabled: options.intensity === 'wild' && options.style !== 'lenses' && rand() < 0.18,
  };
}
