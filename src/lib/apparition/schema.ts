import { isInk } from '../forge/inkIds';
/**
 * The `.apparition` bundle contract (schema version 1).
 *
 * A bundle is a folder (or a zip of one, named `<id>.apparition`):
 *   manifest.json   metadata, controls, looks, meshes, glass, motion, stage
 *   mesh.wgsl       weave() for strip meshes, block() for block meshes
 *   field.wgsl      optional apparitionField(): an SDF the kernels can use
 *   thumbnail.jpg   optional preview card
 *
 * This module checks the manifest and normalizes it. The WGSL is checked
 * by the render core (`apparition_validate`), which owns the compiler.
 * The Rust side of the contract: native-renderer/src/ghost_forge/apparition/.
 */
import type { ParamControl } from '$lib/renderer/gpuShaderTypes';
import { isEnvironmentRoom, type EnvironmentRoom } from '$lib/forge/environmentRooms';
import { SIGNAL_SLOTS, isSigRef, normalizeSlots, type SigRef, type SignalSlot } from './signals';

export const APPARITION_SCHEMA_VERSION = 1;
/** Kernel parameter slots: the first 64 controls, in order, are param(0)..param(63). */
export const PARAM_SLOTS = 64;
/** Meshes one system may draw. */
export const MAX_MESHES = 8;
/** Vertices all of a system's meshes may hold together (a 100,000-block scatter is 2.4 million). */
export const MAX_VERTICES = 2_600_000;
/** Vertices one mesh may hold. */
export const MAX_MESH_VERTICES = 2_400_000;
export const MAX_STEPS = 192;
export const MAX_LANES = 33;
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;

export type MeshKind = 'strip' | 'blocks' | 'sdf' | 'sim';
/** Particles one simulation may run (64 bytes each, twice: last frame and this). */
export const SIM_MAX = 100_000;
/** The finest SDF surface grid (64³ cells). */
export const SDF_MAX_RES = 64;
export type GlassCore = 'lattice' | 'blobs' | 'fold' | 'still';
/** A number, or `$key` for a control's value. */
export type Ref<T> = T | string;

/** Surface finish the render core reads per mesh (thin film, brushed metal,
 *  subsurface, sheen, micro pattern). Plain values, not control refs. */
export interface MaterialFinish {
  iridescence?: number;
  filmThicknessNm?: number;
  filmIor?: number;
  anisotropy?: number;
  sss?: number;
  sheen?: number;
  anisotropyRotation?: number;
  microPattern?: 'brushed' | 'hammered' | 'frost' | 'stone' | 'liquid' | 'felt' | 'corduroy' | 'leather' | 'denim' | 'plain' | 'satin';
  microScale?: number;
  microStrength?: number;
  /** Coating over the base: how much of it, its tint, roughness, glaze, metal. */
  coverage?: number;
  coatTint?: [number, number, number];
  coatRoughness?: number;
  coatGlaze?: number;
  coatMetal?: number;
  sssColor?: [number, number, number];
  attenuation?: number;
  /** The cloth model (on above 0): fibre sheen at grazing angles, its color
   *  (omitted: a lighter tone of the base) and softness, light through the
   *  weave and its tint, the terminator's softness, loose fibres on the
   *  silhouette, and a specular roughness of its own (0: the material's). */
  cloth?: number;
  sheenColor?: [number, number, number];
  sheenRoughness?: number;
  translucency?: number;
  translucencyColor?: [number, number, number];
  wrap?: number;
  fuzz?: number;
  clothRoughness?: number;
  /** Exotic physical finishes (Visual Engine v3): glitter, diffraction, Marschner hair, living growth & POM. */
  glitter?: number;
  glitterScale?: number;
  glitterSpread?: number;
  glitterColor?: [number, number, number];
  diffraction?: number;
  gratingSpacingNm?: number;
  gratingAngle?: number;
  hair?: number;
  hairShift?: number;
  hairRoughness?: number;
  growthMode?: 'none' | 'frost' | 'kintsugi' | 'patina' | 'rain-streaks' | 'snow-moss' | 'edge-wear' | 'clay-thumbprint';
  growthAmount?: number;
  growthScale?: number;
  growthTint?: [number, number, number];
  pomScale?: number;
}
const FINISH_NUMBERS: Record<string, [number, number]> = {
  iridescence: [0, 1], filmThicknessNm: [50, 1200], filmIor: [1, 3], anisotropy: [-1, 1], anisotropyRotation: [-360, 360], sss: [0, 1], sheen: [0, 1],
  microScale: [1, 400], microStrength: [0, 1], coverage: [0, 1], coatRoughness: [0, 1], coatGlaze: [0, 1], coatMetal: [0, 1], attenuation: [0, 200],
  cloth: [0, 1], sheenRoughness: [0.07, 1], translucency: [0, 1], wrap: [0, 1], fuzz: [0, 1], clothRoughness: [0, 1],
  glitter: [0, 2], glitterScale: [4, 500], glitterSpread: [0.05, 1], diffraction: [0, 2], gratingSpacingNm: [400, 3500], gratingAngle: [-360, 360],
  hair: [0, 1], hairShift: [-0.35, 0.35], hairRoughness: [0.06, 0.85], growthAmount: [0, 1], growthScale: [0.1, 20], pomScale: [0, 0.25],
};
const FINISH_COLORS = ['coatTint', 'sssColor', 'sheenColor', 'translucencyColor', 'glitterColor', 'growthTint'];
const GROWTH_MODES = ['none', 'frost', 'kintsugi', 'patina', 'rain-streaks', 'snow-moss', 'edge-wear', 'clay-thumbprint'];
/** The named finishes earlier bundles stored as a string (`finish: "mercury"`).
 *  They still load: the scene converts them to the object form when it renders. */
export const FINISH_PRESETS = ['polished', 'porcelain', 'velvet', 'opal', 'wax', 'wet-rock', 'mercury', 'brushed', 'turned', 'hammered', 'iridescent', 'frosted', 'felt', 'corduroy', 'leather', 'denim',
  'cloth-felt', 'cloth-wool', 'cloth-velvet', 'cloth-silk', 'cloth-satin', 'cloth-denim', 'cloth-cotton', 'cloth-linen',
  'crushed-diamond', 'glitter-snow', 'holographic-foil', 'bismuth', 'marschner-hair', 'kintsugi-gold', 'frosted-crystal', 'verdigris-patina', 'clay-thumbprint'] as const;
const MICRO_PATTERNS = ['brushed', 'hammered', 'frost', 'stone', 'liquid', 'felt', 'corduroy', 'leather', 'denim', 'plain', 'satin'];

export interface MeshMaterial {
  /** The finish as plain settings; a preset name from older bundles (with
   *  finishAmount, coatingColor, lightReach) is converted when rendered. */
  finish?: MaterialFinish | string;
  albedo?: Ref<[number, number, number]>;
  metallic?: Ref<number>;
  roughness?: Ref<number>;
  clearcoat?: Ref<number>;
  /** Emission strength; the kernel's emission color is multiplied by it. */
  glow?: Ref<number>;
  /** For a preset-name finish only. */
  finishAmount?: Ref<number>;
  coatingColor?: Ref<[number, number, number]>;
  lightReach?: Ref<number>;
}

export interface MeshDecl {
  name: string;
  kind: MeshKind;
  /** Strips (or blocks) the buffers hold. */
  maxStrips: number;
  /** Rows along each strip (strip meshes). */
  steps: number;
  /** Vertices around each row (strip meshes). */
  lanes: number;
  /** How many to draw: a number, or the key of a slider (its value) or toggle (all or none). */
  count?: number | string;
  castsShadow: boolean;
  material: MeshMaterial;
  /** SDF surfaces: the grid's half extent around (0, 0.9, 0), metres. */
  extent?: number;
  /** How far a world-scale mesh may reach (m, default 60): the core's test render rejects meshes wider than this. */
  span?: number;
}

export interface GlassDecl {
  enabled: Ref<boolean>;
  core: Ref<GlassCore>;
  backdrop?: 'black' | 'layer' | 'space';
  ior?: Ref<number>;
  dispersion?: Ref<number>;
  frost?: Ref<number>;
  rotation?: Ref<number>;
  evolution?: Ref<number>;
  detail?: 'live' | 'balanced' | 'full';
}

export interface MotionDecl {
  speed?: Ref<number>;
  pressure?: Ref<number>;
  fracture?: Ref<number>;
  memory?: Ref<number>;
  regrowth?: Ref<number>;
}

export interface LightDecl {
  position: [number, number, number];
  target?: [number, number, number];
  color?: [number, number, number];
  intensity?: Ref<number>;
  angle?: number;
  /** A visible bulb at the light: a glowing sphere of this radius (m). */
  lamp?: { radius: number; glow: number };
  gobo?: number;
  goboScale?: number;
  softness?: number;
  shadow?: boolean;
  /** Visual Engine v3 theatrical fixture controls. */
  kelvin?: number;
  gel?: string;
  iesProfile?: string;
  frost?: number;
  iris?: number;
  barnDoors?: [number, number, number, number];
  procGobo?: string;
  goboSpeed?: number;
  goboBlur?: number;
  goboAmount?: number;
}

/** Analytical LTC Area Light (Rect softbox, Strip LED, Disc beauty dish, Tube neon). */
export interface AreaLightDecl {
  kind: 'rect' | 'strip' | 'disc' | 'tube';
  position: [number, number, number];
  target?: [number, number, number];
  width?: Ref<number>;
  height?: Ref<number>;
  radius?: Ref<number>;
  color?: [number, number, number];
  kelvin?: Ref<number>;
  gel?: string;
  intensity?: Ref<number>;
  twoSided?: boolean;
  softFalloff?: number;
  visible?: Ref<number>;
  roll?: Ref<number>;
}

/** A cloth sheet a bundle hangs in its stage (needs the `cloth` capability). */
export interface ClothDecl {
  position: [number, number, number];
  size?: [number, number];
  cols?: number;
  rows?: number;
  pin?: 'top' | 'corners' | 'none';
  /** Hang from the top edge (default), or start lying flat centred on position (a cloth dropped over the spheres). */
  lay?: 'hang' | 'flat';
  wind?: [number, number, number];
  stretch?: Ref<number>;
  bend?: Ref<number>;
  spheres?: [number, number, number, number][];
  material?: {
    albedo?: Ref<[number, number, number]>;
    roughness?: Ref<number>;
    metallic?: Ref<number>;
    sss?: Ref<number>;
    finish?: string;
    finishAmount?: Ref<number>;
  };
}

// Shared by Studio, imported manifests and live layer controls.
export const POUR_SETTINGS = [
  ['primaryFlow', 'A · Flow', 0, 2, 1],
  ['nozzleX', 'Emitter X', -0.8, 0.8, 0.06], ['nozzleY', 'Emitter height', 0.12, 2.3, 1.9],
  ['nozzleZ', 'Emitter Z', -0.8, 0.8, 0.02], ['jetRadius', 'Jet radius', 0.0125, 0.14, 0.055],
  ['sheet', 'Sheet half-width', 0, 0.5, 0],
  ['jetX', 'Launch X', -4, 4, 0], ['jetY', 'Launch Y', -4, 4, -1.2], ['jetZ', 'Launch Z', -4, 4, 0],
  ['gravityX', 'Gravity X', -24, 24, 0], ['gravityY', 'Gravity Y', -24, 24, -9.8],
  ['gravityZ', 'Gravity Z', -24, 24, 0], ['adhesion', 'Surface grip', 0, 24, 3],
  ['cohesion', 'Cohesion', 0, 8, 1], ['swirl', 'Vortex', -20, 20, 0],
  ['turbulence', 'Turbulence', 0, 12, 0], ['simSpeed', 'Simulation speed', 0.1, 2, 1],
  ['impulse', 'Splash impulse', 0, 1, 0],
  ['wetness', 'Wet finish', 0, 1, 0.85], ['drySeconds', 'Drying time (s)', 0.2, 30, 5],
  ['foam', 'Foam', 0, 1, 0.12], ['spray', 'Impact spray', 0, 1, 0.45], ['drips', 'Hanging drops', 0, 1, 0.65],
  ['bFlow', 'B · Flow', 0, 2, 0], ['bRadius', 'B · Radius', 0.0125, 0.14, 0.045],
  ['bX', 'B · X', -0.8, 0.8, 0.48], ['bY', 'B · Height', 0.12, 2.3, 1.85], ['bZ', 'B · Z', -0.8, 0.8, 0.12],
  ['bJetX', 'B · Launch X', -4, 4, -1.15], ['bJetY', 'B · Launch Y', -4, 4, -1], ['bJetZ', 'B · Launch Z', -4, 4, -0.25],
  ['cFlow', 'C · Flow', 0, 2, 0], ['cRadius', 'C · Radius', 0.0125, 0.14, 0.038],
  ['cX', 'C · X', -0.8, 0.8, 0], ['cY', 'C · Height', 0.12, 2.3, 1.7], ['cZ', 'C · Z', -0.8, 0.8, -0.56],
  ['cJetX', 'C · Launch X', -4, 4, 0], ['cJetY', 'C · Launch Y', -4, 4, -0.5], ['cJetZ', 'C · Launch Z', -4, 4, 1.6],
] as const;
export function pourGroup(key: string) {
  if (/^b[A-Z]/.test(key)) return 'Emitter B';
  if (/^c[A-Z]/.test(key)) return 'Emitter C';
  if (/^(primaryFlow|nozzle|jet|sheet)/.test(key)) return 'Emitter';
  if (['wetness','drySeconds','foam','spray','drips'].includes(key)) return 'Surface detail';
  return 'Fluid forces';
}

export type PourKey = typeof POUR_SETTINGS[number][0];

/** An MLS-MPM liquid pour or morphing refractive glass matter system. */
export interface MatterDecl {
  preset: 'morph-glass' | 'gold-pour' | 'viscous-ink' | 'gold-over-glass' | 'gyroid-glass';
  material?: 'auto' | 'gold' | 'ink' | 'jelly';
  flow?: Partial<Record<PourKey, Ref<number>>>;
  stageCollision?: boolean;
  liquidSurface?: boolean;
  style?: 'mercury' | 'ink' | 'water' | 'lava' | 'chocolate';
  viscosity?: Ref<number>;
  pour?: Ref<number>;
  morphSpeed?: Ref<number>;
  ior?: Ref<number>;
  dispersion?: Ref<number>;
  frost?: Ref<number>;
  size?: Ref<number>;
  deform?: Ref<number>;
  goo?: Ref<number>;
  twist?: Ref<number>;
  clarity?: Ref<number>;
  tint?: Ref<[number, number, number]>;
  tintAmount?: Ref<number>;
  liquidColour?: Ref<[number, number, number]>;
  backdrop?: 'black' | 'layer' | 'space' | 'room';
  floor?: boolean;
}

/** A placed volumetric refractive Optical Lens (Chrono Orrery crown-glass family). */
export interface LensDecl {
  style?: 'biconvex' | 'concave' | 'toric' | 'prism' | 'droplet' | 'pill' | 'eye';
  radius?: Ref<number>;
  thickness?: Ref<number>;
  warp?: Ref<number>;
  warpFreq?: Ref<number>;
  warpSpeed?: Ref<number>;
  erode?: Ref<number>;
  spin?: Ref<number>;
  twist?: Ref<number>;
  goo?: Ref<number>;
  drift?: Ref<number>;
  ior?: Ref<number>;
  dispersion?: Ref<number>;
  frost?: Ref<number>;
  tint?: Ref<[number, number, number]>;
  tintAmount?: Ref<number>;
  backdrop?: 'black' | 'layer' | 'space';
  position?: [Ref<number>, Ref<number>, Ref<number>];
  turn?: Ref<number>;
  pitch?: Ref<number>;
  roll?: Ref<number>;
  scale?: Ref<number>;
}

/** A stage primitive (reflective floor, plinth, backdrop, orb) sharing the G-buffer. */
export interface SurfaceDecl {
  shape: 'plane' | 'cube' | 'sphere';
  position: [number, number, number];
  scale?: [number, number, number];
  rotation?: [number, number, number];
  spin?: Ref<number>;
  shadow?: boolean;
  /** Drawn while true; a `$key` toggle control lets a layer switch the surface off. */
  enabled?: Ref<boolean>;
  material?: MeshMaterial;
}

/** A GPU particle swarm lit by every stage beam and stirred by Conduct fingers. */
export interface ParticlesDecl {
  count?: Ref<number>;
  center?: [number, number, number];
  extent?: [number, number, number];
  size?: Ref<number>;
  color?: Ref<[number, number, number]>;
  flow?: Ref<number>;
}

/** Goo: stylised zero-gravity liquid, traced exactly per pixel (native `goo.rs`). */
export interface GooDecl {
  /** Numbers: count, sizeMin, sizeMax, spread, flow, flowScale, speed, cohesion, merge, stretch,
   *  wobble, drag, splash, react, roughness, glow, ior, swirl, swirlScale, pictureMix, pictureScale, seed. */
  [key: string]: unknown;
  center?: [number, number, number];
  gravity?: Ref<number>;
  floor?: boolean;
  finish?: 'milk' | 'chrome' | 'iridescent' | 'glass' | 'glow' | 'gloss';
  motion?: 'cloud' | 'vortex' | 'tendrils';
  colorA?: Ref<[number, number, number]>;
  colorB?: Ref<[number, number, number]>;
  beadColor?: Ref<[number, number, number]>;
  backdropTop?: Ref<[number, number, number]>;
  backdropLow?: Ref<[number, number, number]>;
  /** What the goo plays on: the stage, a studio sweep, or nothing (the layers below show through). */
  background?: 'stage' | 'sweep' | 'transparent';
  /** The object at its centre (native, traced exactly), and that object's finish. */
  centre?: string;
  centreFinish?: string;
  centreColor?: Ref<[number, number, number]>;
  /** The Goo node's layer-control preferences: settings hidden from the layer, and renamed ones. */
  layer?: { hide?: string[]; labels?: Record<string, string> };
}
export const GOO_NUMBERS = ['count', 'sizeMin', 'sizeMax', 'spread', 'flow', 'flowScale', 'speed', 'cohesion', 'merge', 'stretch',
  'wobble', 'drag', 'splash', 'react', 'roughness', 'glow', 'ior', 'swirl', 'swirlScale', 'pictureMix', 'pictureScale', 'seed', 'gravity', 'flatten', 'beads', 'beadMetal', 'backdrop', 'tip',
  'vortexWidth', 'beadSize', 'beadVariety', 'centreSize', 'centreHeight', 'centreSpin', 'centreReact', 'centreGlow'] as const;
export const GOO_COLORS = ['colorA', 'colorB', 'beadColor', 'backdropTop', 'backdropLow', 'centreColor'] as const;
const GOO_FINISHES = ['milk', 'chrome', 'iridescent', 'glass', 'glow', 'gloss'];
const GOO_MOTIONS = ['cloud', 'vortex', 'tendrils'];
const GOO_BACKGROUNDS = ['stage', 'sweep', 'transparent'];
const GOO_CENTRES = ['none', 'sphere', 'mirrorBall', 'blob', 'crystal', 'knot', 'gyroid', 'star', 'cycle', 'atom'];
const GOO_CENTRE_FINISHES = ['auto', 'mirror', 'gold', 'lacquer', 'pearl', 'glass', 'iridescent', 'goo'];

/** Animated 360° procedural 3D skydome / cubemap (skydome.rs). */
export const SKYDOME_MODES = [
  'aurora',
  'nebula',
  'sunset-clouds',
  'stained-glass',
  'underwater-caustics',
  'cyber-rain',
  'holodeck',
  'sumi-sky',
] as const;
export type SkydomeMode = typeof SKYDOME_MODES[number];

export interface SkydomeDecl {
  mode: SkydomeMode;
  intensity?: Ref<number> | SigRef;
  speed?: Ref<number> | SigRef;
  rotation?: Ref<number> | SigRef;
  scale?: Ref<number> | SigRef;
  colorA?: Ref<[number, number, number]>;
  colorB?: Ref<[number, number, number]>;
  colorC?: Ref<[number, number, number]>;
}

/** Reflected HDR sky/studio environment & ambient balance. */
export interface EnvironmentDecl {
  kind?: 'studio' | 'dusk' | 'physical-sky' | EnvironmentRoom;
  azimuth?: number;
  elevation?: number;
  sunIntensity?: number;
  strips?: number;
  ambientSky?: [number, number, number];
  ambientGround?: [number, number, number];
  ambientStrips?: number;
  /** Physical Atmospheric Sky parameters (sky.rs). */
  sunElevationDeg?: Ref<number> | SigRef;
  sunAzimuthDeg?: Ref<number> | SigRef;
  turbidity?: Ref<number> | SigRef;
  ozone?: Ref<number> | SigRef;
  groundAlbedo?: Ref<number> | SigRef;
  eclipse?: Ref<number> | SigRef;
  cloudCover?: Ref<number> | SigRef;
  intensity?: Ref<number> | SigRef;
  skyTint?: [number, number, number];
}

export interface StageDecl {
  /** 2D passes over the finished picture (Atmosphere & Feedback, custom fx code). */
  post?: { passes: PostPass[]; picture?: string };
  /** The person's own models, splats, SVGs and text (mediaNodes.ts). */
  media?: MediaDecl[];
  camera?: {
    orbit?: number;
    distance?: number;
    height?: number;
    target?: [number, number, number];
    lens?: number;
    sensorWidth?: number;
    roll?: number;
    focus?: number;
    fStop?: number;
    orbitSpeed?: number;
    dolly?: number;
    dollyPeriod?: number;
    drift?: number;
  };
  environment?: EnvironmentDecl;
  /** Animated 360° procedural 3D skydome rendered behind all 3D geometry & refracted by lenses. */
  skydome?: SkydomeDecl;
  lights?: LightDecl[];
  /** Analytical LTC Area Lights (ltc_lights.rs). */
  areaLights?: AreaLightDecl[];
  /** Optional GPU Instanced Shell Fur extrusion (shell_fur.rs). */
  fur?: Record<string, unknown>;
  /** Optional 3D Painterly Brush Splatting (painterly_splats.rs). */
  painterlySplats?: Record<string, unknown>;
  /** `mist`: a low floor mist in the haze (density per metre, 0 off). */
  fog?: {
    density?: number; mist?: number;
    /** How far the haze reaches (m, default 7), a thickness multiplier, its own glow, colour and height falloff. */
    far?: number; scale?: number; ambient?: number; albedo?: [number, number, number]; falloff?: number;
  };
  optics?: {
    bloom?: number;
    exposure?: number;
    taa?: boolean;
    ssr?: number;
    mirrorRoom?: boolean;
    /** The mirror room's authored settings (the Reflections controls' defaults). */
    mirrorFloor?: 'off' | 'mirror' | 'water';
    mirrorCeiling?: boolean;
    mirrorLow?: number;
    mirrorHigh?: number;
    mirrorWaves?: number;
    mirrorOrders?: number;
    /** The empty background's default: the scene's, a colour, or none (cut out). */
    background?: 'scene' | 'color' | 'none';
    backgroundColor?: [number, number, number];
    streak?: number;
    dispersion?: number;
    vignette?: number;
    shutter?: number;
    maxCoc?: number;
    cinematic?: boolean;
    grain?: number;
    tone?: 'punchy' | 'base' | 'soft';
    caustics?: 'auto' | 'full' | 'floor' | 'off';
    causticStrength?: number;
    /** Visual Engine v3 lens imperfections, 3D Art Mediums, SSSSS, HRC & NRC. */
    halation?: Ref<number> | SigRef;
    starburst?: Ref<number> | SigRef;
    catsEye?: Ref<number> | SigRef;
    denoise?: Ref<number> | SigRef;
    sssss?: Ref<number> | SigRef | Record<string, unknown>;
    hrc?: Record<string, unknown>;
    nrc?: Record<string, unknown>;
    medium?: string | Record<string, unknown>;
  };
  /** The shared fluid's smoke (needs the `fluid` capability). */
  smoke?: Partial<Record<'density' | 'swirl' | 'lift' | 'smokeSpeed' | 'smokeWind' | 'smokeTurbulence' |
    'smokeWrap' | 'smokeLife' | 'smokeWidth' | 'smokeX' | 'smokeY' | 'smokeZ', Ref<number>>> &
    { smokeTint?: Ref<number[]> };
  worldLook?: Record<string, unknown>;
  pelagic?: Record<string, Ref<number>>;
  school?: Record<string, Ref<number>>;
  plankton?: Record<string, Ref<number>>;
  thermocline?: Record<string, Ref<number>>;
  cloth?: ClothDecl[];
  matter?: MatterDecl;
  /** Placed refractive optical lenses (up to 7 independent crown-glass cores). */
  lenses?: LensDecl[];
  surfaces?: SurfaceDecl[];
  particles?: ParticlesDecl;
  goo?: GooDecl;
  /** A particle field: `FieldSpec` key for key, plus its start, morph, dye and modes (the render core's `particleField`). */
  inkPlate?: Record<string, unknown>;
  field?: Record<string, unknown>;
}

/** Engine services a bundle opts into: the shared 64³ fluid (its smoke
 *  swirls, Conduct fingers stir it) and GPU cloth. */
export type ApparitionCapability = 'fluid' | 'cloth';
export const APPARITION_CAPABILITIES: readonly ApparitionCapability[] = ['fluid', 'cloth'];

export interface ApparitionLook {
  id: string;
  label: string;
  params: Record<string, unknown>;
}

export interface ApparitionManifest {
  schemaVersion: 1;
  id: string;
  label: string;
  author: string;
  description: string;
  category: string;
  tags: string[];
  meshes: MeshDecl[];
  glass?: GlassDecl;
  motion: MotionDecl;
  controls: ParamControl[];
  looks: ApparitionLook[];
  stage: StageDecl;
  capabilities?: ApparitionCapability[];
  /** 'exact' when every moving term snaps to a Perfect Loop period (studio/loopSafe.ts). */
  loop?: 'exact';
  /** The signal bus's slots (signals.ts): live numbers settings follow through `{ "$sig": slot }`. */
  signals?: SignalSlot[];
}

export interface ApparitionBundle {
  manifest: ApparitionManifest;
  mesh: string;
  field: string;
  /** A data: URL, when the bundle has one. */
  thumbnail?: string;
}

/** A problem with a bundle, in one of its files. Line and column are 1-based; 0 = the whole file. */
export interface BundleIssue {
  file: string;
  line: number;
  column: number;
  message: string;
}

export function issueText(issue: BundleIssue): string {
  return issue.line > 0 ? `${issue.file}:${issue.line}:${issue.column}: ${issue.message}` : `${issue.file}: ${issue.message}`;
}

export function meshVertices(kind: MeshKind, strips: number, steps: number, lanes: number): number {
  if (kind === 'sdf') return strips ** 3;
  if (kind === 'sim') return strips * 24;
  return kind === 'blocks' ? strips * 24 : strips * (steps + 1) * lanes;
}

const CONTROL_KINDS = new Set(['slider', 'toggle', 'select', 'color']);

const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(isNum);

/**
 * Check a parsed manifest.json. Returns the normalized manifest when it can
 * be used, and every problem found either way.
 */
export function validateManifest(raw: unknown): { manifest?: ApparitionManifest; issues: BundleIssue[] } {
  const issues: BundleIssue[] = [];
  const bad = (message: string): void => {
    issues.push({ file: 'manifest.json', line: 0, column: 0, message });
  };
  if (!isObject(raw)) {
    bad('must be a JSON object');
    return { issues };
  }
  if (raw.schemaVersion !== APPARITION_SCHEMA_VERSION) bad(`schemaVersion must be ${APPARITION_SCHEMA_VERSION}`);
  const id = String(raw.id ?? '');
  if (!ID_PATTERN.test(id)) bad('id must be lowercase letters, digits and dashes, up to 48 characters');
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 80) : '';
  if (!label) bad('label is required');

  // Controls: the kernel's param slots, in order.
  const controls: ParamControl[] = [];
  const keys = new Set<string>();
  const rawControls = Array.isArray(raw.controls) ? raw.controls : [];
  if (raw.controls !== undefined && !Array.isArray(raw.controls)) bad('controls must be an array');
  if (rawControls.length > PARAM_SLOTS) bad(`has ${rawControls.length} controls; the limit is ${PARAM_SLOTS}`);
  rawControls.slice(0, PARAM_SLOTS).forEach((c: unknown, i: number) => {
    const where = `controls[${i}]`;
    if (!isObject(c) || !CONTROL_KINDS.has(c.kind)) return bad(`${where}: kind must be slider, toggle, select or color`);
    const key = String(c.key ?? '');
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key)) return bad(`${where}: key must be a short identifier`);
    if (keys.has(key)) return bad(`${where}: key "${key}" is used twice`);
    if (RESERVED_KEYS.has(key)) return bad(`${where}: key "${key}" is used by the stage controls`);
    keys.add(key);
    const base = { key, label: typeof c.label === 'string' && c.label ? c.label.slice(0, 40) : key, group: typeof c.group === 'string' ? c.group.slice(0, 24) : 'Controls' };
    if (c.kind === 'slider') {
      if (!isNum(c.min) || !isNum(c.max) || !(c.max > c.min)) return bad(`${where}: a slider needs min < max`);
      const def = isNum(c.default) ? Math.min(c.max, Math.max(c.min, c.default)) : c.min;
      const step = isNum(c.step) && c.step > 0 ? c.step : (c.max - c.min) / 100;
      controls.push({ kind: 'slider', ...base, min: c.min, max: c.max, step, default: def });
    } else if (c.kind === 'toggle') {
      controls.push({ kind: 'toggle', ...base, default: c.default === true });
    } else if (c.kind === 'select') {
      const options = Array.isArray(c.options) ? c.options.filter((o: any) => isObject(o) && typeof o.value === 'string').map((o: any) => ({ value: o.value, label: String(o.label ?? o.value) })) : [];
      if (options.length === 0) return bad(`${where}: a select needs options`);
      const def = options.some((o: { value: string }) => o.value === c.default) ? String(c.default) : options[0].value;
      controls.push({ kind: 'select', ...base, options, default: def });
    } else {
      const def: [number, number, number] = isVec3(c.default) ? (c.default.map((x) => Math.min(255, Math.max(0, Math.round(x)))) as [number, number, number]) : [255, 255, 255];
      controls.push({ kind: 'color', ...base, default: def });
    }
  });

  const signalCount = Array.isArray(raw.signals) ? Math.min(SIGNAL_SLOTS, raw.signals.length) : 0;
  if (Array.isArray(raw.signals) && raw.signals.length > SIGNAL_SLOTS) bad(`declares ${raw.signals.length} signals; the limit is ${SIGNAL_SLOTS}`);
  const refOk = (where: string, v: unknown, check: (v: unknown) => boolean) => {
    if (v === undefined) return;
    if (isSigRef(v)) {
      if (v.$sig >= signalCount) bad(`${where}: signal ${v.$sig} is not declared in signals`);
      return;
    }
    if (typeof v === 'string' && v.startsWith('$')) {
      if (!keys.has(v.slice(1))) bad(`${where}: "${v}" names no control`);
      return;
    }
    if (!check(v)) bad(`${where}: has the wrong type`);
  };

  // Meshes.
  const rawMeshes = Array.isArray(raw.meshes) ? raw.meshes : isObject(raw.mesh) ? [raw.mesh] : [];
  if (rawMeshes.length > MAX_MESHES) bad(`declares ${rawMeshes.length} meshes; the limit is ${MAX_MESHES}`);
  let vertices = 0;
  const meshes: MeshDecl[] = rawMeshes.slice(0, MAX_MESHES).flatMap((m: unknown, i: number) => {
    const where = `meshes[${i}]`;
    if (!isObject(m)) {
      bad(`${where}: must be an object`);
      return [];
    }
    const kind: MeshKind = m.kind === 'blocks' ? 'blocks' : m.kind === 'sdf' ? 'sdf' : m.kind === 'sim' ? 'sim' : 'strip';
    if (m.kind !== undefined && !['strip', 'blocks', 'sdf', 'sim'].includes(m.kind)) bad(`${where}: kind must be "strip", "blocks", "sdf" or "sim"`);
    const int = (v: unknown, lo: number, hi: number, d: number) => (isNum(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
    const maxStrips = kind === 'sdf' ? int(m.maxStrips, 8, SDF_MAX_RES, 48) : kind === 'strip' ? int(m.maxStrips, 1, 16384, 64) : int(m.maxStrips, 1, SIM_MAX, 64);
    const steps = kind === 'strip' ? int(m.steps, 2, MAX_STEPS, 64) : 1;
    const lanes = kind === 'strip' ? int(m.lanes, 3, MAX_LANES, 9) : 1;
    vertices += meshVertices(kind, maxStrips, steps, lanes);
    let count: number | string | undefined = m.count;
    if (typeof count === 'string') {
      const control = controls.find((c) => c.key === count);
      if (!control || (control.kind !== 'slider' && control.kind !== 'toggle')) bad(`${where}: count "${count}" must name a slider or toggle`);
    } else if (count !== undefined && !isNum(count)) {
      bad(`${where}: count must be a number or a control key`);
      count = undefined;
    }
    const mat = isObject(m.material) ? m.material : {};
    refOk(`${where}.material.albedo`, mat.albedo, isVec3);
    refOk(`${where}.material.coatingColor`, mat.coatingColor, isVec3);
    for (const k of ['metallic', 'roughness', 'clearcoat', 'glow', 'finishAmount', 'lightReach']) refOk(`${where}.material.${k}`, mat[k], isNum);
    let finish: MaterialFinish | string | undefined;
    if (typeof mat.finish === 'string' && mat.finish) {
      if ((FINISH_PRESETS as readonly string[]).includes(mat.finish)) finish = mat.finish;
      else bad(`${where}.material.finish must be finish settings or one of ${FINISH_PRESETS.join(', ')}`);
    } else if (isObject(mat.finish)) {
      finish = {};
      for (const [k, v] of Object.entries(mat.finish)) {
        if (k === 'microPattern') {
          if (MICRO_PATTERNS.includes(v as string)) finish.microPattern = v as MaterialFinish['microPattern'];
          else bad(`${where}.material.finish.microPattern must be one of ${MICRO_PATTERNS.join(', ')}`);
        } else if (k === 'growthMode') {
          if (GROWTH_MODES.includes(v as string)) finish.growthMode = v as MaterialFinish['growthMode'];
          else bad(`${where}.material.finish.growthMode must be one of ${GROWTH_MODES.join(', ')}`);
        } else if (FINISH_COLORS.includes(k) && isVec3(v)) {
          (finish as Record<string, unknown>)[k] = (v as number[]).map((c) => Math.min(4, Math.max(0, c)));
        } else if (FINISH_NUMBERS[k] && isNum(v)) {
          (finish as Record<string, number>)[k] = Math.min(FINISH_NUMBERS[k][1], Math.max(FINISH_NUMBERS[k][0], v as number));
        } else bad(`${where}.material.finish.${k} is not a finish setting`);
      }
    }
    return [{
      name: typeof m.name === 'string' && m.name ? m.name.slice(0, 40) : `Mesh ${i + 1}`,
      kind, maxStrips, steps, lanes, count,
      ...(kind === 'sdf' ? { extent: isNum(m.extent) ? Math.min(6, Math.max(0.2, m.extent)) : 1.25 } : {}),
      castsShadow: m.castsShadow !== false,
      ...(isNum(m.span) && m.span > 60 ? { span: Math.min(2000, m.span) } : {}),
      material: {
        albedo: mat.albedo, metallic: mat.metallic, roughness: mat.roughness, clearcoat: mat.clearcoat, glow: mat.glow,
        ...(finish ? { finish } : {}),
        ...(mat.finishAmount !== undefined ? { finishAmount: mat.finishAmount } : {}),
        ...(mat.coatingColor !== undefined ? { coatingColor: mat.coatingColor } : {}),
        ...(mat.lightReach !== undefined ? { lightReach: mat.lightReach } : {}),
      },
    }];
  });
  if (vertices > MAX_VERTICES) bad(`meshes hold ${vertices.toLocaleString('en-US')} vertices; the limit is ${MAX_VERTICES.toLocaleString('en-US')}`);

  let glass: GlassDecl | undefined;
  if (isObject(raw.glass)) {
    const g = raw.glass;
    refOk('glass.enabled', g.enabled, (v) => typeof v === 'boolean');
    refOk('glass.core', g.core, (v) => ['lattice', 'blobs', 'fold', 'still'].includes(v as string));
    for (const k of ['ior', 'dispersion', 'frost', 'rotation', 'evolution']) refOk(`glass.${k}`, g[k], isNum);
    glass = { enabled: g.enabled ?? true, core: g.core ?? 'lattice', backdrop: ['black', 'layer', 'space'].includes(g.backdrop) ? g.backdrop : 'black', ior: g.ior, dispersion: g.dispersion, frost: g.frost, rotation: g.rotation, evolution: g.evolution, detail: ['live', 'balanced', 'full'].includes(g.detail) ? g.detail : undefined };
  }
  const motion: MotionDecl = {};
  if (isObject(raw.motion)) {
    for (const k of ['speed', 'pressure', 'fracture', 'memory', 'regrowth'] as const) {
      refOk(`motion.${k}`, raw.motion[k], isNum);
      if (raw.motion[k] !== undefined) motion[k] = raw.motion[k];
    }
  }

  const looks: ApparitionLook[] = (Array.isArray(raw.looks) ? raw.looks : []).flatMap((l: unknown, i: number) => {
    if (!isObject(l) || !isObject(l.params)) {
      bad(`looks[${i}]: needs params`);
      return [];
    }
    const params = Object.fromEntries(Object.entries(l.params).filter(([k]) => keys.has(k)));
    return [{ id: String(l.id ?? `look-${i + 1}`).slice(0, 32), label: String(l.label ?? l.id ?? `Look ${i + 1}`).slice(0, 40), params }];
  });

  const stage: StageDecl = isObject(raw.stage) ? normalizeStage(raw.stage, bad, refOk) : {};
  const hasWorld = !!(stage.pelagic && ['mirrors', 'medusae', 'crystals', 'plants'].some(k => stage.pelagic?.[k] !== undefined));
  const hasSubsystem = !!(stage.matter || stage.lenses?.length || stage.cloth?.length || stage.surfaces?.length || stage.particles || stage.goo || stage.field || stage.inkPlate || stage.media?.length);
  if (!rawMeshes.length && !hasWorld && !hasSubsystem)
    bad('declares no meshes or Mercurial world');
  const capabilities: ApparitionCapability[] = (Array.isArray(raw.capabilities) ? raw.capabilities : []).flatMap((c: unknown) => {
    if (APPARITION_CAPABILITIES.includes(c as ApparitionCapability)) return [c as ApparitionCapability];
    bad(`capabilities: "${String(c)}" is not one of ${APPARITION_CAPABILITIES.join(', ')}`);
    return [];
  });

  if (issues.length) return { issues };
  return {
    issues,
    manifest: {
      schemaVersion: 1,
      id,
      label,
      author: typeof raw.author === 'string' ? raw.author.slice(0, 80) : '',
      description: typeof raw.description === 'string' ? raw.description.slice(0, 400) : '',
      category: typeof raw.category === 'string' && raw.category ? raw.category.slice(0, 32) : 'Custom',
      tags: Array.isArray(raw.tags) ? raw.tags.filter((t: unknown) => typeof t === 'string').slice(0, 12) : [],
      meshes, glass, motion, controls, looks, stage, capabilities,
      ...(raw.loop === 'exact' ? { loop: 'exact' as const } : {}),
      ...(signalCount ? { signals: normalizeSlots(raw.signals) } : {}),
    },
  };
}

function normalizeStage(
  s: Record<string, any>,
  bad: (m: string) => void,
  refOk: (where: string, v: unknown, check: (v: unknown) => boolean) => void,
): StageDecl {
  const out: StageDecl = {};
  if (isObject(s.camera)) {
    const c = s.camera;
    out.camera = {};
    const key = (v: unknown) => typeof v === 'string' && v.startsWith('$') && v.length > 1;
    for (const k of ['orbit', 'distance', 'height', 'lens', 'sensorWidth', 'roll', 'focus', 'fStop', 'orbitSpeed', 'dolly', 'dollyPeriod', 'drift'] as const) {
      if (isNum(c[k]) || isSigRef(c[k])) out.camera[k] = c[k] as number;
      else if (['distance', 'height', 'orbitSpeed', 'dolly', 'drift'].includes(k) && key(c[k])) { refOk(`camera.${k}`, c[k], isNum); out.camera[k] = c[k] as number; }
    }
    if (isVec3(c.target)) out.camera.target = c.target;
    else if (Array.isArray(c.target) && c.target.length === 3 && c.target.every((x: unknown) => isNum(x) || key(x))) {
      c.target.forEach((x: unknown, i: number) => refOk(`camera.target[${i}]`, x, isNum));
      out.camera.target = c.target as [number, number, number];
    }
  }
  if (isObject(s.environment)) {
    const e = s.environment;
    out.environment = {
      ...(e.kind === 'dusk' || e.kind === 'studio' || e.kind === 'physical-sky' || isEnvironmentRoom(e.kind) ? { kind: e.kind } : {}),
      ...(isNum(e.azimuth) ? { azimuth: e.azimuth } : {}),
      ...(isNum(e.elevation) ? { elevation: e.elevation } : {}),
      ...(isNum(e.sunIntensity) ? { sunIntensity: e.sunIntensity } : {}),
      ...(isNum(e.strips) ? { strips: e.strips } : {}),
      ...(isVec3(e.ambientSky) ? { ambientSky: e.ambientSky } : {}),
      ...(isVec3(e.ambientGround) ? { ambientGround: e.ambientGround } : {}),
      ...(isNum(e.ambientStrips) ? { ambientStrips: e.ambientStrips } : {}),
      ...(isNum(e.sunElevationDeg) || isSigRef(e.sunElevationDeg) || (typeof e.sunElevationDeg === 'string' && e.sunElevationDeg.startsWith('$')) ? { sunElevationDeg: e.sunElevationDeg } : {}),
      ...(isNum(e.sunAzimuthDeg) || isSigRef(e.sunAzimuthDeg) || (typeof e.sunAzimuthDeg === 'string' && e.sunAzimuthDeg.startsWith('$')) ? { sunAzimuthDeg: e.sunAzimuthDeg } : {}),
      ...(isNum(e.turbidity) || isSigRef(e.turbidity) || (typeof e.turbidity === 'string' && e.turbidity.startsWith('$')) ? { turbidity: e.turbidity } : {}),
      ...(isNum(e.ozone) || isSigRef(e.ozone) || (typeof e.ozone === 'string' && e.ozone.startsWith('$')) ? { ozone: e.ozone } : {}),
      ...(isNum(e.groundAlbedo) || isSigRef(e.groundAlbedo) || (typeof e.groundAlbedo === 'string' && e.groundAlbedo.startsWith('$')) ? { groundAlbedo: e.groundAlbedo } : {}),
      ...(isNum(e.eclipse) || isSigRef(e.eclipse) || (typeof e.eclipse === 'string' && e.eclipse.startsWith('$')) ? { eclipse: e.eclipse } : {}),
      ...(isNum(e.cloudCover) || isSigRef(e.cloudCover) || (typeof e.cloudCover === 'string' && e.cloudCover.startsWith('$')) ? { cloudCover: e.cloudCover } : {}),
      ...(isNum(e.intensity) || isSigRef(e.intensity) || (typeof e.intensity === 'string' && e.intensity.startsWith('$')) ? { intensity: e.intensity } : {}),
      ...(isVec3(e.skyTint) ? { skyTint: e.skyTint } : {}),
    };
  }
  if (isObject(s.skydome) && typeof s.skydome.mode === 'string' && (SKYDOME_MODES as readonly string[]).includes(s.skydome.mode)) {
    const sk = s.skydome;
    for (const k of ['intensity', 'speed', 'rotation', 'scale']) refOk(`stage.skydome.${k}`, sk[k], isNum);
    for (const k of ['colorA', 'colorB', 'colorC']) refOk(`stage.skydome.${k}`, sk[k], isVec3);
    out.skydome = {
      mode: sk.mode as SkydomeMode,
      ...(sk.intensity !== undefined ? { intensity: sk.intensity } : {}),
      ...(sk.speed !== undefined ? { speed: sk.speed } : {}),
      ...(sk.rotation !== undefined ? { rotation: sk.rotation } : {}),
      ...(sk.scale !== undefined ? { scale: sk.scale } : {}),
      ...(sk.colorA !== undefined ? { colorA: sk.colorA } : {}),
      ...(sk.colorB !== undefined ? { colorB: sk.colorB } : {}),
      ...(sk.colorC !== undefined ? { colorC: sk.colorC } : {}),
    };
  }
  if (Array.isArray(s.lights)) {
    out.lights = s.lights.slice(0, 12).flatMap((l: unknown, i: number) => {
      if (!isObject(l) || !isVec3(l.position)) {
        bad(`stage.lights[${i}]: needs a position [x, y, z]`);
        return [];
      }
      return [{
        position: l.position,
        target: isVec3(l.target) ? l.target : undefined,
        color: isVec3(l.color) ? l.color : undefined,
        intensity: l.intensity,
        angle: isNum(l.angle) ? l.angle : undefined,
        ...(isNum(l.gobo) ? { gobo: l.gobo } : {}),
        ...(isNum(l.goboScale) ? { goboScale: l.goboScale } : {}),
        ...(isNum(l.softness) ? { softness: l.softness } : {}),
        ...(typeof l.shadow === 'boolean' ? { shadow: l.shadow } : {}),
        ...(isNum(l.kelvin) ? { kelvin: l.kelvin } : {}),
        ...(typeof l.gel === 'string' && l.gel ? { gel: l.gel } : {}),
        ...(typeof l.iesProfile === 'string' && l.iesProfile ? { iesProfile: l.iesProfile } : {}),
        ...(isNum(l.frost) ? { frost: l.frost } : {}),
        ...(isNum(l.iris) ? { iris: l.iris } : {}),
        ...(Array.isArray(l.barnDoors) && l.barnDoors.length >= 4 && l.barnDoors.slice(0, 4).every(isNum)
          ? { barnDoors: l.barnDoors.slice(0, 4) as [number, number, number, number] } : {}),
        ...(typeof l.procGobo === 'string' && l.procGobo ? { procGobo: l.procGobo } : {}),
        ...(isNum(l.goboSpeed) ? { goboSpeed: l.goboSpeed } : {}),
        ...(isNum(l.goboBlur) ? { goboBlur: l.goboBlur } : {}),
        ...(isNum(l.goboAmount) ? { goboAmount: l.goboAmount } : {}),
        ...(isObject(l.lamp) && isNum(l.lamp.radius) && isNum(l.lamp.glow)
          ? { lamp: { radius: Math.min(0.5, Math.max(0.002, l.lamp.radius)), glow: Math.min(400, Math.max(0, l.lamp.glow)) } } : {}),
      }];
    });
  }
  if (Array.isArray(s.areaLights)) {
    out.areaLights = s.areaLights.slice(0, 8).filter((a: unknown) => isObject(a) && isVec3(a.position)) as AreaLightDecl[];
  }
  if (isObject(s.fur)) out.fur = s.fur;
  if (isObject(s.painterlySplats)) out.painterlySplats = s.painterlySplats;
  if (isObject(s.fog) && (isNum(s.fog.density) || isSigRef(s.fog.density))) {
    out.fog = { density: s.fog.density as number };
    if (isNum(s.fog.mist) && s.fog.mist > 0) out.fog.mist = Math.min(1, s.fog.mist);
    if (isNum(s.fog.far)) out.fog.far = Math.min(200, Math.max(4, s.fog.far));
    else if (typeof s.fog.far === 'string' && s.fog.far.startsWith('$')) { refOk('fog.far', s.fog.far, isNum); out.fog.far = s.fog.far as unknown as number; }
    if (isNum(s.fog.scale)) out.fog.scale = Math.min(40, Math.max(0, s.fog.scale));
    else if (typeof s.fog.scale === 'string' && s.fog.scale.startsWith('$')) { refOk('fog.scale', s.fog.scale, isNum); out.fog.scale = s.fog.scale as unknown as number; }
    if (isNum(s.fog.ambient)) out.fog.ambient = Math.min(1, Math.max(0, s.fog.ambient));
    if (isNum(s.fog.falloff)) out.fog.falloff = Math.min(4, Math.max(0, s.fog.falloff));
    if (Array.isArray(s.fog.albedo) && s.fog.albedo.length === 3 && s.fog.albedo.every(isNum)) out.fog.albedo = s.fog.albedo.map((x: number) => Math.min(1, Math.max(0, x))) as [number, number, number];
  }
  if (isObject(s.optics)) {
    const o = s.optics;
    out.optics = {
      bloom: isNum(o.bloom) || isSigRef(o.bloom) ? (o.bloom as number) : undefined,
      exposure: isNum(o.exposure) || isSigRef(o.exposure) ? (o.exposure as number) : undefined,
      ...(typeof o.taa === 'boolean' ? { taa: o.taa } : {}),
      ...(o.mirrorRoom === true ? { mirrorRoom: true } : {}),
      ...(['off', 'mirror', 'water'].includes(o.mirrorFloor) ? { mirrorFloor: o.mirrorFloor } : {}),
      ...(typeof o.mirrorCeiling === 'boolean' ? { mirrorCeiling: o.mirrorCeiling } : {}),
      ...(['scene', 'color', 'none'].includes(o.background) ? { background: o.background } : {}),
      ...(isVec3(o.backgroundColor) ? { backgroundColor: o.backgroundColor } : {}),
      ...Object.fromEntries((['mirrorLow', 'mirrorHigh', 'mirrorWaves', 'mirrorOrders'] as const).filter((k) => isNum(o[k])).map((k) => [k, o[k]])),
      ...(isNum(o.ssr) ? { ssr: o.ssr } : typeof o.ssr === 'string' && o.ssr.startsWith('$') ? (refOk('optics.ssr', o.ssr, isNum), { ssr: o.ssr as unknown as number }) : {}),
      ...(isNum(o.streak) ? { streak: o.streak } : {}),
      ...(isNum(o.dispersion) ? { dispersion: o.dispersion } : {}),
      ...(isNum(o.vignette) ? { vignette: o.vignette } : {}),
      ...(isNum(o.shutter) ? { shutter: o.shutter } : {}),
      ...(isNum(o.maxCoc) ? { maxCoc: o.maxCoc } : {}),
      ...(typeof o.cinematic === 'boolean' ? { cinematic: o.cinematic } : {}),
      ...(isNum(o.grain) ? { grain: o.grain } : {}),
      ...(['punchy', 'base', 'soft'].includes(o.tone) ? { tone: o.tone } : {}),
      ...(['auto', 'full', 'floor', 'off'].includes(o.caustics) ? { caustics: o.caustics } : {}),
      ...(isNum(o.causticStrength) ? { causticStrength: o.causticStrength } : {}),
      ...(isNum(o.halation) || isSigRef(o.halation) || (typeof o.halation === 'string' && o.halation.startsWith('$')) ? { halation: o.halation } : {}),
      ...(isNum(o.starburst) || isSigRef(o.starburst) || (typeof o.starburst === 'string' && o.starburst.startsWith('$')) ? { starburst: o.starburst } : {}),
      ...(isNum(o.catsEye) || isSigRef(o.catsEye) || (typeof o.catsEye === 'string' && o.catsEye.startsWith('$')) ? { catsEye: o.catsEye } : {}),
      ...(isNum(o.denoise) || isSigRef(o.denoise) || (typeof o.denoise === 'string' && o.denoise.startsWith('$')) ? { denoise: o.denoise } : {}),
      ...(isNum(o.sssss) || isSigRef(o.sssss) || (typeof o.sssss === 'string' && o.sssss.startsWith('$')) || isObject(o.sssss) ? { sssss: o.sssss } : {}),
      ...(isObject(o.hrc) ? { hrc: o.hrc } : {}),
      ...(isObject(o.nrc) ? { nrc: o.nrc } : {}),
      ...(typeof o.medium === 'string' || isObject(o.medium) ? { medium: o.medium } : {}),
    };
  }
  for (const key of ['smoke','pelagic','school','plankton','thermocline'] as const) {
    const data = s[key];
    if (!isObject(data)) continue;
    const fields: Record<string, Ref<number>> = {};
    for (const [name, v] of Object.entries(data)) {
      if (isNum(v) || (typeof v === 'string' && v.startsWith('$'))) fields[name] = v;
      else if (isSigRef(v)) fields[name] = v as unknown as Ref<number>;
    }
    out[key] = fields;
  }
  if (out.smoke && isVec3(s.smoke?.smokeTint)) out.smoke.smokeTint = s.smoke.smokeTint;
  if (isObject(s.worldLook)) {
    const keys = ['finish', 'finishAmount', 'coatingColor', 'lightReach', 'taa', 'renderScale', 'reflections', 'caustics', 'causticStrength'];
    out.worldLook = Object.fromEntries(keys.filter(k => k in s.worldLook).map(k => [k, s.worldLook[k]]));
  }
  if (Array.isArray(s.cloth)) {
    out.cloth = s.cloth.slice(0, 3).flatMap((c: unknown, i: number) => {
      if (!isObject(c) || !isVec3(c.position)) {
        bad(`stage.cloth[${i}]: needs a position [x, y, z]`);
        return [];
      }
      refOk(`stage.cloth[${i}].stretch`, c.stretch, isNum);
      refOk(`stage.cloth[${i}].bend`, c.bend, isNum);
      const pin = c.pin === 'corners' || c.pin === 'none' ? c.pin : 'top';
      const spheres = Array.isArray(c.spheres)
        ? c.spheres.slice(0, 4).filter((sp: unknown): sp is [number, number, number, number] =>
            Array.isArray(sp) && sp.length >= 4 && sp.slice(0, 4).every(isNum))
        : undefined;
      let material: ClothDecl['material'];
      if (isObject(c.material)) {
        refOk(`stage.cloth[${i}].material.albedo`, c.material.albedo, isVec3);
        refOk(`stage.cloth[${i}].material.roughness`, c.material.roughness, isNum);
        refOk(`stage.cloth[${i}].material.metallic`, c.material.metallic, isNum);
        refOk(`stage.cloth[${i}].material.sss`, c.material.sss, isNum);
        refOk(`stage.cloth[${i}].material.finishAmount`, c.material.finishAmount, isNum);
        material = {
          albedo: c.material.albedo,
          roughness: c.material.roughness,
          metallic: c.material.metallic,
          sss: c.material.sss,
          ...(typeof c.material.finish === 'string' && c.material.finish ? { finish: c.material.finish } : {}),
          ...(c.material.finishAmount !== undefined ? { finishAmount: c.material.finishAmount } : {}),
        };
      }
      return [{
        position: c.position,
        size: Array.isArray(c.size) && c.size.length >= 2 && isNum(c.size[0]) && isNum(c.size[1]) ? [c.size[0], c.size[1]] : undefined,
        cols: isNum(c.cols) ? c.cols : undefined,
        rows: isNum(c.rows) ? c.rows : undefined,
        pin,
        ...(c.lay === 'flat' ? { lay: 'flat' } : {}),
        wind: isVec3(c.wind) ? c.wind : undefined,
        stretch: c.stretch,
        bend: c.bend,
        ...(spheres?.length ? { spheres } : {}),
        material,
      } as ClothDecl];
    });
  }
  if (isObject(s.matter)) {
    const m = s.matter;
    const preset = ['morph-glass', 'gold-pour', 'viscous-ink', 'gold-over-glass', 'gyroid-glass'].includes(m.preset)
      ? m.preset
      : 'morph-glass';
    for (const k of ['viscosity', 'pour', 'morphSpeed', 'ior', 'dispersion', 'frost', 'size', 'deform', 'goo', 'twist', 'clarity', 'tintAmount']) {
      refOk(`stage.matter.${k}`, m[k], isNum);
    }
    refOk('stage.matter.tint', m.tint, isVec3);
    refOk('stage.matter.liquidColour', m.liquidColour, isVec3);
    const flow: MatterDecl['flow'] = {};
    if (isObject(m.flow)) {
      for (const [key] of POUR_SETTINGS) {
        refOk(`stage.matter.flow.${key}`, m.flow[key], isNum);
        if (m.flow[key] !== undefined) flow[key] = m.flow[key];
      }
    }
    out.matter = {
      ...(isObject(m.flow) && !['morph-glass', 'gyroid-glass'].includes(preset)
        ? { flow, stageCollision: m.stageCollision !== false, liquidSurface: m.liquidSurface === true } : {}),
      preset,
      ...(['auto', 'gold', 'ink', 'jelly'].includes(m.material) ? { material: m.material } : {}),
      ...(['ink', 'water', 'lava', 'chocolate', 'mercury'].includes(m.style) ? { style: m.style } : {}),
      ...(m.viscosity !== undefined ? { viscosity: m.viscosity } : {}),
      ...(m.pour !== undefined ? { pour: m.pour } : {}),
      ...(m.morphSpeed !== undefined ? { morphSpeed: m.morphSpeed } : {}),
      ...(m.ior !== undefined ? { ior: m.ior } : {}),
      ...(m.dispersion !== undefined ? { dispersion: m.dispersion } : {}),
      ...(m.frost !== undefined ? { frost: m.frost } : {}),
      ...(m.size !== undefined ? { size: m.size } : {}),
      ...(m.deform !== undefined ? { deform: m.deform } : {}),
      ...(m.goo !== undefined ? { goo: m.goo } : {}),
      ...(m.twist !== undefined ? { twist: m.twist } : {}),
      ...(m.clarity !== undefined ? { clarity: m.clarity } : {}),
      ...(m.tint !== undefined ? { tint: m.tint } : {}),
      ...(m.tintAmount !== undefined ? { tintAmount: m.tintAmount } : {}),
      ...(m.liquidColour !== undefined ? { liquidColour: m.liquidColour } : {}),
      ...(['black', 'layer', 'space', 'room'].includes(m.backdrop) ? { backdrop: m.backdrop } : {}),
      ...(typeof m.floor === 'boolean' ? { floor: m.floor } : {}),
    };
  }
  if (Array.isArray(s.lenses)) {
    const LENS_STYLES = ['biconvex', 'concave', 'toric', 'prism', 'droplet', 'pill', 'eye'];
    out.lenses = s.lenses.slice(0, 7).flatMap((raw: unknown, i: number) => {
      if (!isObject(raw)) {
        bad(`stage.lenses[${i}]: must be an object`);
        return [];
      }
      for (const k of ['radius', 'thickness', 'warp', 'warpFreq', 'warpSpeed', 'erode', 'spin', 'twist', 'goo', 'drift', 'ior', 'dispersion', 'frost', 'tintAmount', 'turn', 'pitch', 'roll', 'scale']) {
        refOk(`stage.lenses[${i}].${k}`, raw[k], isNum);
      }
      refOk(`stage.lenses[${i}].tint`, raw.tint, isVec3);
      const posValid = Array.isArray(raw.position) && raw.position.length === 3;
      if (posValid) (raw.position as unknown[]).forEach((v, k) => refOk(`stage.lenses[${i}].position[${k}]`, v, isNum));
      return [{
        ...(typeof raw.style === 'string' && LENS_STYLES.includes(raw.style) ? { style: raw.style as LensDecl['style'] } : {}),
        ...(raw.radius !== undefined ? { radius: raw.radius } : {}),
        ...(raw.thickness !== undefined ? { thickness: raw.thickness } : {}),
        ...(raw.warp !== undefined ? { warp: raw.warp } : {}),
        ...(raw.warpFreq !== undefined ? { warpFreq: raw.warpFreq } : {}),
        ...(raw.warpSpeed !== undefined ? { warpSpeed: raw.warpSpeed } : {}),
        ...(raw.erode !== undefined ? { erode: raw.erode } : {}),
        ...(raw.spin !== undefined ? { spin: raw.spin } : {}),
        ...(raw.twist !== undefined ? { twist: raw.twist } : {}),
        ...(raw.goo !== undefined ? { goo: raw.goo } : {}),
        ...(raw.drift !== undefined ? { drift: raw.drift } : {}),
        ...(raw.ior !== undefined ? { ior: raw.ior } : {}),
        ...(raw.dispersion !== undefined ? { dispersion: raw.dispersion } : {}),
        ...(raw.frost !== undefined ? { frost: raw.frost } : {}),
        ...(raw.tint !== undefined ? { tint: raw.tint } : {}),
        ...(raw.tintAmount !== undefined ? { tintAmount: raw.tintAmount } : {}),
        ...(['black', 'layer', 'space'].includes(String(raw.backdrop)) ? { backdrop: raw.backdrop as LensDecl['backdrop'] } : {}),
        ...(posValid ? { position: raw.position as [Ref<number>, Ref<number>, Ref<number>] } : {}),
        ...(raw.turn !== undefined ? { turn: raw.turn } : {}),
        ...(raw.pitch !== undefined ? { pitch: raw.pitch } : {}),
        ...(raw.roll !== undefined ? { roll: raw.roll } : {}),
        ...(raw.scale !== undefined ? { scale: raw.scale } : {}),
      } as LensDecl];
    });
  }
  if (Array.isArray(s.surfaces)) {
    out.surfaces = s.surfaces.slice(0, 8).flatMap((sf: unknown, i: number) => {
      if (!isObject(sf) || !isVec3(sf.position)) {
        bad(`stage.surfaces[${i}]: needs a position [x, y, z]`);
        return [];
      }
      refOk(`stage.surfaces[${i}].spin`, sf.spin, isNum);
      refOk(`stage.surfaces[${i}].enabled`, sf.enabled, (v: unknown) => typeof v === 'boolean');
      const shape = sf.shape === 'plane' || sf.shape === 'sphere' ? sf.shape : 'cube';
      let material: MeshMaterial | undefined;
      if (isObject(sf.material)) {
        const mat = sf.material;
        refOk(`stage.surfaces[${i}].material.albedo`, mat.albedo, isVec3);
        refOk(`stage.surfaces[${i}].material.coatingColor`, mat.coatingColor, isVec3);
        for (const k of ['metallic', 'roughness', 'clearcoat', 'glow', 'finishAmount', 'lightReach']) {
          refOk(`stage.surfaces[${i}].material.${k}`, mat[k], isNum);
        }
        material = {
          albedo: mat.albedo, metallic: mat.metallic, roughness: mat.roughness, clearcoat: mat.clearcoat, glow: mat.glow,
          ...(typeof mat.finish === 'string' && mat.finish ? { finish: mat.finish } : {}),
          ...(mat.finishAmount !== undefined ? { finishAmount: mat.finishAmount } : {}),
          ...(mat.coatingColor !== undefined ? { coatingColor: mat.coatingColor } : {}),
          ...(mat.lightReach !== undefined ? { lightReach: mat.lightReach } : {}),
        };
      }
      return [{
        shape,
        position: sf.position,
        ...(isVec3(sf.scale) ? { scale: sf.scale } : {}),
        ...(isVec3(sf.rotation) ? { rotation: sf.rotation } : {}),
        ...(sf.spin !== undefined ? { spin: sf.spin } : {}),
        ...(typeof sf.shadow === 'boolean' ? { shadow: sf.shadow } : {}),
        ...(sf.enabled !== undefined ? { enabled: sf.enabled } : {}),
        ...(material ? { material } : {}),
      }];
    });
  }
  if (isObject(s.field) || isObject(s.inkPlate)) {
    // Numbers, control refs ($key), short strings, and nests of them.
    const clean = (v: unknown, depth: number): unknown => {
      if (depth > 4) return undefined;
      if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
      if (typeof v === 'string') return v.length <= 64 ? v : undefined;
      if (typeof v === 'boolean' || v === null) return v;
      if (Array.isArray(v)) return v.slice(0, 64).map((x) => clean(x, depth + 1) ?? null);
      if (isObject(v)) return Object.fromEntries(Object.entries(v).slice(0, 80).map(([k, x]) => [k, clean(x, depth + 1)]).filter(([, x]) => x !== undefined));
      return undefined;
    };
    if (isObject(s.field)) out.field = clean(s.field, 0) as Record<string, unknown>;
    if (isObject(s.inkPlate) && typeof s.inkPlate.sceneId === 'string' && isInk(s.inkPlate.sceneId))
      out.inkPlate = clean(s.inkPlate, 0) as Record<string, unknown>;
  }
  if (isObject(s.post) && Array.isArray(s.post.passes)) {
    const passes = s.post.passes.slice(0, POST_PASSES).flatMap((pass: unknown, i: number) => {
      if (!isObject(pass) || !['feedback', 'warp', 'custom'].includes(pass.kind as string)) {
        bad(`stage.post.passes[${i}]: kind must be feedback, warp or custom`);
        return [];
      }
      const params = (Array.isArray(pass.params) ? pass.params : []).slice(0, 16);
      params.forEach((v: unknown, k: number) => refOk(`stage.post.passes[${i}].params[${k}]`, v, isNum));
      refOk(`stage.post.passes[${i}].mix`, pass.mix, isNum);
      const code = typeof pass.code === 'string' ? pass.code : '';
      if (code.length > 64 * 1024) bad(`stage.post.passes[${i}].code is over 64 KB`);
      return [{ kind: pass.kind as PostPass['kind'], params, ...(pass.mix !== undefined ? { mix: pass.mix } : {}), ...(code ? { code } : {}) }];
    });
    const picture = typeof s.post.picture === 'string' && s.post.picture.length <= 80 ? s.post.picture : undefined;
    if (passes.length) out.post = { passes, ...(picture ? { picture } : {}) };
  }
  if (Array.isArray(s.media)) {
    const media = s.media.slice(0, 4).flatMap((m: unknown, i: number) => {
      if (!isObject(m) || !['model', 'splat', 'svg', 'text'].includes(m.kind as string)) {
        bad(`stage.media[${i}]: kind must be model, splat, svg or text`);
        return [];
      }
      for (const k of [
        'scale', 'turn', 'spin', 'depth', 'glow', 'bevel', 'music', 'pitch', 'roll',
        'splatFxAmount', 'splatFxRate', 'splatFxShape', 'splatPointScale', 'splatFlow',
        'splatCurl', 'splatCurlScale', 'splatShardSize', 'splatShardSpin', 'splatRelight',
        'splatRoughness', 'splatSpecular', 'splatBakedGain', 'splatSubsurface', 'splatCoreAlpha',
        'modelDeformIntensity', 'modelDeformSpeed', 'modelDeformScale', 'modelDeformSpread',
        'modelRoughness', 'modelMetallic', 'modelGlow', 'modelParamA', 'modelParamB', 'modelGlitch',
      ]) refOk(`stage.media[${i}].${k}`, m[k], isNum);
      for (const ck of ['color', 'modelColor', 'modelRimColor', 'modelAuxColor']) refOk(`stage.media[${i}].${ck}`, m[ck], isVec3);
      const isRefNum = (v: unknown) => isNum(v) || (typeof v === 'string' && v.startsWith('$')) || isSigRef(v);
      const isRefCol = (v: unknown) => isVec3(v) || (typeof v === 'string' && v.startsWith('$')) || isSigRef(v);
      const pos = Array.isArray(m.position) && m.position.length === 3 ? m.position : [0, 0.9, 0];
      pos.forEach((v: unknown, k: number) => refOk(`stage.media[${i}].position[${k}]`, v, isNum));
      return [{
        kind: m.kind as MediaDecl['kind'], source: typeof m.source === 'string' ? m.source.slice(0, 512) : '',
        ...(typeof m.text === 'string' ? { text: m.text.slice(0, 200) } : {}),
        ...(typeof m.font === 'string' ? { font: m.font.slice(0, 40) } : {}),
        ...(isNum(m.weight) ? { weight: m.weight } : {}),
        ...(typeof m.material === 'string' ? { material: m.material.slice(0, 32) } : {}),
        ...(typeof m.bevelMaterial === 'string' ? { bevelMaterial: m.bevelMaterial.slice(0, 32) } : {}),
        ...(typeof m.sideMaterial === 'string' ? { sideMaterial: m.sideMaterial.slice(0, 32) } : {}),
        ...(isRefCol(m.color) ? { color: m.color } : {}),
        ...(isRefNum(m.glow) ? { glow: m.glow } : {}),
        ...(isRefNum(m.bevel) ? { bevel: m.bevel } : {}),
        ...(isRefNum(m.music) ? { music: m.music } : {}),
        ...(typeof m.splatFx === 'string' ? { splatFx: m.splatFx.slice(0, 24) } : {}),
        ...(typeof m.splatFxDrive === 'string' ? { splatFxDrive: m.splatFxDrive.slice(0, 16) } : {}),
        ...(isRefNum(m.splatFxAmount) ? { splatFxAmount: m.splatFxAmount } : {}),
        ...(isRefNum(m.splatFxRate) ? { splatFxRate: m.splatFxRate } : {}),
        ...(isRefNum(m.splatFxShape) ? { splatFxShape: m.splatFxShape } : {}),
        ...(typeof m.splatStyle === 'string' ? { splatStyle: m.splatStyle.slice(0, 24) } : {}),
        ...(isRefNum(m.splatPointScale) ? { splatPointScale: m.splatPointScale } : {}),
        ...(isRefNum(m.splatFlow) ? { splatFlow: m.splatFlow } : {}),
        ...(isRefNum(m.splatCurl) ? { splatCurl: m.splatCurl } : {}),
        ...(isRefNum(m.splatCurlScale) ? { splatCurlScale: m.splatCurlScale } : {}),
        ...(isRefNum(m.splatShardSize) ? { splatShardSize: m.splatShardSize } : {}),
        ...(isRefNum(m.splatShardSpin) ? { splatShardSpin: m.splatShardSpin } : {}),
        ...(isRefNum(m.splatRelight) ? { splatRelight: m.splatRelight } : {}),
        ...(isRefNum(m.splatRoughness) ? { splatRoughness: m.splatRoughness } : {}),
        ...(isRefNum(m.splatSpecular) ? { splatSpecular: m.splatSpecular } : {}),
        ...(isRefNum(m.splatBakedGain) ? { splatBakedGain: m.splatBakedGain } : {}),
        ...(isRefNum(m.splatSubsurface) ? { splatSubsurface: m.splatSubsurface } : {}),
        ...(isRefNum(m.splatCoreAlpha) ? { splatCoreAlpha: m.splatCoreAlpha } : {}),
        ...(typeof m.modelDeform === 'string' ? { modelDeform: m.modelDeform.slice(0, 24) } : {}),
        ...(isRefNum(m.modelDeformIntensity) ? { modelDeformIntensity: m.modelDeformIntensity } : {}),
        ...(isRefNum(m.modelDeformSpeed) ? { modelDeformSpeed: m.modelDeformSpeed } : {}),
        ...(isRefNum(m.modelDeformScale) ? { modelDeformScale: m.modelDeformScale } : {}),
        ...(isRefNum(m.modelDeformSpread) ? { modelDeformSpread: m.modelDeformSpread } : {}),
        ...(typeof m.modelDeformAxis === 'string' ? { modelDeformAxis: m.modelDeformAxis.slice(0, 8) } : {}),
        ...(typeof m.modelLook === 'string' ? { modelLook: m.modelLook.slice(0, 24) } : {}),
        ...(typeof m.modelFinish === 'string' ? { modelFinish: m.modelFinish.slice(0, 32) } : {}),
        ...(isRefCol(m.modelColor) ? { modelColor: m.modelColor } : {}),
        ...(isRefCol(m.modelRimColor) ? { modelRimColor: m.modelRimColor } : {}),
        ...(isRefCol(m.modelAuxColor) ? { modelAuxColor: m.modelAuxColor } : {}),
        ...(isRefNum(m.modelRoughness) ? { modelRoughness: m.modelRoughness } : {}),
        ...(isRefNum(m.modelMetallic) ? { modelMetallic: m.modelMetallic } : {}),
        ...(isRefNum(m.modelGlow) ? { modelGlow: m.modelGlow } : {}),
        ...(isRefNum(m.modelParamA) ? { modelParamA: m.modelParamA } : {}),
        ...(isRefNum(m.modelParamB) ? { modelParamB: m.modelParamB } : {}),
        ...(isRefNum(m.modelGlitch) ? { modelGlitch: m.modelGlitch } : {}),
        ...(isRefNum(m.pitch) ? { pitch: m.pitch } : {}),
        ...(isRefNum(m.roll) ? { roll: m.roll } : {}),
        position: pos as MediaDecl['position'], scale: m.scale ?? 1, turn: m.turn ?? 0, spin: m.spin ?? 0, depth: m.depth ?? 0.06,
      }];
    });
    if (media.length) out.media = media;
  }
  if (isObject(s.particles)) {
    const pt = s.particles;
    for (const k of ['count', 'size', 'flow']) refOk(`stage.particles.${k}`, pt[k], isNum);
    refOk('stage.particles.color', pt.color, isVec3);
    out.particles = {
      ...(pt.count !== undefined ? { count: pt.count } : {}),
      ...(isVec3(pt.center) ? { center: pt.center } : {}),
      ...(isVec3(pt.extent) ? { extent: pt.extent } : {}),
      ...(pt.size !== undefined ? { size: pt.size } : {}),
      ...(pt.color !== undefined ? { color: pt.color } : {}),
      ...(pt.flow !== undefined ? { flow: pt.flow } : {}),
    };
  }
  if (isObject(s.goo)) {
    const g = s.goo;
    const goo: GooDecl = {};
    for (const k of GOO_NUMBERS) {
      if (g[k] === undefined) continue;
      refOk(`stage.goo.${k}`, g[k], isNum);
      goo[k] = g[k];
    }
    for (const k of GOO_COLORS) {
      if (g[k] === undefined) continue;
      refOk(`stage.goo.${k}`, g[k], isVec3);
      goo[k] = g[k];
    }
    if (isVec3(g.center)) goo.center = g.center;
    if (typeof g.floor === 'boolean') goo.floor = g.floor;
    if (typeof g.finish === 'string') {
      if (GOO_FINISHES.includes(g.finish)) goo.finish = g.finish as GooDecl['finish'];
      else bad(`stage.goo.finish must be one of ${GOO_FINISHES.join(', ')}`);
    }
    if (typeof g.motion === 'string') {
      if (GOO_MOTIONS.includes(g.motion)) goo.motion = g.motion as GooDecl['motion'];
      else bad(`stage.goo.motion must be one of ${GOO_MOTIONS.join(', ')}`);
    }
    for (const [key, allowed] of [['background', GOO_BACKGROUNDS], ['centre', GOO_CENTRES], ['centreFinish', GOO_CENTRE_FINISHES]] as const) {
      const v = g[key];
      if (v === undefined) continue;
      if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) goo[key] = v as never;
      else bad(`stage.goo.${key} must be one of ${allowed.join(', ')}`);
    }
    if (isObject(g.layer)) {
      const hide = Array.isArray(g.layer.hide) ? g.layer.hide.filter((k): k is string => typeof k === 'string') : [];
      const labels = isObject(g.layer.labels)
        ? Object.fromEntries(Object.entries(g.layer.labels).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, String(v).slice(0, 40)]))
        : {};
      goo.layer = { ...(hide.length ? { hide } : {}), ...(Object.keys(labels).length ? { labels } : {}) };
    }
    out.goo = goo;
  }
  return out;
}

/** A media form: one of the person's own models, splats, SVGs, or a text. */
export interface MediaDecl {
  kind: 'model' | 'splat' | 'svg' | 'text';
  /** The project layer holding it (name or id). */
  source: string;
  text?: string;
  font?: string;
  weight?: number;
  /** Extruded 3D text / SVG surface options (creative3d.rs). */
  material?: string;
  bevelMaterial?: string;
  sideMaterial?: string;
  color?: Ref<[number, number, number]>;
  glow?: Ref<number>;
  bevel?: Ref<number>;
  music?: Ref<number>;
  /** Native Gaussian Splat FX & Look options (splat_fx.rs / splat_4d.rs). */
  splatFx?: string;
  splatFxDrive?: string;
  splatFxAmount?: Ref<number>;
  splatFxRate?: Ref<number>;
  splatFxShape?: Ref<number>;
  splatStyle?: string;
  splatPointScale?: Ref<number>;
  splatFlow?: Ref<number>;
  splatCurl?: Ref<number>;
  splatCurlScale?: Ref<number>;
  splatShardSize?: Ref<number>;
  splatShardSpin?: Ref<number>;
  splatRelight?: Ref<number>;
  splatRoughness?: Ref<number>;
  splatSpecular?: Ref<number>;
  splatBakedGain?: Ref<number>;
  splatSubsurface?: Ref<number>;
  splatCoreAlpha?: Ref<number>;
  /** Native 3D Model deformations, shader looks & PBR finish (model_deform.rs / layer.rs). */
  modelDeform?: string;
  modelDeformIntensity?: Ref<number>;
  modelDeformSpeed?: Ref<number>;
  modelDeformScale?: Ref<number>;
  modelDeformSpread?: Ref<number>;
  modelDeformAxis?: string;
  modelLook?: string;
  modelFinish?: string;
  modelColor?: Ref<[number, number, number]>;
  modelRimColor?: Ref<[number, number, number]>;
  modelAuxColor?: Ref<[number, number, number]>;
  modelRoughness?: Ref<number>;
  modelMetallic?: Ref<number>;
  modelGlow?: Ref<number>;
  modelParamA?: Ref<number>;
  modelParamB?: Ref<number>;
  modelGlitch?: Ref<number>;
  pitch?: Ref<number>;
  roll?: Ref<number>;
  position: [Ref<number>, Ref<number>, Ref<number>];
  scale: Ref<number>;
  turn: Ref<number>;
  spin: Ref<number>;
  depth: Ref<number>;
}

/** 2D passes a system's picture may run through. */
export const POST_PASSES = 6;
export interface PostPass {
  kind: 'feedback' | 'warp' | 'custom';
  params: Array<Ref<number>>;
  mix?: Ref<number>;
  code?: string;
}

/** Stage controls every bundle gets after its own (not kernel params). */
export const STAGE_CONTROL_KEYS = ['orbit', 'lens', 'focus', 'aperture', 'haze', 'bloom', 'exposure', 'cameraRoll'] as const;
const RESERVED_KEYS = new Set<string>(STAGE_CONTROL_KEYS);

/** Parse and check a bundle from its files' text. */
export function parseBundle(files: { manifest: string; mesh: string; field?: string; thumbnail?: string }): { bundle?: ApparitionBundle; issues: BundleIssue[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(files.manifest);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const at = /position (\d+)/.exec(message);
    let line = 0;
    let column = 0;
    if (at) {
      const before = files.manifest.slice(0, Number(at[1]));
      line = before.split('\n').length;
      column = before.length - before.lastIndexOf('\n');
    }
    return { issues: [{ file: 'manifest.json', line, column, message: `is not valid JSON: ${message}` }] };
  }
  const { manifest, issues } = validateManifest(raw);
  if (!files.mesh.trim()) issues.push({ file: 'mesh.wgsl', line: 0, column: 0, message: 'is missing or empty' });
  if (!manifest || issues.length) return { issues };
  return { bundle: { manifest, mesh: files.mesh, field: files.field ?? '', thumbnail: files.thumbnail }, issues };
}
