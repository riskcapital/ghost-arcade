/**
 * 3D Specter Creator: 3D-first visual Specter authoring engine that compiles
 * 1-to-1 into a genuine ApparitionGraph (`.apparition` bundle + live Metal GPU
 * render + Stage object + Apparition Node Studio round-trip).
 *
 * Supports:
 * - Multiple independent Optical Lenses (7 crown-glass cuts + 4D warp)
 * - 20 procedural 3D forms, Boolean SDF sculptures, 4M-particle GPU Particle Fields,
 *   Zero-G Goo, XPBD GPU Cloth, MLS-MPM Liquid Pours, Stage Surfaces, and direct
 *   3D Model / Gaussian Splat / SVG / 3D Text assets
 * - Real item-to-item spatial/physics interactions (Pass Through, Repel/Bend Around,
 *   Lock to Surface, Physics Collide, Particle Attract)
 * - Per-parameter Publish checkboxes (`layerControls` pin) for custom VJ decks
 * - Seeded Random Mode with per-item Lock toggles across 8 styles
 */
import type { StageLight, StageEnvironmentConfig, StageSkydomeConfig, StageSkydomeMode, Vec3 } from '../forge/stageLighting';
import { buildLightingPresetParams, createDefaultStageLight, stageEnvironmentOf, stageLightsOf } from '../forge/stageLighting';
import { kelvinToLinearRgb } from '../forge/colorScience';
import type { LightingRigId } from '../forge/lightingRigs';
import type { OpticalLensStyle } from '../forge/opticalLens';
import type { ApparitionGraph, GraphNode, ParamValue } from './studio/graph';
import { NODE_BY_TYPE, defaultValues } from './studio/nodes';
import { connect } from './studio/creative';
import { layoutGraph } from './studio/templates';
import { prng } from './studio/random';
import {
  makeLightPaintPreset,
  serializeLightPaintStrokes,
  strokeNeedsParticles,
  type LightPaintAnimMode,
  type LightPaintBrushStyle,
  type LightPaintPresetId,
  type LightPaintStroke3D,
} from './lightPaint3d';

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
  | 'attractor'
  | 'monolithArray'
  | 'blockGrid'
  | 'blockPassage'
  | 'catenary'
  | 'needles'
  | 'faultSlabs'
  | 'splitLattice'
  | 'blockRing'
  | 'phasePod'
  | 'phaseCells'
  | 'phaseCity'
  | 'fractal3d'
  | 'terrainOcean'
  | 'organicGrowth'
  | 'seaAnemone';

export type CreatorMotionType =
  | 'none'
  | 'curl'
  | 'twist'
  | 'standingWave'
  | 'radialWave'
  | 'vortex'
  | 'shatter'
  | 'kickBurst';

export type CreatorMaterialPreset =
  | 'velvet'
  | 'silk'
  | 'satin'
  | 'wool'
  | 'felt'
  | 'denim'
  | 'cotton'
  | 'linen'
  | 'marschnerHair'
  | 'chrome'
  | 'gold'
  | 'porcelain'
  | 'obsidian'
  | 'oilslick'
  | 'pearl'
  | 'copper'
  | 'diffraction'
  | 'glitter'
  | 'kintsugi'
  | 'patina'
  | 'frostCrystal'
  | 'neon';

export type CreatorAudioDrive = 'none' | 'bass' | 'mid' | 'high' | 'level';

export type CreatorInteractionMode = 'pass' | 'repel' | 'surface' | 'collide' | 'attract';

export type CreatorArtMedium =
  | 'none'
  | 'signal-ink'
  | 'ink'
  | 'charcoal'
  | 'scratchboard'
  | 'manga'
  | 'sumi-e'
  | 'pastel'
  | 'architect'
  | 'oil'
  | 'watercolor'
  | 'cel'
  | 'risograph'
  | 'woodblock'
  | 'stained-glass'
  | 'claymation'
  | 'cyanotype'
  | 'holo-scan'
  | 'xray'
  | 'chrono-smear'
  | 'thermal';

export type CreatorWorldKind =
  | 'ink:forge-signal-pass'
  | 'ink:forge-black-rain'
  | 'ink:forge-last-market'
  | 'ink:forge-umbra-basin'
  | 'ink:forge-null-summit'
  | 'ink:forge-vesper-divide'
  | 'ink:forge-stone-choir'
  | 'ink:forge-heliograph'
  | 'ink:forge-hanging-sea'
  | 'ink:forge-second-skin'
  | 'mercurial:ocean'
  | 'mercurial:space'
  | 'v3:v3-soft-signal'
  | 'v3:eternalBloom'
  | 'v3:lumenFlora'
  | 'v3:v3-glasswing'
  | 'v3:v3-red-crossing'
  | 'v3:v3-sun-eater';

export type CreatorWorldBackdropMode =
  | 'studio'
  | 'mercurial:ocean'
  | 'mercurial:space'
  | 'ink:forge-signal-pass'
  | 'ink:forge-black-rain'
  | 'ink:forge-last-market'
  | 'ink:forge-umbra-basin'
  | 'ink:forge-null-summit'
  | 'ink:forge-vesper-divide'
  | 'ink:forge-stone-choir'
  | 'ink:forge-heliograph'
  | 'ink:forge-hanging-sea'
  | 'ink:forge-second-skin';

export interface CreatorWorldConfig {
  mode: CreatorWorldBackdropMode;
  /** Hide 3D scene items to view/edit the World standalone. */
  soloWorld: boolean;
  // Shared motion
  travel: number;
  // Ocean / Deep Space (Mercurial) controls
  turbulence: number;
  species: number;
  medusae: number;
  plants: number;
  fusion: number;
  hue: number;
  spectrum: number;
  electric: number;
  water: number;
  coating: CreatorMaterialPreset;
  // Illustrated Ink World controls
  zoom: number;
  cameraRoll: number;
  weather: number;
  wind: number;
  fog: number;
  disc: number;
  beams: number;
  flight: number;
  warp: number;
  contrast: number;
  bleed: number;
  grain: number;
  line: number;
  inkColor: [number, number, number];
  paperColor: [number, number, number];
  accentColor: [number, number, number];
}

export interface CreatorFurConfig {
  mode: 'strands' | 'shells';
  plume: boolean;
  length: number;
  density: number;
  thickness: number;
  taper: number;
  clump: number;
  stiffness: number;
  gravity: number;
  curl: number;
  windStrength: number;
  windFreq: number;
  rootColor: [number, number, number];
  tipColor: [number, number, number];
  roughness: number;
  shift: number;
  /** Bioluminescent traveling wave intensity along GPU hair strands (0 = off, 0.1..4 = glowing waves). */
  glowWave?: number;
  /** Traveling wave speed (-6..6, loop-exact). */
  glowSpeed?: number;
  /** Spatial frequency of ripples along strand length (0.5..10). */
  glowFreq?: number;
  /** sRGB 0..255 traveling wave emission color. */
  glowColor?: [number, number, number];
}

export interface CreatorArtConfig {
  strokeScale: number;
  relief: number;
  inkWeight: number;
  paperGrain: number;
  boilFps: number;
  pigment: number;
  painterlySplats: boolean;
  splatCount: number;
  splatSize: number;
}

export type CreatorRandomStyle =
  | 'wild'
  | 'fractal'
  | 'landscape'
  | 'botanical'
  | 'illustrative'
  | 'architecture'
  | 'lenses'
  | 'sculpture'
  | 'prism-lab'
  | 'swarm'
  | 'liquid-goo'
  | 'physics-sdf'
  | 'editorial';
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
  /** Per-parameter Publish checkboxes: keys checked here become live sliders/colors on the final Specter. */
  published?: Record<string, boolean>;
  /** How this item interacts physically/spatially with another item (or the stage). */
  interaction?: CreatorInteractionMode;
  /** Target item id for Repel / Lock-to-Surface / Attract interactions (empty = auto-pick first lens/orb). */
  interactionTargetId?: string;
  /** Strength / reach of the interaction (0.1..2.0). */
  interactionStrength?: number;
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
  /** Grow Astra's GPU Strand Hair / Fur directly off this form. */
  furCoat?: boolean;
  /** Optional sub-preset for frontier generators (fractal3d, terrainOcean, organicGrowth). */
  preset?: string;
  /** Optional node-specific parameters forwarded directly into the compiled generator node. */
  extraParams?: Record<string, ParamValue>;
}

export interface CreatorSdfItem extends CreatorItemBase {
  kind: 'sdf';
  sdfKind: 'sphere' | 'torus' | 'box' | 'pillars' | 'gyroid';
  radius: number;
  warpKind: 'none' | 'twist' | 'kaleidoscope' | 'curl' | 'ripple' | 'mirror';
  warpAmount: number;
  outputMode: 'surface' | 'scatter';
  detail: '48' | '64';
  material: CreatorMaterialPreset;
  color: [number, number, number];
  glow: number;
  furCoat?: boolean;
}

export interface CreatorParticlesItem extends CreatorItemBase {
  kind: 'particles';
  engine: 'swarm' | 'field';
  count: number;
  spread: number;
  size: number;
  flow: number;
  color: [number, number, number];
  /** Particle Field options (when engine === 'field'). */
  emitterShape?: 'knot' | 'ball' | 'ring' | 'gyroid' | 'cloud' | 'shell' | 'funnel';
  forceMode?: 'flow' | 'swirl' | 'flock' | 'fluid' | 'gravity' | 'atoms';
  renderMode?: 'grains' | 'spheres' | 'wires' | 'connectors' | 'puffs';
  /** Apply Hair filaments, Woven Fabric sheen, Mirror, or Glass directly to the particle cloud. */
  particleCoat?: 'standard' | 'hair' | 'fabric' | 'mirror' | 'glass';
}

export interface CreatorGooItem extends CreatorItemBase {
  kind: 'goo';
  finish: 'milk' | 'gloss' | 'chrome' | 'iridescent' | 'glass' | 'glow';
  motion: 'cloud' | 'vortex' | 'tendrils';
  count: number;
  spread: number;
  swirl: number;
  colorA: [number, number, number];
  colorB: [number, number, number];
  centre: 'none' | 'sphere' | 'mirrorBall' | 'crystal' | 'knot' | 'gyroid' | 'star';
}

export interface CreatorClothItem extends CreatorItemBase {
  kind: 'cloth';
  pin: 'top' | 'corners' | 'none';
  lay?: 'hang' | 'flat';
  width?: number;
  drop?: number;
  wind: number;
  windZ?: number;
  stretch: number;
  bend: number;
  roughness?: number;
  metallic?: number;
  sss?: number;
  color: [number, number, number];
  finish: string;
}

export interface CreatorLiquidItem extends CreatorItemBase {
  kind: 'liquid';
  preset: 'gold-pour' | 'viscous-ink' | 'gold-over-glass' | 'morph-glass';
  style: 'ink' | 'water' | 'lava' | 'chocolate' | 'mercury';
  viscosity: number;
  pour: number;
  stageCollision: boolean;
  liquidSurface: boolean;
  color: [number, number, number];
}

export interface CreatorSurfaceItem extends CreatorItemBase {
  kind: 'surface';
  shape: 'plane' | 'cube' | 'sphere';
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  spin: number;
  color: [number, number, number];
  metallic: number;
  roughness: number;
  glow: number;
  /** Apply any Fabric (velvet/silk/wool/felt/denim/cotton/linen) or Marschner Hair directly to spheres/plinths/floors. */
  material?: CreatorMaterialPreset | 'custom';
  /** Grow Astra's GPU Strand Hair / Fur directly off this sphere/surface. */
  furCoat?: boolean;
}

export type CreatorSplatFx = 'none' | 'shatter' | 'dust' | 'explode' | 'slice' | 'melt' | 'vortex' | 'pulse' | 'magnet';
export type CreatorSplatFxDrive = 'manual' | 'lfo' | 'loop' | 'beat' | 'audio';
export type CreatorSplatStyle = 'splats' | 'points' | 'spheres' | 'billboards' | 'cubes';
export type CreatorTextAnim = 'none' | 'turntable' | 'wave' | 'twist' | 'curl' | 'vortex' | 'shatter' | 'kickBurst';

export type CreatorModelLook =
  | 'source'
  | 'standard'
  | 'wireframe'
  | 'glass'
  | 'chrome'
  | 'hologram'
  | 'lava'
  | 'ice'
  | 'neon'
  | 'xray'
  | 'toon'
  | 'matcap'
  | 'fresnel'
  | 'dissolve'
  | 'glitch'
  | 'normal'
  | 'depth';

export const CREATOR_MODEL_LOOK_OPTIONS: ReadonlyArray<{ value: CreatorModelLook; label: string }> = [
  { value: 'source', label: 'Original Model Textures' },
  { value: 'standard', label: 'Custom PBR Material' },
  { value: 'wireframe', label: 'Wireframe Mesh' },
  { value: 'chrome', label: 'Mirror Chrome' },
  { value: 'glass', label: 'Refractive Glass' },
  { value: 'hologram', label: 'Hologram Scanlines' },
  { value: 'lava', label: 'Molten Lava Cracks' },
  { value: 'ice', label: 'Frozen Ice Frost' },
  { value: 'neon', label: 'Neon Glow' },
  { value: 'xray', label: 'X-Ray Ghost' },
  { value: 'toon', label: 'Toon Cel Shader' },
  { value: 'matcap', label: 'Studio MatCap' },
  { value: 'fresnel', label: 'Fresnel Rim Energy' },
  { value: 'dissolve', label: 'Burning Dissolve' },
  { value: 'glitch', label: 'Digital Glitch' },
  { value: 'normal', label: 'Rainbow Normals' },
  { value: 'depth', label: 'Depth Map' },
];

export interface CreatorMediaItem extends CreatorItemBase {
  kind: 'media';
  mediaKind: 'model' | 'splat' | 'svg' | 'text';
  source: string;
  text: string;
  spin: number;
  scatter: boolean;
  scatterLayout: 'sphere' | 'ring' | 'spiral' | 'wave';
  // ── 3D Text options (fonts, materials/textures, extrusion, animations) ──
  font?: string;
  fontWeight?: number;
  textStyle?: 'extrude' | 'sculpt';
  textLook?: string;
  bevelLook?: string;
  sideLook?: string;
  material?: CreatorMaterialPreset;
  color?: [number, number, number];
  glow?: number;
  depth?: number;
  bevel?: number;
  textAnim?: CreatorTextAnim;
  textAnimAmount?: number;
  audioBreath?: number;
  // ── Splat FX & Look options (matches native GhostForge splat_fx.rs / splat_4d.rs) ──
  splatFx?: CreatorSplatFx;
  splatFxDrive?: CreatorSplatFxDrive;
  splatFxAmount?: number;
  splatFxRate?: number;
  splatFxShape?: number;
  splatStyle?: CreatorSplatStyle;
  splatPointScale?: number;
  splatFlow?: number;
  splatCurl?: number;
  splatCurlScale?: number;
  splatShardSize?: number;
  splatShardSpin?: number;
  splatRelight?: number;
  splatRoughness?: number;
  splatSpecular?: number;
  splatBakedGain?: number;
  splatSubsurface?: number;
  splatCoreAlpha?: number;
  // ── 3D Model Deformations, Shader Looks & Material overrides (model_deform.rs / layer.rs) ──
  modelDeform?: string;
  modelDeformIntensity?: number;
  modelDeformSpeed?: number;
  modelDeformScale?: number;
  modelDeformSpread?: number;
  modelDeformAxis?: 'all' | 'x' | 'y' | 'z';
  modelLook?: CreatorModelLook;
  modelFinish?: string;
  modelColor?: [number, number, number];
  modelRimColor?: [number, number, number];
  modelAuxColor?: [number, number, number];
  modelRoughness?: number;
  modelMetallic?: number;
  modelGlow?: number;
  modelParamA?: number;
  modelParamB?: number;
  modelGlitch?: number;
}

export interface CreatorWorldItem extends CreatorItemBase {
  kind: 'world';
  worldKind: CreatorWorldKind;
  /** Shared world tuning knobs (Ink worlds: travel/weather/contrast/bleed/disc/beams; Mercurial: speed/turbulence/coating; V3: material/furCoat). */
  travel: number;
  weather: number;
  contrast: number;
  bleed: number;
  disc: number;
  beams: number;
  inkColor: [number, number, number];
  paperColor: [number, number, number];
  accentColor: [number, number, number];
  /** Hero v3 generator controls (Soft Signal Hair Ball, Eternal Bloom, Glasswing, Red Crossing, Sun Eater). */
  coldColor?: [number, number, number];
  hotColor?: [number, number, number];
  trimColor?: [number, number, number];
  vineColor?: [number, number, number];
  bloomSpecies?: number;
  bloomMutation?: number;
  bloomVineCurve?: number;
  shape?: number;
  motion?: number;
  detail?: number;
  speed?: number;
  material: CreatorMaterialPreset;
  furCoat?: boolean;
}

export interface CreatorLightPaintItem extends CreatorItemBase {
  kind: 'lightpaint';
  brushStyle: LightPaintBrushStyle;
  animMode: LightPaintAnimMode;
  symmetry: number;
  widthScale: number;
  glow: number;
  speed: number;
  audioDrive: number;
  strokes: LightPaintStroke3D[];
  /** Active brush settings for painting new strokes in the 3D viewport. */
  brushColor: [number, number, number];
  brushWidth: number;
  paintDepth: number;
  /** Optional GhostForge Specter PBR material (Liquid Mercury/Oil Slick, Chrome, Gold, Glitter, Diffraction, Velvet, Silk, Hair, etc.). */
  material?: CreatorMaterialPreset;
  /** Grow GPU Strand Hair directly off painted 3D strokes! */
  furCoat?: boolean;
}

export type CreatorItem =
  | CreatorLensItem
  | CreatorFormItem
  | CreatorSdfItem
  | CreatorParticlesItem
  | CreatorGooItem
  | CreatorClothItem
  | CreatorLiquidItem
  | CreatorSurfaceItem
  | CreatorMediaItem
  | CreatorWorldItem
  | CreatorLightPaintItem;

export interface CreatorCamera {
  orbit: number;
  distance: number;
  height: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  lens: number;
  sensorWidth?: number;
  fStop: number;
  maxCoc?: number;
  focus: number;
  autoFocus: boolean;
  orbitSpeed: number;
  dolly: number;
  dollyPeriod?: number;
  drift: number;
  shutter?: number;
  roll: number;
}

export interface CreatorOptics {
  bloom: number;
  exposure: number;
  halation: number;
  starburst: number;
  catsEye: number;
  denoise: number;
  streak: number;
  dispersion: number;
  vignette: number;
  grain?: number;
  tone?: 'punchy' | 'base' | 'soft';
  cinematic?: boolean;
  caustics: 'auto' | 'full' | 'floor' | 'off';
  haze: number;
  /** Next-Gen Apparition Lighting & GI passes */
  hrcGi?: number;
  nrcGi?: number;
  sssss?: number;
  ssr?: number;
  mirrorFloor: 'off' | 'mirror' | 'water';
  mirrorCeiling: boolean;
  postFx: 'none' | 'feedback' | 'kaleido' | 'liquid-warp' | 'prism-warp';
  postFxMix: number;
}

export interface CreatorBlueprintConfig {
  enabled: boolean;
  mix: number;
  blueprintWash: number;
  palette: number; // 0 Blueprint Cobalt, 1 CAD Dark, 2 Vellum, 3 Neon, 4 Radar
  trackMode: number; // 0 Highlights, 1 Mass, 2 Edges, 3 Free Orbit
  targetCount: number; // 1..12
  threshold: number;
  follow: number;
  drift: number;
  showAxes: boolean;
  originX: number;
  originY: number;
  showDimensions: boolean;
  showNotches: boolean;
  notchDensity: number;
  connectorMode: number; // 0 Off, 1 Chain, 2 Closed, 3 Origin Hub, 4 Ortho 90 CAD, 5 Dashed
  boxStyle: number; // 0 Corners, 1 Full Box, 2 3D Cube, 3 Crosshair, 4 Polar Ring, 5 Off
  showGrid: boolean;
  gridDensity: number;
  showLabels: number; // 0 Off, 1 X/Y/Z Coords, 2 WxH Dim, 3 ID + Dist
  lineWeight: number;
  boxScale: number;
  audioPulse: number;
  /** Also overlay 2D blob-tracking frames & vector numeric readouts in screen space. */
  show2dBlobHud?: boolean;
}

export interface CreatorScene {
  id: string;
  name: string;
  /** Perfect Loop Video Gen Mode: restricts choices & random rolls to 100% seamless loopable items/FX. */
  perfectLoop?: boolean;
  /** Loop period in seconds when Perfect Loop Mode is enabled (4..32s). */
  loopDuration?: number;
  items: CreatorItem[];
  /** Single first-class World / Backdrop slot (Studio Sky, 3D Ocean/Space, or 10 Illustrated Ink Worlds). */
  world?: CreatorWorldConfig;
  lights: StageLight[];
  lightingPackage: string;
  environment: StageEnvironmentConfig;
  /** Animated 360° procedural 3D skydome / cubemap (loop-exact). */
  skydome?: StageSkydomeConfig;
  camera: CreatorCamera;
  optics: CreatorOptics;
  artMedium: CreatorArtMedium;
  artMediumStrength: number;
  artConfig?: CreatorArtConfig;
  furEnabled: boolean;
  furLength: number;
  furSway: number;
  furConfig?: CreatorFurConfig;
  /** Architectural 3D Blueprint & Blob-Tracking Dimension HUD (stackable over any Specter). */
  blueprint?: CreatorBlueprintConfig;
  /** Published checkboxes for global scene/camera/optics params. */
  publishedGlobal?: Record<string, boolean>;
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
  { value: 'attractor', label: 'Strange Attractor', category: 'Procedural' },
  { value: 'monolithArray', label: 'Monolith Field', category: 'Architectural' },
  { value: 'blockGrid', label: 'Beveled Block Grid', category: 'Architectural' },
  { value: 'blockPassage', label: 'Endless Corridor', category: 'Architectural' },
  { value: 'catenary', label: 'Hanging Cables', category: 'Kinetic' },
  { value: 'needles', label: 'Glass Needles', category: 'Organic' },
  { value: 'faultSlabs', label: 'Fracture Slabs', category: 'Architectural' },
  { value: 'splitLattice', label: 'Split Lattice', category: 'Architectural' },
  { value: 'blockRing', label: 'Shard Ring', category: 'Architectural' },
  { value: 'phasePod', label: 'Lantern Colony', category: 'Procedural' },
  { value: 'phaseCells', label: 'Phase Cells', category: 'Procedural' },
  { value: 'phaseCity', label: 'Skyscraper Cityscape', category: 'Architectural' },
  { value: 'fractal3d', label: '3D Fractal World', category: 'Frontier' },
  { value: 'terrainOcean', label: 'Terrain & Gerstner Ocean', category: 'Frontier' },
  { value: 'organicGrowth', label: 'Organic Growth & Coral', category: 'Frontier' },
  { value: 'seaAnemone', label: 'Sea Anemone & Abyssal Creature', category: 'Frontier' },
];

export const CREATOR_SKYDOME_OPTIONS: ReadonlyArray<{ value: StageSkydomeMode; label: string; blurb: string }> = [
  { value: 'none', label: 'Off (Studio / Sky)', blurb: 'Use standard studio IBL or physical sky' },
  { value: 'aurora', label: 'Aurora Borealis', blurb: '360° shimmering polar curtain ribbons' },
  { value: 'nebula', label: 'Deep Space Nebula', blurb: 'Cosmic gas clouds & volumetric starfield' },
  { value: 'sunset-clouds', label: 'Volumetric Sunset Clouds', blurb: 'Golden-hour backlit atmospheric clouds' },
  { value: 'stained-glass', label: 'Cathedral Stained Glass', blurb: 'Luminous 360° mosaic rose-window dome' },
  { value: 'underwater-caustics', label: 'Underwater Caustics Dome', blurb: 'Abyssal sunlit ocean rays & caustic shimmer' },
  { value: 'cyber-rain', label: 'Cyberpunk Neon Rain', blurb: '360° rain-streaked neon horizon' },
  { value: 'holodeck', label: 'Sci-Fi Holodeck Grid', blurb: 'Infinite perspective energy grid dome' },
  { value: 'sumi-sky', label: 'Sumi-e Ink Wash Sky', blurb: 'Animated brushstroke sky & mist horizons' },
];

export function defaultSkydomeConfig(mode: StageSkydomeMode = 'none'): StageSkydomeConfig {
  const palettes: Record<StageSkydomeMode, { a: [number, number, number]; b: [number, number, number]; c: [number, number, number]; intensity: number }> = {
    none: { a: [38, 224, 184], b: [118, 62, 245], c: [6, 12, 28], intensity: 1.15 },
    aurora: { a: [36, 245, 178], b: [128, 64, 255], c: [6, 12, 32], intensity: 1.25 },
    nebula: { a: [255, 78, 176], b: [52, 168, 255], c: [6, 8, 22], intensity: 1.2 },
    'sunset-clouds': { a: [255, 138, 64], b: [212, 72, 148], c: [26, 22, 58], intensity: 1.15 },
    'stained-glass': { a: [255, 196, 68], b: [56, 192, 255], c: [38, 16, 62], intensity: 1.15 },
    'underwater-caustics': { a: [42, 242, 255], b: [18, 118, 186], c: [4, 14, 34], intensity: 1.25 },
    'cyber-rain': { a: [255, 46, 168], b: [28, 224, 255], c: [8, 10, 26], intensity: 1.2 },
    holodeck: { a: [52, 232, 255], b: [148, 82, 255], c: [5, 8, 18], intensity: 1.1 },
    'sumi-sky': { a: [238, 234, 224], b: [48, 56, 72], c: [18, 22, 30], intensity: 1.05 },
  };
  const p = palettes[mode] ?? palettes.none;
  return {
    mode,
    intensity: p.intensity,
    speed: 1.0,
    rotation: 0,
    scale: 1.0,
    colorA: p.a,
    colorB: p.b,
    colorC: p.c,
  };
}

export const FRONTIER_FORM_PRESETS: Record<string, ReadonlyArray<{ value: string; label: string }>> = {
  fractal3d: [
    { value: 'menger', label: 'Menger Sponge Cathedral' },
    { value: 'mandelbulb', label: 'Mandelbulb Shell' },
    { value: 'apollonian', label: 'Apollonian Gasket' },
    { value: 'hyperbolic', label: 'Hyperbolic Tessellation' },
    { value: 'megastructure', label: 'Escher Megastructure' },
  ],
  terrainOcean: [
    { value: 'ocean', label: 'Gerstner Storm Ocean' },
    { value: 'mountains', label: 'Alpine Mountain Range' },
    { value: 'dunes', label: 'Desert Wind Dunes' },
    { value: 'basalt', label: 'Hexagonal Basalt Cliffs' },
    { value: 'lunar', label: 'Alien Lunar Craters' },
  ],
  organicGrowth: [
    { value: 'coral', label: 'Deep-Sea Gorgonian Coral' },
    { value: 'mycelium', label: 'Bioluminescent Mycelium' },
    { value: 'tree', label: 'Recursive Sculpture Tree' },
    { value: 'ice-dendrite', label: '6-Fold Dendritic Ice Crystal' },
    { value: 'lightning', label: '3D Volumetric Lightning' },
  ],
  seaAnemone: [
    { value: 'anemone', label: 'Sea Anemone Crown' },
    { value: 'jellyfish', label: 'Abyssal Moon Jellyfish' },
    { value: 'comb-jelly', label: 'Bioluminescent Comb Jelly' },
    { value: 'nudibranch', label: 'Spanish Dancer Nudibranch' },
  ],
};

export const CREATOR_MATERIAL_OPTIONS: ReadonlyArray<{ value: CreatorMaterialPreset; label: string; group: 'Fabric' | 'Hair' | 'Metal' | 'Exotic' }> = [
  { value: 'velvet', label: 'Fabric · Velvet', group: 'Fabric' },
  { value: 'silk', label: 'Fabric · Silk', group: 'Fabric' },
  { value: 'satin', label: 'Fabric · Satin', group: 'Fabric' },
  { value: 'wool', label: 'Fabric · Wool', group: 'Fabric' },
  { value: 'felt', label: 'Fabric · Felt', group: 'Fabric' },
  { value: 'denim', label: 'Fabric · Denim Twill', group: 'Fabric' },
  { value: 'cotton', label: 'Fabric · Cotton', group: 'Fabric' },
  { value: 'linen', label: 'Fabric · Linen', group: 'Fabric' },
  { value: 'marschnerHair', label: 'Hair · Marschner Fiber', group: 'Hair' },
  { value: 'chrome', label: 'Metal · Mirror Chrome', group: 'Metal' },
  { value: 'gold', label: 'Metal · Brushed Gold', group: 'Metal' },
  { value: 'copper', label: 'Metal · Hammered Copper', group: 'Metal' },
  { value: 'obsidian', label: 'Metal · Obsidian', group: 'Metal' },
  { value: 'porcelain', label: 'Exotic · Porcelain', group: 'Exotic' },
  { value: 'oilslick', label: 'Exotic · Iridescent Oil', group: 'Exotic' },
  { value: 'pearl', label: 'Exotic · Opal Pearl', group: 'Exotic' },
  { value: 'diffraction', label: 'Exotic · Rainbow Grating', group: 'Exotic' },
  { value: 'glitter', label: 'Exotic · Micro-Flake Glitter', group: 'Exotic' },
  { value: 'kintsugi', label: 'Exotic · Kintsugi Gold Seams', group: 'Exotic' },
  { value: 'patina', label: 'Exotic · Verdigris Patina', group: 'Exotic' },
  { value: 'frostCrystal', label: 'Exotic · Frost Crystal', group: 'Exotic' },
  { value: 'neon', label: 'Exotic · Emissive Neon', group: 'Exotic' },
];

export const CREATOR_BACKDROP_WORLD_OPTIONS: ReadonlyArray<{
  value: CreatorWorldBackdropMode;
  label: string;
  group: '3D Stage' | '3D Passage Worlds' | 'Illustrated Ink Worlds';
}> = [
  { value: 'studio', label: 'Studio / Sky Stage (Default)', group: '3D Stage' },
  { value: 'mercurial:ocean', label: '3D Ocean World (Underwater)', group: '3D Passage Worlds' },
  { value: 'mercurial:space', label: '3D Deep Space World', group: '3D Passage Worlds' },
  { value: 'ink:forge-signal-pass', label: 'Signal Pass (Mountain & Train)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-black-rain', label: 'Black Rain (Ink Rooftops)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-last-market', label: 'Last Market (Cyber Alley)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-umbra-basin', label: 'Umbra Basin (Ink Canyon)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-null-summit', label: 'Null Summit (Wire Mountains)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-vesper-divide', label: 'Vesper Divide (Shrine Gorge)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-stone-choir', label: 'Stone Choir (Monoliths)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-heliograph', label: 'Heliograph (Solar Array)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-hanging-sea', label: 'Hanging Sea (Suspended Ocean)', group: 'Illustrated Ink Worlds' },
  { value: 'ink:forge-second-skin', label: 'Second Skin (Paper Figure)', group: 'Illustrated Ink Worlds' },
];

export const CREATOR_HERO_FLAGSHIP_OPTIONS: ReadonlyArray<{ value: CreatorWorldKind; label: string }> = [
  { value: 'v3:v3-soft-signal', label: 'Soft Signal (GPU Strand Hair)' },
  { value: 'v3:eternalBloom', label: 'Eternal Bloom (Flower Fractal)' },
  { value: 'v3:lumenFlora', label: 'Lumen Flora (UV Macro Bloom)' },
  { value: 'v3:v3-glasswing', label: 'Glasswing (Diffraction Moth)' },
  { value: 'v3:v3-red-crossing', label: 'Red Crossing (Indigo Ink Waves)' },
  { value: 'v3:v3-sun-eater', label: 'Sun Eater (Solar Eclipse)' },
];

export function defaultWorldConfig(mode: CreatorWorldBackdropMode = 'studio'): CreatorWorldConfig {
  return {
    mode,
    soloWorld: false,
    travel: 0.66,
    turbulence: 0.68,
    species: 0,
    medusae: 24,
    plants: 14,
    fusion: 0.89,
    hue: 0,
    spectrum: 0.78,
    electric: 1.24,
    water: 0.45,
    coating: 'chrome',
    zoom: 1.0,
    cameraRoll: 0,
    weather: 0.32,
    wind: 0.35,
    fog: 0.3,
    disc: 0.72,
    beams: 0.85,
    flight: 0,
    warp: 0,
    contrast: 1.08,
    bleed: 0.08,
    grain: 0.35,
    line: 1.0,
    inkColor: [3, 9, 14],
    paperColor: [227, 235, 233],
    accentColor: [251, 47, 15],
  };
}

export const CREATOR_WORLD_OPTIONS: ReadonlyArray<{ value: CreatorWorldKind; label: string; group: 'Ink Worlds' | 'Passage Worlds' | 'Visual v3 Flagships' }> = [
  { value: 'ink:forge-signal-pass', label: 'Signal Pass (Mountain & Train)', group: 'Ink Worlds' },
  { value: 'ink:forge-black-rain', label: 'Black Rain (Ink Rooftops)', group: 'Ink Worlds' },
  { value: 'ink:forge-last-market', label: 'Last Market (Cyber Alley)', group: 'Ink Worlds' },
  { value: 'ink:forge-umbra-basin', label: 'Umbra Basin (Ink Canyon)', group: 'Ink Worlds' },
  { value: 'ink:forge-null-summit', label: 'Null Summit (Wire Mountains)', group: 'Ink Worlds' },
  { value: 'ink:forge-vesper-divide', label: 'Vesper Divide (Shrine Gorge)', group: 'Ink Worlds' },
  { value: 'ink:forge-stone-choir', label: 'Stone Choir (Monoliths)', group: 'Ink Worlds' },
  { value: 'ink:forge-heliograph', label: 'Heliograph (Solar Array)', group: 'Ink Worlds' },
  { value: 'ink:forge-hanging-sea', label: 'Hanging Sea (Suspended Ocean)', group: 'Ink Worlds' },
  { value: 'ink:forge-second-skin', label: 'Second Skin (Paper Figure)', group: 'Ink Worlds' },
  { value: 'mercurial:ocean', label: 'Mercurial Ocean Passage', group: 'Passage Worlds' },
  { value: 'mercurial:space', label: 'Mercurial Deep Space', group: 'Passage Worlds' },
  { value: 'v3:v3-soft-signal', label: 'Soft Signal (GPU Strand Hair)', group: 'Visual v3 Flagships' },
  { value: 'v3:eternalBloom', label: 'Eternal Bloom (Flower Fractal)', group: 'Visual v3 Flagships' },
  { value: 'v3:lumenFlora', label: 'Lumen Flora (UV Macro Bloom)', group: 'Visual v3 Flagships' },
  { value: 'v3:v3-glasswing', label: 'Glasswing (Diffraction Moth)', group: 'Visual v3 Flagships' },
  { value: 'v3:v3-red-crossing', label: 'Red Crossing (Indigo Ink Waves)', group: 'Visual v3 Flagships' },
  { value: 'v3:v3-sun-eater', label: 'Sun Eater (Solar Eclipse)', group: 'Visual v3 Flagships' },
];

export const CREATOR_MOTION_OPTIONS: ReadonlyArray<{ value: CreatorMotionType; label: string }> = [
  { value: 'none', label: 'Still / Own Motion' },
  { value: 'curl', label: 'Curl Flow' },
  { value: 'twist', label: 'Twist' },
  { value: 'standingWave', label: 'Standing Wave' },
  { value: 'radialWave', label: 'Radial Wave' },
  { value: 'vortex', label: 'Vortex Swirl' },
  { value: 'shatter', label: 'Tectonic Shatter' },
  { value: 'kickBurst', label: 'Kick Burst' },
];

export const CREATOR_INTERACTION_OPTIONS: ReadonlyArray<{ value: CreatorInteractionMode; label: string; hint: string }> = [
  { value: 'pass', label: 'Pass Through', hint: 'Objects overlap freely (ideal for holographic layering)' },
  { value: 'repel', label: 'Repel / Bend Around', hint: 'Physically bends & deflects away from the target Lens or Orb' },
  { value: 'surface', label: 'Lock to Surface', hint: 'Grows & anchors directly onto the target object surface' },
  { value: 'collide', label: 'Physics Collide', hint: 'Cloth, Goo & Liquid physically collide with scene Lenses & Orbs' },
  { value: 'attract', label: 'Attract / Orbit', hint: 'Pulls particles into swirling orbits around the target object' },
];

export const CREATOR_RANDOM_STYLES: ReadonlyArray<{ id: CreatorRandomStyle; label: string; blurb: string }> = [
  { id: 'wild', label: 'Everything (10 Directors)', blurb: 'Cycles across all 10 compositional directors: fractals, oceans, botanical, ink, optics, hair & architecture' },
  { id: 'fractal', label: '3D Fractals & Megastructures', blurb: 'Menger Sponge, Mandelbulb, Apollonian Gasket, Hyperbolic & Escher worlds' },
  { id: 'landscape', label: 'Terrain, Ocean & Sky', blurb: 'Gerstner Storm Ocean, Alpine Peaks, Dunes, Basalt Cliffs & Physical Sky' },
  { id: 'botanical', label: 'Bioluminescent Flora & Coral', blurb: 'Deep-Sea Coral, Mycelium, Lumen Flora & Eternal Bloom macro photography' },
  { id: 'illustrative', label: 'Ink, Oil & Risograph Print', blurb: '3D-aware hand-drawn ink, woodblock, charcoal, impasto oil & blueprint worlds' },
  { id: 'architecture', label: 'Monumental Architecture', blurb: 'Skyscraper cityscapes, monolith fields, endless corridors & dramatic low angles' },
  { id: 'lenses', label: 'Optical Lenses & Glass', blurb: '2–4 independent warping crown, meniscus, prism & halo lenses' },
  { id: 'sculpture', label: 'Kinetic Sculpture & Hair', blurb: 'Hero kinetic forms, GPU Strand Hair & floating optical accents' },
  { id: 'prism-lab', label: 'Refractive Prism Lab', blurb: 'Twisted prisms, compound eyes, rainbow diffraction & anamorphic streaks' },
  { id: 'swarm', label: '4M Particle & Lens Swarm', blurb: 'GPU particle fields (Flow/Swirl/Atoms/Flock) + gravity lenses' },
  { id: 'liquid-goo', label: 'Zero-G Goo & Liquid Lab', blurb: 'Chrome/iridescent metaball goo + optical lenses + mirror floor' },
  { id: 'physics-sdf', label: 'SDF & Cloth Physics', blurb: 'Boolean SDF sculptures, XPBD cloth & surface-repel interactions' },
  { id: 'editorial', label: 'High-Key Editorial', blurb: 'Gallery-grade sculpture + macro framing + textile finishes' },
];

export const CREATOR_ART_MEDIUMS: ReadonlyArray<{
  value: CreatorArtMedium;
  label: string;
  group: 'Photoreal' | 'Hand-Drawn & Print' | 'Apparition 3D FX';
  loopSafe: boolean;
}> = [
  { value: 'none', label: 'Photoreal (Off)', group: 'Photoreal', loopSafe: true },
  { value: 'signal-ink', label: 'Signal Pass Ink Print', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'ink', label: 'Hand-Drawn Ink & Hatch', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'charcoal', label: 'Charcoal & Chalk Sketch', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'scratchboard', label: 'Scratchboard / Linocut', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'manga', label: 'Manga G-Pen & Screentone', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'sumi-e', label: 'Sumi-e Brush Wash', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'pastel', label: 'Oil Pastel & Chalk', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'architect', label: 'Architect Technical Pen', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'oil', label: 'Oil Impasto (Kuwahara)', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'watercolor', label: 'Watercolor Wash', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'cel', label: 'Cel & Halftone', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'risograph', label: 'Risograph Print', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'woodblock', label: 'Woodblock Ukiyo-e', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'stained-glass', label: 'Stained Glass Lead', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'claymation', label: 'Stop-Motion Claymation', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'cyanotype', label: 'Cyanotype Blueprint', group: 'Hand-Drawn & Print', loopSafe: true },
  { value: 'holo-scan', label: '3D Depth Topo Scan', group: 'Apparition 3D FX', loopSafe: true },
  { value: 'xray', label: 'Electron X-Ray Glass', group: 'Apparition 3D FX', loopSafe: true },
  { value: 'thermal', label: 'Thermal Depth Vision', group: 'Apparition 3D FX', loopSafe: true },
  { value: 'chrono-smear', label: '3D Velocity Chrono-Smear', group: 'Apparition 3D FX', loopSafe: false },
];

export const NON_LOOP_SAFE_ITEM_KINDS = new Set<CreatorItem['kind']>(['goo', 'cloth', 'liquid']);
export const NON_LOOP_SAFE_PARTICLE_FORCES = new Set(['flock', 'fluid', 'gravity']);

export function isCreatorItemLoopSafe(item: CreatorItem): boolean {
  if (NON_LOOP_SAFE_ITEM_KINDS.has(item.kind)) return false;
  if (item.kind === 'particles') {
    if (item.engine === 'swarm') return false;
    if (item.engine === 'field' && NON_LOOP_SAFE_PARTICLE_FORCES.has(item.forceMode ?? 'flow')) {
      return false;
    }
  }
  if (item.kind === 'world' && !item.worldKind.startsWith('v3:')) {
    return false;
  }
  return true;
}

export function isCreatorArtMediumLoopSafe(mode: CreatorArtMedium): boolean {
  return CREATOR_ART_MEDIUMS.find((m) => m.value === mode)?.loopSafe ?? true;
}

export function isCreatorPostFxLoopSafe(fx: CreatorOptics['postFx']): boolean {
  return fx !== 'feedback';
}

export function enforcePerfectLoopScene(scene: CreatorScene, loopDuration = scene.loopDuration ?? 8): {
  scene: CreatorScene;
  adjusted: string[];
} {
  const adjusted: string[] = [];
  const items: CreatorItem[] = [];
  for (const it of scene.items) {
    if (NON_LOOP_SAFE_ITEM_KINDS.has(it.kind)) {
      if (it.enabled) adjusted.push(`Disabled ${it.label} (stateful sim)`);
      items.push({ ...it, enabled: false } as CreatorItem);
    } else if (it.kind === 'particles' && it.engine === 'swarm') {
      adjusted.push(`Switched ${it.label} to Loop-Safe Particle Field`);
      items.push({ ...it, engine: 'field', forceMode: 'flow' });
    } else if (it.kind === 'particles' && it.engine === 'field' && NON_LOOP_SAFE_PARTICLE_FORCES.has(it.forceMode ?? 'flow')) {
      adjusted.push(`Switched ${it.label} to Loop-Safe Curl Flow`);
      items.push({ ...it, forceMode: 'flow' });
    } else if (it.kind === 'world' && !it.worldKind.startsWith('v3:')) {
      if (it.enabled) adjusted.push(`Disabled ${it.label} (non-loop world)`);
      items.push({ ...it, enabled: false });
    } else if (it.kind === 'surface' && (it.spin ?? 0) !== 0) {
      adjusted.push(`Zeroed spin on ${it.label}`);
      items.push({ ...it, spin: 0 });
    } else if (it.kind === 'media' && it.mediaKind !== 'text' && (it.spin ?? 0) !== 0) {
      adjusted.push(`Zeroed spin on ${it.label}`);
      items.push({ ...it, spin: 0 });
    } else {
      items.push(it);
    }
  }
  const worldMode: CreatorWorldBackdropMode | undefined =
    scene.world?.mode && scene.world.mode !== 'studio'
      ? 'studio'
      : scene.world?.mode;
  if (worldMode !== scene.world?.mode) adjusted.push('Cleared non-loop Background World');
  const postFx = scene.optics.postFx === 'feedback' ? 'none' : scene.optics.postFx;
  if (scene.optics.postFx === 'feedback') adjusted.push('Removed Feedback Trails');
  const artMedium = isCreatorArtMediumLoopSafe(scene.artMedium) ? scene.artMedium : 'none';
  if (artMedium !== scene.artMedium) adjusted.push('Removed 3D Chrono-Smear');
  if ((scene.camera.drift ?? 0) > 0) adjusted.push('Zeroed Handheld Drift');

  return {
    scene: {
      ...scene,
      perfectLoop: true,
      loopDuration,
      items,
      ...(scene.world ? { world: { ...scene.world, mode: worldMode ?? 'studio' } } : {}),
      artMedium,
      camera: {
        ...scene.camera,
        drift: 0,
        dollyPeriod: loopDuration,
      },
      optics: {
        ...scene.optics,
        postFx,
      },
    },
    adjusted,
  };
}

export function defaultFurConfig(): CreatorFurConfig {
  return {
    mode: 'strands',
    plume: true,
    length: 0.42,
    density: 150,
    thickness: 0.48,
    taper: 1.35,
    clump: 0.58,
    stiffness: 0.36,
    gravity: 0.28,
    curl: 0.38,
    windStrength: 0.58,
    windFreq: 1.85,
    rootColor: [24, 16, 36],
    tipColor: [244, 198, 168],
    roughness: 0.38,
    shift: 0.05,
    glowWave: 0,
    glowSpeed: 1.8,
    glowFreq: 2.4,
    glowColor: [46, 235, 255],
  };
}

export function defaultArtConfig(): CreatorArtConfig {
  return {
    strokeScale: 1.1,
    relief: 0.85,
    inkWeight: 0.9,
    paperGrain: 0.38,
    boilFps: 12,
    pigment: 1.0,
    painterlySplats: false,
    splatCount: 48000,
    splatSize: 0.055,
  };
}

export function defaultBlueprintConfig(): CreatorBlueprintConfig {
  return {
    enabled: false,
    mix: 0.92,
    blueprintWash: 0.0,
    palette: 1,
    trackMode: 0,
    targetCount: 5,
    threshold: 0.08,
    follow: 0.45,
    drift: 0.45,
    showAxes: true,
    originX: 0,
    originY: 0,
    showDimensions: true,
    showNotches: true,
    notchDensity: 16,
    connectorMode: 4,
    boxStyle: 2,
    showGrid: true,
    gridDensity: 10,
    showLabels: 1,
    lineWeight: 1.25,
    boxScale: 1.0,
    audioPulse: 0.35,
    show2dBlobHud: false,
  };
}

export function createWorldItem(
  worldKind: CreatorWorldKind = 'ink:forge-signal-pass',
  overrides: Partial<CreatorWorldItem> = {},
): CreatorWorldItem {
  const opt = CREATOR_WORLD_OPTIONS.find((w) => w.value === worldKind);
  return {
    id: nextId('world'),
    kind: 'world',
    label: opt?.label.split(' (')[0] ?? 'World',
    enabled: true,
    locked: false,
    position: [0, 0, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    published: {},
    worldKind,
    travel: 0.66,
    weather: 0.32,
    contrast: 1.08,
    bleed: 0.08,
    disc: 0.72,
    beams: 0.85,
    inkColor: [3, 9, 14],
    paperColor: [227, 235, 233],
    accentColor: [251, 47, 15],
    material: worldKind === 'v3:v3-soft-signal' ? 'silk' : 'velvet',
    furCoat: worldKind === 'v3:v3-soft-signal',
    ...(worldKind === 'v3:eternalBloom'
      ? {
          coldColor: [92, 18, 86] as [number, number, number],
          hotColor: [255, 62, 128] as [number, number, number],
          trimColor: [255, 206, 86] as [number, number, number],
          vineColor: [32, 128, 84] as [number, number, number],
          bloomSpecies: 5,
          bloomMutation: 0.78,
          bloomVineCurve: 0.9,
          shape: 1.0,
          speed: 0.85,
        }
      : {}),
    ...overrides,
  };
}

/** Count how many non-default FX passes are currently active on the CreatorScene. */
export function countActiveFx(scene: CreatorScene): number {
  let n = 0;
  if (scene.optics.postFx && scene.optics.postFx !== 'none') n++;
  if (scene.blueprint?.enabled) n++;
  if (scene.artMedium && scene.artMedium !== 'none') n++;
  if (scene.artConfig?.painterlySplats) n++;
  if (scene.furEnabled || scene.items.some((i) => i.enabled && 'furCoat' in i && i.furCoat)) n++;
  if (scene.optics.mirrorFloor !== 'off' || scene.optics.mirrorCeiling) n++;
  if (scene.optics.caustics !== 'off') n++;
  if (scene.optics.haze > 0.002) n++;
  if (scene.optics.halation > 0.02 || scene.optics.starburst > 0.02) n++;
  if ((scene.optics.hrcGi ?? 0) > 0.02) n++;
  if ((scene.optics.nrcGi ?? 0) > 0.02) n++;
  if ((scene.optics.sssss ?? 0) > 0.02) n++;
  if ((scene.optics.ssr ?? 0) > 0.02) n++;
  return n;
}

/** Strip every optional post/stylization FX back to a clean photoreal baseline (kills Kaleidoscope, Feedback, etc.). */
export function clearAllFx(scene: CreatorScene): CreatorScene {
  return {
    ...scene,
    artMedium: 'none',
    artConfig: { ...defaultArtConfig(), ...(scene.artConfig ?? {}), painterlySplats: false },
    blueprint: scene.blueprint ? { ...scene.blueprint, enabled: false } : undefined,
    furEnabled: false,
    items: scene.items.map((it) => ('furCoat' in it ? ({ ...it, furCoat: false } as CreatorItem) : it)),
    optics: {
      ...scene.optics,
      postFx: 'none',
      mirrorFloor: 'off',
      mirrorCeiling: false,
      caustics: 'off',
      haze: 0,
      halation: 0,
      starburst: 0,
      streak: 0,
      hrcGi: 0,
      nrcGi: 0,
      sssss: 0,
      ssr: 0,
    },
  };
}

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
    published: { warp: true, dispersion: true },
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
      : formType === 'monolithArray' ? 36
      : formType === 'fractal3d' ? 1600
      : formType === 'organicGrowth' ? 200
      : 64;
  const defaultPreset = FRONTIER_FORM_PRESETS[formType]?.[0]?.value;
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
    published: { glow: true },
    interaction: 'pass',
    interactionStrength: 0.5,
    formType,
    count: defaultCount,
    motion: formType === 'fractal3d' || formType === 'terrainOcean' || formType === 'organicGrowth' || formType === 'seaAnemone' ? 'none' : 'curl',
    motionAmount: 0.12,
    material: formType === 'terrainOcean' ? 'oilslick' : formType === 'organicGrowth' ? 'pearl' : formType === 'seaAnemone' ? 'velvet' : 'chrome',
    color: formType === 'seaAnemone' ? [34, 22, 84] : [232, 224, 210],
    glow: formType === 'seaAnemone' ? 0.65 : 0.4,
    audioDrive: 'bass',
    ...(formType === 'seaAnemone' ? { furCoat: true } : {}),
    ...(defaultPreset ? { preset: defaultPreset } : {}),
    ...overrides,
  };
}

export function createLightPaintItem(
  preset: LightPaintPresetId = 'spiral-halo',
  overrides: Partial<CreatorLightPaintItem> = {},
): CreatorLightPaintItem {
  return {
    id: nextId('lpaint'),
    kind: 'lightpaint',
    label: '3D Light Painting',
    enabled: true,
    locked: false,
    position: [0, 0, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    published: { glow: true, speed: true },
    brushStyle: 'neon-plasma',
    animMode: 'pulse-chase',
    symmetry: 2,
    widthScale: 1.0,
    glow: 2.1,
    speed: 1.0,
    audioDrive: 0.7,
    strokes: makeLightPaintPreset(preset),
    brushColor: [54, 232, 255],
    brushWidth: 0.032,
    paintDepth: 3.6,
    ...overrides,
  };
}

export function createSdfItem(overrides: Partial<CreatorSdfItem> = {}): CreatorSdfItem {
  return {
    id: nextId('sdf'),
    kind: 'sdf',
    label: 'SDF Sculpture',
    enabled: true,
    locked: false,
    position: [0, 0, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    published: {},
    interaction: 'pass',
    sdfKind: 'gyroid',
    radius: 0.72,
    warpKind: 'twist',
    warpAmount: 0.45,
    outputMode: 'surface',
    detail: '48',
    material: 'oilslick',
    color: [210, 232, 255],
    glow: 0.35,
    ...overrides,
  };
}

export function createParticlesItem(overrides: Partial<CreatorParticlesItem> = {}): CreatorParticlesItem {
  return {
    id: nextId('pts'),
    kind: 'particles',
    label: overrides.engine === 'field' ? '4M Particle Field' : 'Particle Swarm',
    enabled: true,
    locked: false,
    position: [0, 0.3, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    published: { flow: true },
    interaction: 'attract',
    engine: 'field',
    count: 240000,
    spread: 3.4,
    size: 0.006,
    flow: 0.42,
    color: [195, 225, 255],
    emitterShape: 'knot',
    forceMode: 'flock',
    renderMode: 'spheres',
    ...overrides,
  };
}

export function createGooItem(overrides: Partial<CreatorGooItem> = {}): CreatorGooItem {
  return {
    id: nextId('goo'),
    kind: 'goo',
    label: 'Zero-G Goo',
    enabled: true,
    locked: false,
    position: [0, 0.2, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    published: {},
    interaction: 'collide',
    finish: 'iridescent',
    motion: 'vortex',
    count: 68,
    spread: 1.15,
    swirl: 0.75,
    colorA: [245, 92, 182],
    colorB: [76, 175, 255],
    centre: 'mirrorBall',
    ...overrides,
  };
}

export function createClothItem(overrides: Partial<CreatorClothItem> = {}): CreatorClothItem {
  return {
    id: nextId('cloth'),
    kind: 'cloth',
    label: 'XPBD Velvet Drape',
    enabled: true,
    locked: false,
    position: [0, 2.2, -0.35],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1.0,
    published: { wind: true },
    interaction: 'collide',
    pin: 'top',
    lay: 'hang',
    width: 2.4,
    drop: 2.1,
    wind: 0.45,
    windZ: 0.85,
    stretch: 0.06,
    bend: 0.62,
    roughness: 0.48,
    metallic: 0.0,
    sss: 0.38,
    color: [185, 38, 56],
    finish: 'velvet',
    ...overrides,
  };
}

export function createLiquidItem(overrides: Partial<CreatorLiquidItem> = {}): CreatorLiquidItem {
  return {
    id: nextId('liq'),
    kind: 'liquid',
    label: 'Liquid Pour',
    enabled: true,
    locked: false,
    position: [0, 0, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    published: { pour: true },
    interaction: 'collide',
    preset: 'gold-pour',
    style: 'mercury',
    viscosity: 1.0,
    pour: 1.2,
    stageCollision: true,
    liquidSurface: true,
    color: [242, 188, 76],
    ...overrides,
  };
}

export function createSurfaceItem(
  shape: 'plane' | 'cube' | 'sphere' = 'sphere',
  overrides: Partial<CreatorSurfaceItem> = {},
): CreatorSurfaceItem {
  const defaults =
    shape === 'plane'
      ? { label: 'Mirror Floor', position: [0, 0, 0] as Vec3, sizeX: 24, sizeY: 1, sizeZ: 24, color: [18, 20, 26] as [number, number, number], metallic: 0.35, roughness: 0.06 }
      : shape === 'cube'
        ? { label: 'Obsidian Plinth', position: [0, 0.35, 0] as Vec3, sizeX: 1.4, sizeY: 0.7, sizeZ: 1.4, color: [24, 26, 32] as [number, number, number], metallic: 0.4, roughness: 0.14 }
        : { label: 'Mirror Orb', position: [0, 0.95, 0] as Vec3, sizeX: 0.45, sizeY: 0.45, sizeZ: 0.45, color: [230, 236, 245] as [number, number, number], metallic: 1.0, roughness: 0.03 };
  return {
    id: nextId('surf'),
    kind: 'surface',
    label: defaults.label,
    enabled: true,
    locked: false,
    position: defaults.position,
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    published: {},
    shape,
    sizeX: defaults.sizeX,
    sizeY: defaults.sizeY,
    sizeZ: defaults.sizeZ,
    spin: shape === 'plane' ? 0 : 0.35,
    color: defaults.color,
    metallic: defaults.metallic,
    roughness: defaults.roughness,
    glow: 0,
    ...overrides,
  };
}

export function createMediaItem(overrides: Partial<CreatorMediaItem> = {}): CreatorMediaItem {
  return {
    id: nextId('media'),
    kind: 'media',
    label: overrides.mediaKind === 'splat' ? 'Gaussian Splat' : overrides.mediaKind === 'model' ? '3D Model' : '3D Text',
    enabled: true,
    locked: false,
    position: [0, 0.9, 0],
    turn: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    published: { spin: true },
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

export interface CreatorStarterPreset {
  id: string;
  label: string;
  make: () => CreatorScene;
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
      sensorWidth: 36,
      fStop: 3.2,
      maxCoc: 24,
      focus: 4.2,
      autoFocus: true,
      orbitSpeed: 0.12,
      dolly: 0,
      dollyPeriod: 24,
      drift: 0,
      shutter: 0,
      roll: 0,
    },
    optics: {
      bloom: 0.065,
      exposure: 0.98,
      halation: 0.22,
      starburst: 0.18,
      catsEye: 0.25,
      denoise: 0.42,
      streak: 0.015,
      dispersion: 0.004,
      vignette: 0.28,
      grain: 0,
      tone: 'punchy',
      cinematic: false,
      caustics: 'auto',
      haze: 0.012,
      mirrorFloor: 'off',
      mirrorCeiling: false,
      postFx: 'none',
      postFxMix: 0.55,
    },
    artMedium: 'none',
    artMediumStrength: 0.85,
    artConfig: defaultArtConfig(),
    furEnabled: false,
    furLength: 0.42,
    furSway: 0.58,
    furConfig: defaultFurConfig(),
    publishedGlobal: {},
  };
}

export function createBlankCreatorScene(): CreatorScene {
  const s = createStarterCreatorScene();
  return {
    ...clearAllFx(s),
    name: 'Blank Scene',
    items: [],
    world: defaultWorldConfig('studio'),
    skydome: defaultSkydomeConfig('none'),
    publishedGlobal: {},
  };
}

export const CREATOR_STARTER_PRESETS: readonly CreatorStarterPreset[] = [
  { id: 'crown-refract', label: 'Crown Refract', make: createStarterCreatorScene },
  {
    id: 'repel-optics',
    label: 'Repel & Bend Optics',
    make: () => {
      const s = createStarterCreatorScene();
      const lens = createLensItem('concave', { label: 'Gravity Well Lens', radius: 0.68, warp: 0.36, dispersion: 0.072, position: [0, 0, 0.2] });
      const ribbons = createFormItem('ribbonArray', {
        label: 'Deflecting Ribbons',
        count: 140,
        material: 'diffraction',
        motion: 'curl',
        motionAmount: 0.14,
        interaction: 'repel',
        interactionTargetId: lens.id,
        interactionStrength: 0.75,
      });
      const pkg = lightingPackage('blade-runner-neon-rain');
      return { ...s, name: 'Gravity Deflector', items: [lens, ribbons], lights: pkg.lights, lightingPackage: pkg.id, environment: pkg.environment };
    },
  },
  {
    id: 'boids-prism',
    label: 'Boids & Prism Constellation',
    make: () => {
      const s = createStarterCreatorScene();
      const l1 = createLensItem('prism', { label: 'Left Prism', position: [-1.05, 0.15, 0.3], warp: 0.18, dispersion: 0.085 });
      const l2 = createLensItem('eye', { label: 'Center Eye', position: [0.95, -0.05, 0.4], warp: 0.22, dispersion: 0.06 });
      const field = createParticlesItem({
        label: 'Orbiting Boids Field',
        engine: 'field',
        count: 260000,
        forceMode: 'flock',
        renderMode: 'spheres',
        interaction: 'attract',
        interactionTargetId: l1.id,
      });
      const pkg = lightingPackage('bioluminescent-abyss');
      return { ...s, name: 'Prism Flock', items: [l1, l2, field], lights: pkg.lights, lightingPackage: pkg.id, environment: pkg.environment };
    },
  },
  {
    id: 'zero-g-goo',
    label: 'Zero-G Chrome Goo & Lens',
    make: () => {
      const s = createStarterCreatorScene();
      const lens = createLensItem('toric', { label: 'Halo Lens', radius: 0.76, warp: 0.26, position: [0, 0, 0.65] });
      const goo = createGooItem({ label: 'Chrome Goo', finish: 'iridescent', motion: 'vortex', interaction: 'collide' });
      const orb = createSurfaceItem('sphere', { label: 'Collider Orb', position: [0.85, 1.0, 0.1], sizeX: 0.35, sizeY: 0.35, sizeZ: 0.35 });
      const pkg = lightingPackage('cathedral-clerestory');
      return {
        ...s,
        name: 'Mercury Halo',
        items: [lens, goo, orb],
        lights: pkg.lights,
        lightingPackage: pkg.id,
        environment: pkg.environment,
        optics: { ...s.optics, mirrorFloor: 'mirror' },
      };
    },
  },
  {
    id: 'sdf-cloth',
    label: 'SDF Crystal & Silk Cloth',
    make: () => {
      const s = createStarterCreatorScene();
      const sdf = createSdfItem({ label: 'Gyroid Core', sdfKind: 'gyroid', warpKind: 'twist', outputMode: 'surface', material: 'kintsugi' });
      const cloth = createClothItem({ label: 'Draping Silk', interaction: 'collide', wind: 1.3 });
      const lens = createLensItem('biconvex', { label: 'Front Crown', position: [0.75, 0.1, 0.7], radius: 0.48, warp: 0.15 });
      const pkg = lightingPackage('caravaggio-chiaroscuro');
      return { ...s, name: 'Kintsugi Veil', items: [sdf, cloth, lens], lights: pkg.lights, lightingPackage: pkg.id, environment: pkg.environment };
    },
  },
  {
    id: 'soft-signal-hair',
    label: 'Hair Ball · Soft Signal',
    make: () => {
      const s = createStarterCreatorScene();
      const hairBall = createWorldItem('v3:v3-soft-signal', {
        label: 'Hair Ball',
        material: 'silk',
        furCoat: true,
        coldColor: [34, 42, 255],
        hotColor: [255, 10, 76],
        trimColor: [255, 149, 32],
        shape: 0.54,
        motion: 0.67,
        detail: 0.58,
        speed: 1.0,
      });
      const hairLights: StageLight[] = [
        { id: 'astra-rim-l', kind: 'spot', label: 'Cyan Rim', enabled: true, position: [-2.3, 1.18, -0.9], target: [0, 1.1, 0], color: [0.015, 0.74, 1], intensity: 108, angle: 1.16, softness: 1.2 },
        { id: 'astra-rim-r', kind: 'spot', label: 'Amber Rim', enabled: true, position: [2.38, 1.43, -0.82], target: [0, 1.1, 0], color: [1, 0.28, 0.06], intensity: 104, angle: 1.1, softness: 1.2 },
        { id: 'astra-top', kind: 'spot', label: 'Rose Crown', enabled: true, position: [0.1, 3.56, -0.52], target: [0, 1.1, 0], color: [1, 0.48, 0.94], intensity: 148, angle: 1.2, softness: 1.2 },
        { id: 'astra-fill', kind: 'rect', label: 'Softbox Fill', enabled: true, position: [-0.48, 2.8, 2.3], target: [0, 1.1, 0], width: 2.7, height: 1.34, kelvin: 4800, intensity: 1.2, visible: 0 },
      ];
      return {
        ...s,
        name: 'Hair Ball',
        perfectLoop: true,
        loopDuration: 12,
        items: [hairBall],
        lights: hairLights,
        lightingPackage: 'custom',
        environment: { mode: 'ibl', preset: 'studio-softbox', intensity: 0.65, rotation: 0 },
        camera: {
          ...s.camera,
          orbit: 0,
          distance: 5.55,
          height: 0,
          targetX: 0,
          targetY: 1.1,
          targetZ: 0,
          lens: 39,
          fStop: 18,
          focus: 5.55,
          dolly: 0.06,
          dollyPeriod: 12,
        },
        optics: {
          ...s.optics,
          bloom: 0.026,
          halation: 0.08,
          starburst: 0,
          catsEye: 0,
          haze: 0,
          caustics: 'off',
        },
        furEnabled: true,
        furConfig: {
          ...defaultFurConfig(),
          mode: 'strands',
          plume: true,
          length: 0.58,
          density: 168,
          thickness: 0.48,
          windStrength: 0.66,
          windFreq: 1.85,
          curl: 0.43,
          gravity: 0.28,
          clump: 0.58,
          stiffness: 0.34,
          roughness: 0.41,
          rootColor: [18, 4, 31],
          tipColor: [255, 197, 172],
        },
      };
    },
  },
  {
    id: 'eternal-bloom-fractal',
    label: 'Eternal Bloom · Fractal Flora',
    make: () => {
      const s = createStarterCreatorScene();
      const bloom = createWorldItem('v3:eternalBloom', {
        label: 'Eternal Bloom Fractal',
        material: 'velvet',
        coldColor: [82, 14, 92],
        hotColor: [255, 58, 126],
        trimColor: [255, 210, 92],
        vineColor: [28, 126, 82],
        bloomSpecies: 5,
        bloomMutation: 0.82,
        bloomVineCurve: 0.95,
        shape: 1.05,
        speed: 0.85,
      });
      const pkg = lightingPackage('fashion-softbox-studio');
      return {
        ...s,
        name: 'Eternal Bloom',
        items: [bloom],
        lights: pkg.lights,
        lightingPackage: pkg.id,
        environment: pkg.environment,
        camera: {
          ...s.camera,
          orbit: 0.16,
          distance: 4.1,
          height: 0.28,
          targetX: 0,
          targetY: 1.08,
          targetZ: 0,
          lens: 38,
          fStop: 3.4,
          focus: 4.1,
        },
        optics: {
          ...s.optics,
          bloom: 0.065,
          halation: 0.16,
          sssss: 0.35,
          hrcGi: 0.3,
          caustics: 'off',
        },
      };
    },
  },
  {
    id: 'signal-ink-sculpture',
    label: 'Signal Ink · 3D Drawing',
    make: () => {
      const s = createStarterCreatorScene();
      const monoliths = createFormItem('monolithArray', { label: 'Ink Monoliths', count: 28, material: 'porcelain', color: [235, 238, 240], motion: 'standingWave', motionAmount: 0.08 });
      const knot = createFormItem('torusKnot', { label: 'Vermilion Knot', count: 32, material: 'neon', color: [255, 62, 24], glow: 2.8, motion: 'twist', motionAmount: 0.14 });
      const pkg = lightingPackage('caravaggio-chiaroscuro');
      return {
        ...s,
        name: 'Signal Ink Study',
        items: [monoliths, knot],
        lights: pkg.lights,
        lightingPackage: pkg.id,
        environment: pkg.environment,
        artMedium: 'signal-ink',
        artMediumStrength: 0.95,
        artConfig: { ...defaultArtConfig(), strokeScale: 1.05, relief: 0.95, inkWeight: 1.15, paperGrain: 0.42, boilFps: 12 },
      };
    },
  },
  {
    id: 'menger-cathedral',
    label: 'Menger Sponge Cathedral · 3D Fractal',
    make: () => {
      const s = createStarterCreatorScene();
      const frac = createFormItem('fractal3d', {
        label: 'Menger Sponge Cathedral',
        preset: 'menger',
        count: 1800,
        material: 'kintsugi',
        color: [34, 38, 48],
        glow: 0.35,
        motion: 'none',
        extraParams: { scale: 1.45, fold: 0.65, speed: 0.25, glowColor: [255, 178, 84], glowStrength: 1.15 },
      });
      const pkg = lightingPackage('cathedral-clerestory');
      return {
        ...s,
        name: 'Menger Cathedral',
        perfectLoop: true,
        loopDuration: 12,
        items: [frac],
        lights: pkg.lights,
        lightingPackage: pkg.id,
        environment: pkg.environment,
        camera: { ...s.camera, orbit: 0.42, distance: 4.8, height: 0.35, targetY: 1.2, lens: 28, fStop: 3.6, focus: 4.8, orbitSpeed: 0.14 },
        optics: { ...s.optics, hrcGi: 0.55, halation: 0.28, starburst: 0.22, haze: 0.018, bloom: 0.09 },
      };
    },
  },
  {
    id: 'gerstner-storm',
    label: 'Gerstner Storm Ocean & Sky',
    make: () => {
      const s = createStarterCreatorScene();
      const ocean = createFormItem('terrainOcean', {
        label: 'Gerstner Storm Ocean',
        preset: 'ocean',
        material: 'oilslick',
        color: [32, 86, 132],
        glow: 0.2,
        motion: 'none',
        extraParams: { width: 10.5, depth: 10.5, height: 1.2, frequency: 1.15, speed: 0.5, crestColor: [148, 232, 255], crestGlow: 0.75 },
      });
      const lens = createLensItem('biconvex', { label: 'Solar Meniscus', position: [0, 1.35, -0.4], radius: 0.72, warp: 0.14, tint: [255, 206, 138], tintAmount: 0.24 });
      const pkg = lightingPackage('caravaggio-chiaroscuro');
      return {
        ...s,
        name: 'Gerstner Horizon',
        perfectLoop: true,
        loopDuration: 10,
        items: [ocean, lens],
        lights: pkg.lights,
        lightingPackage: pkg.id,
        environment: { mode: 'physical-sky', preset: 'studio-softbox', intensity: 1.15, rotation: 0, sunElevationDeg: 9, sunAzimuthDeg: -22, turbidity: 3.4, ozone: 1.5, cloudCover: 0.35, eclipse: 0 },
        camera: { ...s.camera, orbit: 0.18, distance: 5.8, height: 0.85, targetY: 0.7, lens: 26, fStop: 4.0, focus: 5.8, orbitSpeed: 0.12 },
        optics: { ...s.optics, hrcGi: 0.4, halation: 0.36, starburst: 0.28, streak: 0.028, haze: 0.014, bloom: 0.1 },
      };
    },
  },
  {
    id: 'bioluminescent-reef',
    label: 'Bioluminescent Coral & Lumen Flora',
    make: () => {
      const s = createStarterCreatorScene();
      const coral = createFormItem('organicGrowth', {
        label: 'Gorgonian Sea Coral',
        preset: 'coral',
        count: 220,
        material: 'pearl',
        color: [64, 198, 224],
        glow: 0.25,
        motion: 'none',
        extraParams: { spread: 1.9, height: 2.15, branchiness: 0.78, thickness: 0.026, speed: 0.35, tipColor: [255, 92, 186], tipGlow: 1.35 },
      });
      const flora = createWorldItem('v3:lumenFlora', {
        label: 'Lumen Flora (UV Bloom)',
        position: [0, 0.15, 0.35],
        scale: 0.85,
        material: 'velvet',
        coldColor: [98, 42, 138],
        hotColor: [255, 178, 92],
        trimColor: [118, 92, 255],
      });
      const pkg = lightingPackage('bioluminescent-abyss');
      return {
        ...s,
        name: 'Abyssal Flora',
        perfectLoop: true,
        loopDuration: 10,
        items: [coral, flora],
        lights: pkg.lights,
        lightingPackage: pkg.id,
        environment: pkg.environment,
        skydome: defaultSkydomeConfig('underwater-caustics'),
        camera: { ...s.camera, orbit: 0.22, distance: 3.9, height: 0.45, targetY: 1.05, lens: 58, fStop: 2.0, focus: 3.9, orbitSpeed: 0.16 },
        optics: { ...s.optics, sssss: 0.48, hrcGi: 0.5, halation: 0.32, bloom: 0.11, caustics: 'off' },
      };
    },
  },
  {
    id: 'bioluminescent-anemone',
    label: 'Bioluminescent Sea Anemone · Glowing Hair Waves',
    make: () => {
      const s = createStarterCreatorScene();
      const anemone = createFormItem('seaAnemone', {
        label: 'Sea Anemone Crown',
        preset: 'anemone',
        material: 'velvet',
        color: [28, 16, 74],
        glow: 0.85,
        furCoat: true,
        extraParams: { scale: 1.08, pulse: 1.1, speed: 0.55, bodyColor: [32, 16, 86], glowColor: [42, 242, 255], glowStrength: 0.9 },
      });
      const coral = createFormItem('organicGrowth', {
        label: 'Abyssal Reef Coral',
        preset: 'coral',
        position: [0, -0.52, -0.35],
        scale: 1.15,
        count: 140,
        material: 'pearl',
        color: [38, 128, 168],
        glow: 0.22,
        extraParams: { spread: 2.1, height: 1.5, branchiness: 0.8, thickness: 0.024, speed: 0.3, tipColor: [255, 86, 198], tipGlow: 1.25 },
      });
      const pkg = lightingPackage('bioluminescent-abyss');
      return {
        ...s,
        name: 'Bioluminescent Anemone',
        perfectLoop: true,
        loopDuration: 10,
        items: [anemone, coral],
        lights: pkg.lights,
        lightingPackage: pkg.id,
        environment: pkg.environment,
        skydome: defaultSkydomeConfig('underwater-caustics'),
        camera: { ...s.camera, orbit: 0.18, distance: 4.5, height: 0.35, targetY: 1.05, lens: 44, fStop: 2.8, focus: 4.5, orbitSpeed: 0.14 },
        optics: { ...s.optics, sssss: 0.45, hrcGi: 0.42, halation: 0.24, bloom: 0.095, haze: 0.012, caustics: 'off' },
        furEnabled: true,
        furConfig: {
          ...defaultFurConfig(),
          mode: 'strands',
          plume: true,
          length: 0.68,
          density: 165,
          thickness: 0.54,
          curl: 0.52,
          gravity: -0.05,
          clump: 0.52,
          stiffness: 0.26,
          windStrength: 0.78,
          windFreq: 1.6,
          rootColor: [24, 12, 68],
          tipColor: [255, 96, 212],
          roughness: 0.32,
          glowWave: 2.25,
          glowSpeed: 2.2,
          glowFreq: 2.8,
          glowColor: [36, 244, 255],
        },
      };
    },
  },
  {
    id: 'light-painting-studio',
    label: '3D Light Painting Studio · Space Ribbons',
    make: () => {
      const s = createStarterCreatorScene();
      const paint = createLightPaintItem('spiral-halo', {
        label: '3D Light Painting',
        brushStyle: 'neon-plasma',
        animMode: 'pulse-chase',
        symmetry: 2,
        widthScale: 1.05,
        glow: 2.2,
        speed: 0.85,
      });
      const lens = createLensItem('biconvex', {
        label: 'Center Crown Lens',
        position: [0, 0.12, 0],
        radius: 0.52,
        warp: 0.12,
        dispersion: 0.045,
        tint: [168, 224, 255],
        tintAmount: 0.16,
      });
      const pkg = lightingPackage('blade-runner-neon-rain');
      return {
        ...s,
        name: '3D Light Painting',
        perfectLoop: true,
        loopDuration: 8,
        items: [paint, lens],
        lights: pkg.lights,
        lightingPackage: pkg.id,
        environment: pkg.environment,
        skydome: defaultSkydomeConfig('nebula'),
        camera: { ...s.camera, orbit: 0.28, distance: 4.3, height: 0.35, targetY: 1.05, lens: 38, fStop: 3.2, focus: 4.3, orbitSpeed: 0.16 },
        optics: { ...s.optics, bloom: 0.12, halation: 0.36, starburst: 0.22, streak: 0.022, hrcGi: 0.38, caustics: 'off' },
      };
    },
  },
];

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

/** Attach user-checked `[✓]` Publish controls onto a generated GraphNode. */
function applyPublishedPins(
  node: GraphNode,
  prefixLabel: string,
  published: Record<string, boolean> | undefined,
  paramMap: Record<string, string>,
) {
  if (!published) return;
  for (const [creatorKey, enabled] of Object.entries(published)) {
    if (!enabled) continue;
    const nodeParam = paramMap[creatorKey];
    if (!nodeParam) continue;
    const def = NODE_BY_TYPE.get(node.type);
    const pDef = def?.params.find((p) => p.key === nodeParam);
    if (!pDef) continue;
    node.layerControls = {
      ...(node.layerControls ?? {}),
      [nodeParam]: { mode: 'pin', label: `${prefixLabel} · ${pDef.label}`.slice(0, 40) },
    };
  }
}

/** Count how many user-checked Publish controls are currently active across a CreatorScene. */
export function countPublishedControls(scene: CreatorScene): number {
  let total = 0;
  for (const it of scene.items) {
    if (!it.enabled || !it.published) continue;
    total += Object.values(it.published).filter(Boolean).length;
  }
  if (scene.publishedGlobal) {
    total += Object.values(scene.publishedGlobal).filter(Boolean).length;
  }
  return total;
}

const FABRIC_PRESETS = new Set<CreatorMaterialPreset>(['velvet', 'silk', 'satin', 'wool', 'felt', 'denim', 'cotton', 'linen']);

function surfaceFinishForPreset(preset: CreatorMaterialPreset | 'custom' | undefined): string {
  if (!preset || preset === 'custom') return 'polished';
  if (FABRIC_PRESETS.has(preset)) return `cloth-${preset}`;
  if (preset === 'marschnerHair') return 'marschner-hair';
  const m: Partial<Record<CreatorMaterialPreset, string>> = {
    gold: 'brushed',
    porcelain: 'porcelain',
    oilslick: 'iridescent',
    pearl: 'opal',
    copper: 'hammered',
  };
  return m[preset] ?? 'polished';
}

function addMaterialNode(g: ApparitionGraph, preset: CreatorMaterialPreset, color: [number, number, number], glow: number): GraphNode {
  if (FABRIC_PRESETS.has(preset)) {
    const pattern =
      preset === 'silk' || preset === 'satin' ? 'satin'
        : preset === 'denim' ? 'denim'
        : preset === 'felt' ? 'felt'
        : 'fabric';
    return addNode(g, 'clothMaterial', {
      fabric: preset,
      pattern,
      albedo: color,
      sheen: preset === 'velvet' || preset === 'silk' || preset === 'satin' ? 1.15 : 0.85,
      softness: preset === 'silk' || preset === 'satin' ? 0.55 : 1.05,
      fuzz: preset === 'wool' || preset === 'felt' ? 1.35 : preset === 'velvet' ? 1.0 : 0.45,
      through: preset === 'silk' || preset === 'linen' ? 1.15 : 0.65,
      glow,
    });
  }
  if (preset === 'marschnerHair') {
    return addNode(g, 'pbrMetal', {
      albedo: color,
      metallic: 0.08,
      roughness: 0.34,
      clearcoat: 0.15,
      finish: 'marschner-hair',
      finishAmount: 0.92,
      glow,
    });
  }
  if (preset === 'diffraction' || preset === 'glitter' || preset === 'kintsugi' || preset === 'patina' || preset === 'frostCrystal') {
    return addNode(g, 'materialLayer', {
      albedo: color,
      metallic: preset === 'diffraction' ? 0.88 : preset === 'glitter' ? 0.72 : 0.55,
      roughness: preset === 'diffraction' ? 0.12 : 0.24,
      clearcoat: 0.55,
      glow,
      ...(preset === 'diffraction' ? { diffraction: 1.5, gratingSpacingNm: 920 } : {}),
      ...(preset === 'glitter' ? { glitter: 1.55, glitterScale: 145, glitterSpread: 0.38 } : {}),
      ...(preset === 'kintsugi' ? { growthMode: 'kintsugi', growthAmount: 0.78, growthScale: 4.5, growthTint: [248, 212, 110] } : {}),
      ...(preset === 'patina' ? { growthMode: 'patina', growthAmount: 0.75, growthScale: 5.0, growthTint: [95, 212, 178] } : {}),
      ...(preset === 'frostCrystal' ? { growthMode: 'frost', growthAmount: 0.82, growthScale: 6.0, growthTint: [210, 238, 255] } : {}),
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

/** Synthesize an analytic SDF field node matching a target Creator item (Lens, Orb, SDF, or Form). */
function synthesizeTargetField(g: ApparitionGraph, target: CreatorItem): GraphNode {
  const radius =
    target.kind === 'lens'
      ? Math.max(0.25, target.radius * target.scale)
      : target.kind === 'sdf'
        ? Math.max(0.25, target.radius * target.scale)
        : target.kind === 'surface'
          ? Math.max(0.25, target.sizeX * target.scale)
          : Math.max(0.35, 0.55 * target.scale);
  const shape =
    target.kind === 'lens' && target.style === 'toric'
      ? 'torus'
      : target.kind === 'sdf'
        ? target.sdfKind
        : target.kind === 'surface' && target.shape === 'cube'
          ? 'box'
          : 'sphere';
  return addNode(g, 'sdfShape', {
    shape,
    size: Math.min(2.5, radius),
    x: Math.max(-3, Math.min(3, target.position[0])),
    y: Math.max(-1, Math.min(4, target.position[1] + 0.94)),
    z: Math.max(-3, Math.min(3, target.position[2])),
  });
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
    creatorScene: JSON.parse(JSON.stringify(scene)),
  };
  const out = addNode(g, 'output');
  const rawActiveItems = scene.items.filter((it) => it.enabled);

  // Resolve the single active World / Backdrop slot.
  // Supports both the new first-class `scene.world` and legacy `ink:*` / `mercurial:*` items.
  const legacyBackdropItem = rawActiveItems.find(
    (it): it is CreatorWorldItem =>
      it.kind === 'world' && (it.worldKind.startsWith('ink:') || it.worldKind.startsWith('mercurial:')),
  );
  const resolvedWorld: CreatorWorldConfig =
    scene.world && scene.world.mode !== 'studio'
      ? { ...defaultWorldConfig(scene.world.mode), ...scene.world }
      : legacyBackdropItem
        ? {
            ...defaultWorldConfig(legacyBackdropItem.worldKind as CreatorWorldBackdropMode),
            travel: legacyBackdropItem.travel,
            weather: legacyBackdropItem.weather,
            contrast: legacyBackdropItem.contrast,
            bleed: legacyBackdropItem.bleed,
            disc: legacyBackdropItem.disc,
            beams: legacyBackdropItem.beams,
            inkColor: legacyBackdropItem.inkColor,
            paperColor: legacyBackdropItem.paperColor,
            accentColor: legacyBackdropItem.accentColor,
            coating: legacyBackdropItem.material,
          }
        : defaultWorldConfig('studio');

  // Strip legacy backdrop world items from 3D object processing (v3:* hero sculptures remain 3D objects!)
  const activeItems = resolvedWorld.soloWorld
    ? []
    : rawActiveItems.filter(
        (it) => !(it.kind === 'world' && (it.worldKind.startsWith('ink:') || it.worldKind.startsWith('mercurial:'))),
      );

  // Emit Illustrated Ink World (either standalone when soloWorld / no 3D items, OR live backdrop behind all 3D items + FX!)
  if (resolvedWorld.mode.startsWith('ink:')) {
    const sceneId = resolvedWorld.mode.slice(4);
    const plate = addNode(g, 'inkPlate', { sceneId });
    const cam = addNode(g, 'inkCamera', {
      travel: resolvedWorld.travel,
      zoom: resolvedWorld.zoom,
      cameraRoll: resolvedWorld.cameraRoll,
    });
    const prt = addNode(g, 'inkPrint', {
      ink: resolvedWorld.inkColor,
      paper: resolvedWorld.paperColor,
      accent: resolvedWorld.accentColor,
      contrast: resolvedWorld.contrast,
      bleed: resolvedWorld.bleed,
      grain: resolvedWorld.grain,
      line: resolvedWorld.line,
    });
    const wth = addNode(g, 'inkWeather', { weather: resolvedWorld.weather, wind: resolvedWorld.wind });
    const sky = addNode(g, 'inkSky', { disc: resolvedWorld.disc, beams: resolvedWorld.beams, fog: resolvedWorld.fog });
    const ter = addNode(g, 'inkTerrain', { flight: resolvedWorld.flight, warp: resolvedWorld.warp });
    connect(g, { from: { node: cam.id, port: 'out' }, to: { node: plate.id, port: 'inkCamera' } });
    connect(g, { from: { node: prt.id, port: 'out' }, to: { node: plate.id, port: 'inkPrint' } });
    connect(g, { from: { node: wth.id, port: 'out' }, to: { node: plate.id, port: 'inkWeather' } });
    connect(g, { from: { node: sky.id, port: 'out' }, to: { node: plate.id, port: 'inkSky' } });
    connect(g, { from: { node: ter.id, port: 'out' }, to: { node: plate.id, port: 'inkTerrain' } });
    connect(g, { from: { node: plate.id, port: 'out' }, to: { node: out.id, port: 'ink' } });

    if (activeItems.length === 0) {
      // Pure standalone Ink World + 2D Post FX (Kaleidoscope, Feedback, Liquid/Prism Warp) + Blueprint HUD
      let lastPic: { id: string } | null = null;
      if (scene.optics.postFx && scene.optics.postFx !== 'none') {
        const fx =
          scene.optics.postFx === 'feedback'
            ? addNode(g, 'feedback', { decay: 0.91, zoom: 0.14, turn: 0.08, drift: 0.2, hue: 0.06, mix: scene.optics.postFxMix ?? 0.65 })
            : addNode(g, 'warp', {
                mode: scene.optics.postFx === 'kaleido' ? '1' : scene.optics.postFx === 'prism-warp' ? '2' : '0',
                amount: 0.45,
                scale: 1.2,
                speed: scene.perfectLoop ? 0 : 0.45,
                segments: 6,
                mix: scene.optics.postFxMix ?? 0.65,
              });
        lastPic = fx;
      }
      if (scene.blueprint?.enabled) {
        const bpCfg = { ...defaultBlueprintConfig(), ...scene.blueprint };
        const bp = addNode(g, 'blueprintHud', {
          mix: bpCfg.mix,
          blueprintWash: bpCfg.blueprintWash,
          palette: String(bpCfg.palette),
          trackMode: String(scene.perfectLoop ? 3 : bpCfg.trackMode),
          targetCount: bpCfg.targetCount,
          threshold: bpCfg.threshold,
          follow: bpCfg.follow,
          drift: bpCfg.drift,
          showAxes: bpCfg.showAxes,
          originX: bpCfg.originX,
          originY: bpCfg.originY,
          showDimensions: bpCfg.showDimensions,
          showNotches: bpCfg.showNotches,
          notchDensity: bpCfg.notchDensity,
          connectorMode: String(bpCfg.connectorMode),
          boxStyle: String(bpCfg.boxStyle),
          showGrid: bpCfg.showGrid,
          gridDensity: bpCfg.gridDensity,
          showLabels: String(bpCfg.showLabels),
          lineWeight: bpCfg.lineWeight,
          boxScale: bpCfg.boxScale,
          audioPulse: bpCfg.audioPulse,
        });
        if (lastPic) connect(g, { from: { node: lastPic.id, port: 'out' }, to: { node: bp.id, port: 'in' } });
        lastPic = bp;
      }
      if (lastPic) {
        connect(g, { from: { node: lastPic.id, port: 'out' }, to: { node: out.id, port: 'picture' } });
      }
      return layoutGraph(g);
    }
  }

  // Emit 3D Passage World (Underwater Ocean or Deep Space) — fully compatible with ALL 3D objects & ALL FX!
  if (resolvedWorld.mode.startsWith('mercurial:')) {
    const isSpace = resolvedWorld.mode === 'mercurial:space';
    const wNode = addNode(g, 'world', {
      space: isSpace ? '1' : '0',
      travelSpeed: Math.max(0, Math.min(3, Math.abs(resolvedWorld.travel) * 2.2)),
      turbulence: resolvedWorld.turbulence,
    });
    const merc = addNode(g, 'mercury', { fusion: resolvedWorld.fusion });
    const cr = addNode(g, 'creatures', {
      species: String(Math.max(0, Math.min(5, Math.round(resolvedWorld.species)))),
      medusae: Math.max(0, Math.min(64, Math.round(resolvedWorld.medusae))),
    });
    const rel = addNode(g, 'relics');
    const pal = addNode(g, 'palette', {
      hue: resolvedWorld.hue,
      electric: resolvedWorld.electric,
      spectrum: resolvedWorld.spectrum,
      water: resolvedWorld.water,
    });
    const coat = addNode(g, 'coating', { finish: surfaceFinishForPreset(resolvedWorld.coating), finishAmount: 0.82 });
    connect(g, { from: { node: merc.id, port: 'out' }, to: { node: wNode.id, port: 'mercury' } });
    connect(g, { from: { node: cr.id, port: 'out' }, to: { node: wNode.id, port: 'creatures' } });
    connect(g, { from: { node: rel.id, port: 'out' }, to: { node: wNode.id, port: 'relics' } });
    connect(g, { from: { node: pal.id, port: 'out' }, to: { node: wNode.id, port: 'palette' } });
    connect(g, { from: { node: coat.id, port: 'out' }, to: { node: wNode.id, port: 'coating' } });
    if (resolvedWorld.plants > 0) {
      const gar = addNode(g, 'garden', { plants: Math.round(resolvedWorld.plants) });
      connect(g, { from: { node: gar.id, port: 'out' }, to: { node: wNode.id, port: 'garden' } });
    }
    connect(g, { from: { node: wNode.id, port: 'out' }, to: { node: out.id, port: 'pelagic' } });
  }

  // Shared audio bands node if any form uses audio reactivity
  let bandsNode: GraphNode | null = null;
  const ensureBands = () => {
    if (!bandsNode) bandsNode = addNode(g, 'audioBands');
    return bandsNode;
  };

  const resolveInteractionTarget = (item: CreatorItem): CreatorItem | null => {
    if (item.interactionTargetId) {
      const exact = activeItems.find((x) => x.id === item.interactionTargetId && x.id !== item.id);
      if (exact) return exact;
    }
    return (
      activeItems.find((x) => x.id !== item.id && (x.kind === 'lens' || x.kind === 'sdf' || x.kind === 'surface')) ??
      activeItems.find((x) => x.id !== item.id) ??
      null
    );
  };

  // Track mesh slots used (`meshA`, `meshB`, then `forms` via `dressForm`)
  let meshIndex = 0;
  const wireMeshAndMaterial = (tail: GraphNode, matNode: GraphNode) => {
    if (meshIndex === 0) {
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: out.id, port: 'meshA' } });
      connect(g, { from: { node: matNode.id, port: 'out' }, to: { node: out.id, port: 'materialA' } });
    } else if (meshIndex === 1) {
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: out.id, port: 'meshB' } });
      connect(g, { from: { node: matNode.id, port: 'out' }, to: { node: out.id, port: 'materialB' } });
    } else if (meshIndex < 8) {
      const dress = addNode(g, 'dressForm');
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: dress.id, port: 'in' } });
      connect(g, { from: { node: matNode.id, port: 'out' }, to: { node: dress.id, port: 'material' } });
      connect(g, { from: { node: dress.id, port: 'out' }, to: { node: out.id, port: 'forms' } });
    }
    meshIndex++;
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
    applyPublishedPins(n, lens.label, lens.published, {
      radius: 'radius',
      thickness: 'thickness',
      warp: 'warp',
      warpFreq: 'warpFreq',
      warpSpeed: 'warpSpeed',
      erode: 'erode',
      spin: 'spin',
      ior: 'ior',
      dispersion: 'dispersion',
      frost: 'frost',
      tint: 'tint',
      tintAmount: 'tintAmount',
      posX: 'x',
      posY: 'y',
      posZ: 'z',
      turn: 'turn',
      pitch: 'pitch',
      roll: 'roll',
      scale: 'scale',
    });
    connect(g, { from: { node: n.id, port: 'out' }, to: { node: out.id, port: 'lenses' } });
  }

  // 1b. Visual v3 3D Hero Generators FIRST (Hair Ball Soft Signal, Eternal Bloom, Glasswing,
  // Red Crossing, Sun Eater) — emitting hair-bearing hero meshes first guarantees GPU Strand Hair
  // locks onto the Hair Ball even when Forms, SDFs, Mirror Floor, or Particles are also in the scene.
  const v3Worlds = activeItems
    .filter((it): it is CreatorWorldItem => it.kind === 'world' && it.worldKind.startsWith('v3:'))
    .sort((a, b) => Number(b.worldKind === 'v3:v3-soft-signal') - Number(a.worldKind === 'v3:v3-soft-signal'))
    .slice(0, 2);
  for (const w of v3Worlds) {
    const nodeType = w.worldKind.slice(3);
    if (nodeType === 'eternalBloom' && NODE_BY_TYPE.has('eternalBloom')) {
      const parts = ['Petals', 'Vine & Leaves', 'Stamen Crown', 'Sepals & Calyx'] as const;
      const needsXf = w.position[0] !== 0 || w.position[1] !== 0 || w.position[2] !== 0 || w.turn !== 0 || Math.abs(w.scale - 1) > 0.001;
      for (const part of parts) {
        let inst: GraphNode = addNode(g, 'eternalBloom', {
          part,
          speciesIdx: Math.max(0, Math.min(5, Math.round(w.bloomSpecies ?? 5))),
          speed: Math.max(0.05, Math.min(3, w.speed ?? 0.85)),
          mutation: Math.max(0, Math.min(1, w.bloomMutation ?? 0.78)),
          fullness: Math.max(0.4, Math.min(1.6, w.shape ?? 1.0)),
          vineCurve: Math.max(0, Math.min(1.8, w.bloomVineCurve ?? 0.9)),
          petalA: w.coldColor ?? [92, 18, 86],
          petalB: w.hotColor ?? [255, 62, 128],
          accent: w.trimColor ?? [255, 206, 86],
          vineColor: w.vineColor ?? [32, 128, 84],
        });
        if (needsXf) {
          const xf = addNode(g, 'transform', {
            x: w.position[0],
            y: w.position[1],
            z: w.position[2],
            scale: Math.max(0.2, Math.min(3, w.scale)),
            turn: Number(((w.turn * Math.PI) / 180).toFixed(4)),
          });
          connect(g, { from: { node: inst.id, port: 'out' }, to: { node: xf.id, port: 'in' } });
          inst = xf;
        }
        const mat =
          part === 'Stamen Crown'
            ? addNode(g, 'materialLayer', { albedo: [255, 255, 255], metallic: 0.25, roughness: 0.24, clearcoat: 0.4, glow: 1.35 })
            : part === 'Petals'
              ? addMaterialNode(g, w.material, [255, 255, 255], 0.14)
              : addMaterialNode(g, w.material === 'chrome' || w.material === 'gold' || w.material === 'oilslick' ? w.material : 'velvet', [255, 255, 255], 0.08);
        wireMeshAndMaterial(inst, mat);
      }
      continue;
    }
    if (nodeType === 'lumenFlora' && NODE_BY_TYPE.has('lumenFlora')) {
      const floraDef = NODE_BY_TYPE.get('lumenFlora');
      const partParam = floraDef?.params.find((p) => p.key === 'part');
      const parts = partParam?.options?.map((o) => o.value) ?? ['Stem & Calyx', 'Inner Chalice', 'Whip Tendrils', 'Stamen Crown'];
      const needsXf = w.position[0] !== 0 || w.position[1] !== 0 || w.position[2] !== 0 || w.turn !== 0 || Math.abs(w.scale - 1) > 0.001;
      for (const part of parts) {
        if (meshIndex >= 8) break;
        let inst: GraphNode = addNode(g, 'lumenFlora', {
          part,
          speciesIdx: Math.max(0, Math.min(4, Math.round(w.bloomSpecies ?? 0))),
          speed: Math.max(0.05, Math.min(3, w.speed ?? 0.55)),
          mutation: Math.max(0, Math.min(1, w.bloomMutation ?? 0.35)),
          fullness: Math.max(0.45, Math.min(1.75, w.shape ?? 1.05)),
          stemColor: w.coldColor ?? [98, 42, 138],
          calyxColor: w.hotColor ?? [176, 86, 224],
          heartColor: w.trimColor ?? [255, 178, 92],
          stamenColor: w.accentColor ?? [255, 132, 182],
          tipColor: w.vineColor ?? [118, 92, 255],
        });
        if (needsXf) {
          const xf = addNode(g, 'transform', {
            x: w.position[0],
            y: w.position[1],
            z: w.position[2],
            scale: Math.max(0.2, Math.min(3, w.scale)),
            turn: Number(((w.turn * Math.PI) / 180).toFixed(4)),
          });
          connect(g, { from: { node: inst.id, port: 'out' }, to: { node: xf.id, port: 'in' } });
          inst = xf;
        }
        const mat = addMaterialNode(g, w.material, [255, 255, 255], part.includes('Stamen') || part.includes('Core') ? 0.85 : 0.16);
        wireMeshAndMaterial(inst, mat);
      }
      continue;
    }
    if (NODE_BY_TYPE.has(nodeType)) {
      const isHairBall = nodeType === 'v3-soft-signal';
      const nodeDef = NODE_BY_TYPE.get(nodeType);
      const partOpt = nodeDef?.params.find((p) => p.key === 'part')?.options;
      const parts = !isHairBall && partOpt && partOpt.length > 1 ? partOpt.map((o) => o.value) : [undefined];
      for (const partName of parts) {
        if (meshIndex >= 8) break;
        let inst: GraphNode = addNode(g, nodeType, {
          ...(partName ? { part: partName } : {}),
          size: Math.max(0.45, Math.min(1.8, w.scale)),
          ...(w.speed !== undefined ? { speed: w.speed } : {}),
          ...(w.shape !== undefined ? { shape: w.shape } : {}),
          ...(w.motion !== undefined ? { motion: w.motion } : {}),
          ...(w.detail !== undefined ? { detail: w.detail } : {}),
          ...(w.coldColor ? { cold: w.coldColor } : {}),
          ...(w.hotColor ? { hot: w.hotColor } : {}),
          ...(w.trimColor ? { trim: w.trimColor } : {}),
        });
        if (w.position[0] !== 0 || w.position[1] !== 0 || w.position[2] !== 0 || w.turn !== 0) {
          const xf = addNode(g, 'transform', {
            x: w.position[0],
            y: w.position[1],
            z: w.position[2],
            scale: 1,
            turn: Number(((w.turn * Math.PI) / 180).toFixed(4)),
          });
          connect(g, { from: { node: inst.id, port: 'out' }, to: { node: xf.id, port: 'in' } });
          inst = xf;
        }
        const mat = isHairBall
          ? addNode(g, 'materialLayer', { albedo: [255, 255, 255], metallic: 0, clearcoat: 0, roughness: 0.94, glow: 0 })
          : addMaterialNode(g, w.material, w.accentColor, 0.25);
        wireMeshAndMaterial(inst, mat);
      }
    }
  }

  // 2. Sculptural 3D Forms (with motion, audio drive, AND Repel / Lock-to-Surface physics!)
  const forms = activeItems.filter((it): it is CreatorFormItem => it.kind === 'form').slice(0, 6);
  for (const form of forms) {
    const formDef = NODE_BY_TYPE.get(form.formType);
    const formVals: Record<string, ParamValue> = {};
    if (formDef?.params.some((p) => p.key === 'count')) formVals.count = form.count;
    if (form.preset && formDef?.params.some((p) => p.key === 'preset')) formVals.preset = form.preset;
    if (form.preset && formDef?.params.some((p) => p.key === 'species')) formVals.species = form.preset;
    if (form.extraParams && formDef) {
      const validKeys = new Set(formDef.params.map((p) => p.key));
      for (const [k, v] of Object.entries(form.extraParams)) {
        if (validKeys.has(k)) formVals[k] = v;
      }
    }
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
          : form.motion === 'shatter' ? { amount: form.motionAmount * 0.9, spin: 0.35 }
          : { amount: form.motionAmount * 0.8 };
      const mNode = addNode(g, form.motion, mVals);
      if (connect(g, { from: { node: tail.id, port: 'out' }, to: { node: mNode.id, port: 'in' } })) {
        applyPublishedPins(mNode, form.label, form.published, {
          motionAmount:
            form.motion === 'standingWave' || form.motion === 'radialWave'
              ? 'amplitude'
              : form.motion === 'vortex'
                ? 'swirl'
                : 'amount',
        });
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
    }

    // 3D placement via transform node
    const needsTransform =
      form.position[0] !== 0 ||
      form.position[1] !== 0 ||
      form.position[2] !== 0 ||
      form.scale !== 1 ||
      form.turn !== 0 ||
      !!form.published?.posX ||
      !!form.published?.posY ||
      !!form.published?.posZ ||
      !!form.published?.scale ||
      !!form.published?.turn;
    if (needsTransform) {
      const xform = addNode(g, 'transform', {
        x: form.position[0],
        y: form.position[1],
        z: form.position[2],
        scale: form.scale,
        turn: Number(((form.turn * Math.PI) / 180).toFixed(4)),
      });
      applyPublishedPins(xform, form.label, form.published, {
        posX: 'x',
        posY: 'y',
        posZ: 'z',
        scale: 'scale',
        turn: 'turn',
      });
      connect(g, { from: { node: tail.id, port: 'out' }, to: { node: xform.id, port: 'in' } });
      tail = xform;
    }

    // Item-to-item physics interaction (Repel / Bend Around or Lock to Surface)
    if (form.interaction === 'repel' || form.interaction === 'surface') {
      const tgt = resolveInteractionTarget(form);
      if (tgt) {
        const field = synthesizeTargetField(g, tgt);
        const strength = Math.max(0.05, Math.min(2.0, form.interactionStrength ?? 0.55));
        if (form.interaction === 'repel') {
          const rep = addNode(g, 'fieldRepel', { strength, reach: Math.min(2.0, strength * 1.15) });
          connect(g, { from: { node: tail.id, port: 'out' }, to: { node: rep.id, port: 'in' } });
          connect(g, { from: { node: field.id, port: 'out' }, to: { node: rep.id, port: 'field' } });
          tail = rep;
        } else {
          const anc = addNode(g, 'anchor', { strength: Math.max(0.1, Math.min(1, strength)) });
          connect(g, { from: { node: tail.id, port: 'out' }, to: { node: anc.id, port: 'in' } });
          connect(g, { from: { node: field.id, port: 'out' }, to: { node: anc.id, port: 'field' } });
          tail = anc;
        }
      }
    }

    const matNode = addMaterialNode(g, form.material, form.color, form.glow);
    applyPublishedPins(matNode, form.label, form.published, {
      color: 'albedo',
      glow: 'glow',
    });
    wireMeshAndMaterial(tail, matNode);
  }

  // 3. Boolean SDF Sculptures (solid marched SDF surface or SDF crystalline scatter)
  const sdfs = activeItems.filter((it): it is CreatorSdfItem => it.kind === 'sdf').slice(0, 3);
  for (const sdf of sdfs) {
    let fieldNode = addNode(g, 'sdfShape', {
      shape: sdf.sdfKind,
      size: Math.max(0.08, Math.min(3, sdf.radius * sdf.scale)),
      x: Math.max(-3, Math.min(3, sdf.position[0])),
      y: Math.max(-1, Math.min(4, sdf.position[1] + 0.94)),
      z: Math.max(-3, Math.min(3, sdf.position[2])),
    });
    if (sdf.warpKind !== 'none' && sdf.warpAmount > 0.001) {
      const warp = addNode(g, 'sdfWarp', { mode: sdf.warpKind, amount: sdf.warpAmount });
      connect(g, { from: { node: fieldNode.id, port: 'out' }, to: { node: warp.id, port: 'in' } });
      applyPublishedPins(warp, sdf.label, sdf.published, { warpAmount: 'amount' });
      fieldNode = warp;
    }
    let tail: GraphNode;
    if (sdf.outputMode === 'scatter') {
      tail = addNode(g, 'sdfScatter', { count: 900, spread: sdf.radius * 1.4 });
      connect(g, { from: { node: fieldNode.id, port: 'out' }, to: { node: tail.id, port: 'field' } });
      if (sdf.turn !== 0) {
        const xform = addNode(g, 'transform', { x: 0, y: 0, z: 0, scale: 1, turn: Number(((sdf.turn * Math.PI) / 180).toFixed(4)) });
        connect(g, { from: { node: tail.id, port: 'out' }, to: { node: xform.id, port: 'in' } });
        tail = xform;
      }
    } else {
      tail = addNode(g, 'sdfSurface', {
        detail: sdf.detail,
        extent: Math.max(0.9, sdf.radius * sdf.scale * 1.85 + Math.max(Math.abs(sdf.position[0]), Math.abs(sdf.position[2]))),
      });
      connect(g, { from: { node: fieldNode.id, port: 'out' }, to: { node: tail.id, port: 'field' } });
    }
    const matNode = addMaterialNode(g, sdf.material, sdf.color, sdf.glow);
    applyPublishedPins(matNode, sdf.label, sdf.published, { color: 'albedo', glow: 'glow' });
    wireMeshAndMaterial(tail, matNode);
  }

  // 4. GPU Particle Field (4M particles) OR Volumetric Dust Swarm
  const ptItem = activeItems.find((it): it is CreatorParticlesItem => it.kind === 'particles');
  if (ptItem) {
    if (ptItem.engine === 'field') {
      const hub = addNode(g, 'particleField', {
        count: Math.min(1_000_000, Math.max(10_000, ptItem.count)),
        speed: Math.max(0.1, Math.min(3, ptItem.flow * 2.1)),
        centerY: Math.max(-1, Math.min(5, ptItem.position[1] + 1.2)),
        volume: Math.max(0.8, Math.min(6, ptItem.spread * 0.75 * ptItem.scale)),
      });
      applyPublishedPins(hub, ptItem.label, ptItem.published, { flow: 'speed' });
      const emitter = addNode(g, 'pointSet', {
        shape: ptItem.emitterShape ?? 'knot',
        size: Math.max(0.3, Math.min(4, ptItem.spread * 0.42 * ptItem.scale)),
        centerY: Math.max(-1, Math.min(5, ptItem.position[1] + 1.2)),
        offsetX: ptItem.position[0],
      });
      connect(g, { from: { node: emitter.id, port: 'out' }, to: { node: hub.id, port: 'emitter' } });

      // Forces
      const flowForce = addNode(g, 'pFlow', { amount: Math.min(3, ptItem.flow), scale: 1.1 });
      connect(g, { from: { node: flowForce.id, port: 'out' }, to: { node: hub.id, port: 'forces' } });
      if (ptItem.forceMode === 'swirl') {
        const sw = addNode(g, 'pSwirl', { strength: 1.2, pull: 0.25 });
        connect(g, { from: { node: sw.id, port: 'out' }, to: { node: hub.id, port: 'forces' } });
      } else if (ptItem.forceMode === 'flock') {
        const fl = addNode(g, 'pFlock', { agents: 120_000, align: 1.2, cohesion: 0.45, separation: 0.7, maxSpeed: 2.2 });
        connect(g, { from: { node: fl.id, port: 'out' }, to: { node: hub.id, port: 'forces' } });
      } else if (ptItem.forceMode === 'fluid') {
        const sph = addNode(g, 'pFluid', { agents: 60_000, pressure: 1.2, viscosity: 0.25 });
        connect(g, { from: { node: sph.id, port: 'out' }, to: { node: hub.id, port: 'forces' } });
      } else if (ptItem.forceMode === 'gravity') {
        const gr = addNode(g, 'pGravity', { gravity: -2.4, floor: 0, bounce: 0.65, drag: 0.12 });
        connect(g, { from: { node: gr.id, port: 'out' }, to: { node: hub.id, port: 'forces' } });
      } else if (ptItem.forceMode === 'atoms') {
        const at = addNode(g, 'pAtoms', { count: 3, shells: 3, orbit: 0.45 });
        connect(g, { from: { node: at.id, port: 'out' }, to: { node: hub.id, port: 'forces' } });
      }
      if (ptItem.interaction === 'attract') {
        const tgt = resolveInteractionTarget(ptItem);
        const att = addNode(g, 'pNuclei', {
          count: 2,
          pull: Math.min(6, 1.8 * (ptItem.interactionStrength ?? 1)),
          orbit: 1.1,
          centerY: tgt ? Math.max(-1, Math.min(5, tgt.position[1] + 0.94)) : 1.1,
          spread: 0.85,
        });
        connect(g, { from: { node: att.id, port: 'out' }, to: { node: hub.id, port: 'forces' } });
      }

      // Render mode & Hair/Fabric/Mirror/Glass particle coat
      const coat = ptItem.particleCoat ?? 'standard';
      const rType =
        coat === 'hair' ? 'pWires'
          : coat === 'fabric' || coat === 'mirror' || coat === 'glass' ? 'pSpheres'
          : ptItem.renderMode === 'spheres' ? 'pSpheres'
          : ptItem.renderMode === 'wires' ? 'pWires'
          : ptItem.renderMode === 'connectors' ? 'pConnectors'
          : ptItem.renderMode === 'puffs' ? 'pPuffs'
          : 'pGrains';
      const rNode = addNode(g, rType);
      connect(g, { from: { node: rNode.id, port: 'out' }, to: { node: hub.id, port: 'render' } });
      if (coat === 'mirror') {
        const fin = addNode(g, 'pMirror', { tint: ptItem.color, roughness: 0.03 });
        connect(g, { from: { node: fin.id, port: 'out' }, to: { node: hub.id, port: 'finish' } });
      } else if (coat === 'glass') {
        const fin = addNode(g, 'pGlass', { tint: ptItem.color, ior: 1.52, absorption: 0.45, roughness: 0.02 });
        connect(g, { from: { node: fin.id, port: 'out' }, to: { node: hub.id, port: 'finish' } });
      } else if (coat === 'fabric') {
        const coatNode = addNode(g, 'pCoat', { metal: 0.02, roughness: 0.86, coat: 0.15, glow: 0.12 });
        const lit = addNode(g, 'pMatter', { albedo: 1.15, sky: 0.35, rim: 1.35, grain: 0.55 });
        const pal = addNode(g, 'pPalette', { mode: 'marble', a: ptItem.color, b: [36, 26, 48], c: [242, 232, 220] });
        connect(g, { from: { node: coatNode.id, port: 'out' }, to: { node: hub.id, port: 'finish' } });
        connect(g, { from: { node: lit.id, port: 'out' }, to: { node: hub.id, port: 'finish' } });
        connect(g, { from: { node: pal.id, port: 'out' }, to: { node: hub.id, port: 'finish' } });
      } else if (coat === 'hair') {
        const lit = addNode(g, 'pMatter', { albedo: 1.05, sky: 0.32, rim: 1.75, grain: 0.42 });
        const pal = addNode(g, 'pPalette', { mode: 'gradient', a: ptItem.color, b: [255, 226, 198], c: [42, 24, 38] });
        connect(g, { from: { node: lit.id, port: 'out' }, to: { node: hub.id, port: 'finish' } });
        connect(g, { from: { node: pal.id, port: 'out' }, to: { node: hub.id, port: 'finish' } });
      } else {
        const pal = addNode(g, 'pPalette', { mode: 'gradient', a: ptItem.color, b: [255, 255, 255], c: [38, 52, 88] });
        connect(g, { from: { node: pal.id, port: 'out' }, to: { node: hub.id, port: 'finish' } });
      }
      connect(g, { from: { node: hub.id, port: 'out' }, to: { node: out.id, port: 'field' } });
    } else {
      const pNode = addNode(g, 'particleSwarm', {
        count: ptItem.count,
        centerY: Math.max(-1, Math.min(5, ptItem.position[1] + 0.9)),
        spread: ptItem.spread * ptItem.scale,
        height: Math.max(0.5, ptItem.spread * 0.72 * ptItem.scale),
        size: ptItem.size,
        flow: ptItem.flow,
        color: ptItem.color,
      });
      applyPublishedPins(pNode, ptItem.label, ptItem.published, {
        count: 'count',
        size: 'size',
        flow: 'flow',
        color: 'color',
      });
      connect(g, { from: { node: pNode.id, port: 'out' }, to: { node: out.id, port: 'particles' } });
    }
  }

  // 5. Zero-G Goo (auto-collides with Stage Surface spheres when interaction === 'collide')
  const gooItem = activeItems.find((it): it is CreatorGooItem => it.kind === 'goo');
  if (gooItem) {
    const gNode = addNode(g, 'goo', {
      finish: gooItem.finish,
      motion: gooItem.motion,
      count: gooItem.count,
      spread: gooItem.spread * gooItem.scale,
      swirl: gooItem.swirl,
      centerY: Math.max(-1, Math.min(5, gooItem.position[1] + 1.05)),
      colorA: gooItem.colorA,
      colorB: gooItem.colorB,
      centre: gooItem.centre,
      background: 'stage',
    });
    applyPublishedPins(gNode, gooItem.label, gooItem.published, {
      swirl: 'swirl',
      spread: 'spread',
      colorA: 'colorA',
      colorB: 'colorB',
    });
    connect(g, { from: { node: gNode.id, port: 'out' }, to: { node: out.id, port: 'goo' } });
  }

  // 6. XPBD GPU Cloth Sheets (draped velvet/silk/fabric curtains or flat cloths with real wind & SSS)
  const cloths = activeItems.filter((it): it is CreatorClothItem => it.kind === 'cloth').slice(0, 3);
  for (const cloth of cloths) {
    const finishKey = cloth.finish.startsWith('cloth-') ? cloth.finish.slice(6) : cloth.finish;
    const cNode = addNode(g, 'clothSheet', {
      x: cloth.position[0],
      y: Math.max(0.5, cloth.position[1]),
      z: cloth.position[2],
      width: Math.max(0.4, Math.min(6, (cloth.width ?? 2.4) * cloth.scale)),
      drop: Math.max(0.4, Math.min(5, (cloth.drop ?? 2.1) * cloth.scale)),
      pin: cloth.pin,
      lay: cloth.lay ?? 'hang',
      windX: cloth.wind,
      windZ: cloth.windZ ?? 0.85,
      stretch: Math.max(0, Math.min(1, cloth.stretch)),
      bend: Math.max(0, Math.min(1, cloth.bend)),
      albedo: cloth.color,
      roughness: cloth.roughness ?? 0.48,
      metallic: cloth.metallic ?? 0,
      sss: cloth.sss ?? 0.38,
      finish: finishKey || 'velvet',
      finishAmount: 0.72,
    });
    applyPublishedPins(cNode, cloth.label, cloth.published, {
      wind: 'windX',
      windZ: 'windZ',
      bend: 'bend',
      color: 'albedo',
    });
    connect(g, { from: { node: cNode.id, port: 'out' }, to: { node: out.id, port: 'cloth' } });
  }

  // 7. MLS-MPM Liquid Pour
  const liqItem = activeItems.find((it): it is CreatorLiquidItem => it.kind === 'liquid');
  if (liqItem) {
    const lNode = addNode(g, 'matterSystem', {
      preset: liqItem.preset,
      style: liqItem.style,
      viscosity: liqItem.viscosity,
      pour: liqItem.pour,
      stageCollision: liqItem.interaction !== 'pass' && liqItem.stageCollision,
      liquidSurface: liqItem.liquidSurface,
      liquidColour: liqItem.color,
      backdrop: 'black',
    });
    applyPublishedPins(lNode, liqItem.label, liqItem.published, {
      viscosity: 'viscosity',
      pour: 'pour',
      color: 'liquidColour',
    });
    connect(g, { from: { node: lNode.id, port: 'out' }, to: { node: out.id, port: 'matter' } });
  }

  // 8. Stage Surfaces (Mirror floor, Plinths, Fabric/Hair/Mirror Orbs — also act as Goo colliders!)
  const surfaces = activeItems.filter((it): it is CreatorSurfaceItem => it.kind === 'surface').slice(0, 6);
  for (const surf of surfaces) {
    if (surf.furCoat && surf.shape === 'sphere') {
      // Promote a hairy sphere to a smooth indexed scalp mesh so Astra's GPU Strand Hair grows right off it!
      let scalp: GraphNode = addNode(g, 'v3-soft-signal', {
        part: 'Coat',
        size: Math.max(0.45, Math.min(1.8, surf.sizeX * surf.scale * 2.0)),
        cold: surf.color,
        hot: surf.color,
        trim: surf.color,
      });
      if (surf.position[0] !== 0 || surf.position[1] !== 0 || surf.position[2] !== 0 || surf.turn !== 0) {
        const xf = addNode(g, 'transform', {
          x: surf.position[0],
          y: surf.position[1] - 0.16,
          z: surf.position[2],
          scale: 1,
          turn: Number(((surf.turn * Math.PI) / 180).toFixed(4)),
        });
        connect(g, { from: { node: scalp.id, port: 'out' }, to: { node: xf.id, port: 'in' } });
        scalp = xf;
      }
      const mat = addMaterialNode(g, surf.material && surf.material !== 'custom' ? surf.material : 'velvet', surf.color, surf.glow);
      wireMeshAndMaterial(scalp, mat);
      continue;
    }
    const finish = surfaceFinishForPreset(surf.material);
    const isFabric = surf.material && surf.material !== 'custom' && FABRIC_PRESETS.has(surf.material);
    const sNode = addNode(g, 'stageSurface', {
      shape: surf.shape,
      x: surf.position[0],
      y: surf.position[1],
      z: surf.position[2],
      scaleX: surf.sizeX * surf.scale,
      scaleY: surf.sizeY * surf.scale,
      scaleZ: surf.sizeZ * surf.scale,
      spin: scene.perfectLoop ? 0 : surf.spin,
      albedo: surf.color,
      metallic: isFabric ? 0.02 : surf.metallic,
      roughness: isFabric ? 0.85 : surf.roughness,
      glow: surf.glow,
      finish,
      finishAmount: finish !== 'polished' ? 0.85 : 0.6,
    });
    connect(g, { from: { node: sNode.id, port: 'out' }, to: { node: out.id, port: 'surfaces' } });
  }

  // (Visual v3 Hero Generators were emitted in step 1b above so Hair Ball stays primary scalp)

  // 9. 3D Models, Gaussian Splats, SVGs, or 3D Text
  const medias = activeItems.filter((it): it is CreatorMediaItem => it.kind === 'media').slice(0, 4);
  for (const m of medias) {
    const textAnim = m.textAnim ?? 'none';
    const effectiveSpin =
      m.mediaKind === 'text' && textAnim === 'turntable' && Math.abs(m.spin) < 0.01
        ? 0.55
        : (scene.perfectLoop && m.mediaKind !== 'text' ? 0 : m.spin);
    const mNode = addNode(g, 'mediaForm', {
      kind: m.mediaKind,
      source: m.source,
      text: m.text || 'GHOST',
      font: m.font || 'Helvetica Neue, sans-serif',
      weight: m.fontWeight ?? 700,
      x: m.position[0],
      y: m.position[1],
      z: m.position[2],
      scale: m.scale,
      turn: Number(((m.turn * Math.PI) / 180).toFixed(4)),
      spin: effectiveSpin,
      depth: m.depth ?? 0.08,
      material: m.textLook || 'chrome',
      bevelMaterial: m.bevelLook || '',
      sideMaterial: m.sideLook || '',
      color: m.color ?? [255, 168, 92],
      glow: m.glow ?? 1.2,
      bevel: m.bevel ?? 0.22,
      music: m.audioBreath ?? 0.35,
      splatFx: m.splatFx ?? 'none',
      splatFxDrive: m.splatFxDrive ?? 'lfo',
      splatFxAmount: m.splatFxAmount ?? 0.65,
      splatFxRate: m.splatFxRate ?? 0.45,
      splatFxShape: m.splatFxShape ?? 0,
      splatStyle: m.splatStyle ?? 'splats',
      splatPointScale: m.splatPointScale ?? 1.0,
      splatFlow: m.splatFlow ?? 0,
      splatCurl: m.splatCurl ?? 0.004,
      splatCurlScale: m.splatCurlScale ?? 2.5,
      splatShardSize: m.splatShardSize ?? 0.07,
      splatShardSpin: m.splatShardSpin ?? 2.4,
      splatRelight: m.splatRelight ?? 1.0,
      splatRoughness: m.splatRoughness ?? 0.45,
      splatSpecular: m.splatSpecular ?? 0.5,
      splatBakedGain: m.splatBakedGain ?? 1.0,
      splatSubsurface: m.splatSubsurface ?? 0.25,
      splatCoreAlpha: m.splatCoreAlpha ?? 0.5,
      modelDeform: m.modelDeform ?? 'none',
      modelDeformIntensity: m.modelDeformIntensity ?? 0.5,
      modelDeformSpeed: m.modelDeformSpeed ?? 1.0,
      modelDeformScale: m.modelDeformScale ?? 2.0,
      modelDeformSpread: m.modelDeformSpread ?? 1.0,
      modelDeformAxis: m.modelDeformAxis ?? 'all',
      modelLook: m.modelLook ?? 'source',
      modelFinish: m.modelFinish ?? 'own',
      modelColor: m.modelColor ?? [220, 224, 232],
      modelRimColor: m.modelRimColor ?? [80, 200, 255],
      modelAuxColor: m.modelAuxColor ?? [255, 120, 24],
      modelRoughness: m.modelRoughness ?? 0.45,
      modelMetallic: m.modelMetallic ?? 0,
      modelGlow: m.modelGlow ?? 0,
      modelParamA: m.modelParamA ?? (m.modelLook === 'hologram' ? 2.0 : m.modelLook === 'toon' ? 4.0 : m.modelLook === 'dissolve' ? 0.45 : m.modelLook === 'fresnel' ? 2.2 : 1.5),
      modelParamB: m.modelParamB ?? (m.modelLook === 'hologram' ? 30.0 : m.modelLook === 'dissolve' ? 0.08 : 1.0),
      modelGlitch: m.modelGlitch ?? 0,
      pitch: Number(((m.pitch * Math.PI) / 180).toFixed(4)),
      roll: Number(((m.roll * Math.PI) / 180).toFixed(4)),
    });
    applyPublishedPins(mNode, m.label, m.published, {
      posX: 'x',
      posY: 'y',
      posZ: 'z',
      scale: 'scale',
      turn: 'turn',
      pitch: 'pitch',
      roll: 'roll',
      spin: 'spin',
      depth: 'depth',
      bevel: 'bevel',
      color: 'color',
      glow: 'glow',
      audioBreath: 'music',
      splatFxAmount: 'splatFxAmount',
      splatFxRate: 'splatFxRate',
      splatFlow: 'splatFlow',
      splatCurl: 'splatCurl',
      splatCurlScale: 'splatCurlScale',
      splatPointScale: 'splatPointScale',
      splatRelight: 'splatRelight',
      splatBakedGain: 'splatBakedGain',
      splatSpecular: 'splatSpecular',
      splatCoreAlpha: 'splatCoreAlpha',
      modelDeformIntensity: 'modelDeformIntensity',
      modelDeformSpeed: 'modelDeformSpeed',
      modelDeformScale: 'modelDeformScale',
      modelDeformSpread: 'modelDeformSpread',
      modelColor: 'modelColor',
      modelRimColor: 'modelRimColor',
      modelAuxColor: 'modelAuxColor',
      modelRoughness: 'modelRoughness',
      modelMetallic: 'modelMetallic',
      modelGlow: 'modelGlow',
      modelParamA: 'modelParamA',
      modelParamB: 'modelParamB',
      modelGlitch: 'modelGlitch',
    });
    const useSculptPipeline =
      (m.mediaKind === 'text' || m.mediaKind === 'svg') &&
      (m.scatter || m.textStyle === 'sculpt' || (textAnim !== 'none' && textAnim !== 'turntable'));
    if (useSculptPipeline) {
      let tail: GraphNode = mNode;
      let outPort = 'shape';
      if (m.scatter) {
        const sc = addNode(g, 'scatter', { layout: m.scatterLayout, spread: 1.1, scale: 0.75, keep: 0.55 });
        connect(g, { from: { node: tail.id, port: outPort }, to: { node: sc.id, port: 'in' } });
        tail = sc;
        outPort = 'out';
      }
      if (textAnim !== 'none' && textAnim !== 'turntable') {
        const amt = Math.max(0.02, Math.min(1.5, m.textAnimAmount ?? 0.25));
        const defType = textAnim === 'wave' ? 'standingWave' : textAnim;
        const defVals: Record<string, ParamValue> =
          defType === 'standingWave' ? { amplitude: amt * 0.45, speed: 2.0 }
            : defType === 'twist' ? { amount: amt * 6 }
            : defType === 'curl' ? { amount: amt * 0.5, scale: 1.5, speed: 0.35 }
            : defType === 'vortex' ? { swirl: amt * 7, speed: 0.45 }
            : defType === 'shatter' ? { amount: amt * 0.85, spin: 0.4 }
            : { amount: amt * 0.75 };
        const defNode = addNode(g, defType, defVals);
        if (connect(g, { from: { node: tail.id, port: outPort }, to: { node: defNode.id, port: 'in' } })) {
          tail = defNode;
          outPort = 'out';
        }
      }
      const mat = addMaterialNode(g, m.material ?? 'chrome', m.color ?? [255, 168, 92], m.glow ?? 1.2);
      const dress = addNode(g, 'dressForm');
      connect(g, { from: { node: tail.id, port: outPort }, to: { node: dress.id, port: 'in' } });
      connect(g, { from: { node: mat.id, port: 'out' }, to: { node: dress.id, port: 'material' } });
      connect(g, { from: { node: dress.id, port: 'out' }, to: { node: out.id, port: 'forms' } });
    } else {
      connect(g, { from: { node: mNode.id, port: 'out' }, to: { node: out.id, port: 'media' } });
    }
  }

  // 9b. 3D Light Painting in Space (VR-style sculptural light ribbons)
  const lightPaints = activeItems.filter((it): it is CreatorLightPaintItem => it.kind === 'lightpaint').slice(0, 3);
  for (const lp of lightPaints) {
    const strokesJson = serializeLightPaintStrokes(lp.strokes);
    let lpNode: GraphNode = addNode(g, 'lightPaint3d', {
      brushStyle: lp.brushStyle,
      animMode: lp.animMode,
      symmetry: Math.max(1, Math.min(8, Math.round(lp.symmetry || 1))),
      widthScale: Math.max(0.2, Math.min(3.0, lp.widthScale || 1)),
      glow: Math.max(0.1, Math.min(6.0, lp.glow || 1.8)),
      speed: Math.max(-4, Math.min(4, lp.speed ?? 1)),
      audioDrive: Math.max(0, Math.min(2, lp.audioDrive ?? 0.65)),
      strokesData: strokesJson,
    });
    applyPublishedPins(lpNode, lp.label, lp.published, {
      glow: 'glow',
      widthScale: 'widthScale',
      speed: 'speed',
      audioDrive: 'audioDrive',
    });
    const needsLpXf =
      lp.position[0] !== 0 ||
      lp.position[1] !== 0 ||
      lp.position[2] !== 0 ||
      lp.turn !== 0 ||
      Math.abs(lp.scale - 1) > 0.001;
    if (needsLpXf) {
      const xf = addNode(g, 'transform', {
        x: lp.position[0],
        y: lp.position[1],
        z: lp.position[2],
        scale: Math.max(0.2, Math.min(3, lp.scale)),
        turn: Number(((lp.turn * Math.PI) / 180).toFixed(4)),
      });
      connect(g, { from: { node: lpNode.id, port: 'out' }, to: { node: xf.id, port: 'in' } });
      lpNode = xf;
    }
    const lpMatPreset: CreatorMaterialPreset =
      lp.material
        ?? (lp.brushStyle === 'chrome-tube' || lp.brushStyle === 'braided-helix' ? 'chrome'
          : lp.brushStyle === 'iridescent-silk' || lp.brushStyle === 'goo-metaballs' ? 'oilslick'
          : lp.brushStyle === 'prism-crystal' ? 'diffraction'
          : lp.brushStyle === 'bio-tentacle' ? 'pearl'
          : 'neon');
    const lpMat = addMaterialNode(g, lpMatPreset, lp.brushColor ?? [54, 232, 255], Math.max(0.4, lp.glow));
    wireMeshAndMaterial(lpNode, lpMat);

    // Emit REAL disconnected 3D GPU particles whenever any stroke uses Particle, Fire, Aurora, Lightning, or Goo!
    const hasParticleStrokes =
      strokeNeedsParticles(lp.brushStyle) ||
      lp.strokes.some((st) => strokeNeedsParticles(st.brushStyle ?? lp.brushStyle));
    if (hasParticleStrokes && meshIndex < 8) {
      let ptNode: GraphNode = addNode(g, 'lightPaintParticles', {
        brushStyle: lp.brushStyle,
        count: 1800,
        symmetry: Math.max(1, Math.min(8, Math.round(lp.symmetry || 1))),
        widthScale: Math.max(0.2, Math.min(3.0, lp.widthScale || 1)),
        glow: Math.max(0.2, Math.min(6.0, lp.glow || 1.8)),
        speed: Math.max(-4, Math.min(4, lp.speed ?? 1)),
        audioDrive: Math.max(0, Math.min(2, lp.audioDrive ?? 0.65)),
        strokesData: strokesJson,
      });
      if (needsLpXf) {
        const xfP = addNode(g, 'transform', {
          x: lp.position[0],
          y: lp.position[1],
          z: lp.position[2],
          scale: Math.max(0.2, Math.min(3, lp.scale)),
          turn: Number(((lp.turn * Math.PI) / 180).toFixed(4)),
        });
        connect(g, { from: { node: ptNode.id, port: 'out' }, to: { node: xfP.id, port: 'in' } });
        ptNode = xfP;
      }
      const ptMat = addMaterialNode(g, lp.material ?? (lp.brushStyle === 'goo-metaballs' ? 'oilslick' : 'glitter'), lp.brushColor ?? [54, 232, 255], Math.max(1.2, lp.glow));
      wireMeshAndMaterial(ptNode, ptMat);
    }
  }

  // Fallback if all items hidden/deleted and no Passage/Ink World is active:
  // emit an invisible micro-anchor off-camera so the graph compiles cleanly as a truly blank 3D slate!
  if (
    resolvedWorld.mode === 'studio' &&
    lenses.length === 0 &&
    forms.length === 0 &&
    sdfs.length === 0 &&
    !ptItem &&
    !gooItem &&
    cloths.length === 0 &&
    !liqItem &&
    surfaces.length === 0 &&
    v3Worlds.length === 0 &&
    medias.length === 0 &&
    lightPaints.length === 0
  ) {
    const blankAnchor = addNode(g, 'stageSurface', {
      shape: 'sphere',
      x: 0,
      y: -50,
      z: 0,
      scaleX: 0.001,
      scaleY: 0.001,
      scaleZ: 0.001,
      spin: 0,
      albedo: [0, 0, 0],
      metallic: 0,
      roughness: 1,
      glow: 0,
    });
    connect(g, { from: { node: blankAnchor.id, port: 'out' }, to: { node: out.id, port: 'surfaces' } });
  }

  // 10. Lights (Spots & LTC Area Lights)
  const enabledLights = scene.lights.filter((l) => l.enabled);
  const srgb255 = (lin?: Vec3): [number, number, number] =>
    lin
      ? ([0, 1, 2].map((i) => Math.round(Math.pow(Math.max(0, Math.min(1, lin[i])), 1 / 2.2) * 255)) as [number, number, number])
      : [255, 236, 212];
  for (const l of enabledLights.slice(0, 8)) {
    if (l.kind === 'spot') {
      const spotLin = l.color ?? (l.kelvin !== undefined ? kelvinToLinearRgb(l.kelvin) : undefined);
      const n = addNode(g, 'spotlight', {
        x: l.position[0],
        y: l.position[1],
        z: l.position[2],
        targetX: l.target[0],
        targetY: l.target[1],
        targetZ: l.target[2],
        color: srgb255(spotLin),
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
        roll: Number((((l.roll ?? 0) * Math.PI) / 180).toFixed(4)),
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

  // 11. Environment (Physical Sky or IBL Room + Mirror Room)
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
    const mirrorActive = (scene.optics.mirrorFloor ?? 'off') !== 'off' || !!scene.optics.mirrorCeiling;
    const env = addNode(g, 'environment', {
      kind: scene.environment.preset ?? 'studio-softbox',
      intensity: scene.environment.intensity ?? 1.0,
      strips: 6,
      ssr: scene.optics.ssr ?? 0,
      mirrorRoom: mirrorActive,
      mirrorFloor: scene.optics.mirrorFloor ?? 'off',
      mirrorCeiling: !!scene.optics.mirrorCeiling,
    });
    connect(g, { from: { node: env.id, port: 'out' }, to: { node: out.id, port: 'environment' } });
  }

  // 11b. Animated 360° Procedural 3D Skydome / Cubemap
  if (scene.skydome && scene.skydome.mode && scene.skydome.mode !== 'none') {
    const sk = { ...defaultSkydomeConfig(scene.skydome.mode), ...scene.skydome };
    const skyNode = addNode(g, 'skydome', {
      mode: sk.mode,
      intensity: sk.intensity ?? 1.15,
      speed: sk.speed ?? 1.0,
      rotation: sk.rotation ?? 0,
      scale: sk.scale ?? 1.0,
      colorA: sk.colorA ?? [36, 245, 178],
      colorB: sk.colorB ?? [128, 64, 255],
      colorC: sk.colorC ?? [6, 12, 32],
    });
    applyPublishedPins(skyNode, '3D Skydome', scene.publishedGlobal, {
      skydomeIntensity: 'intensity',
      skydomeSpeed: 'speed',
      skydomeRotation: 'rotation',
    });
    connect(g, { from: { node: skyNode.id, port: 'out' }, to: { node: out.id, port: 'skydome' } });
  }

  // 12. Cinema Optics, Next-Gen GI, Haze, Art Medium, Fur, Post FX
  const toneStr = scene.optics.tone === 'punchy' ? '1' : scene.optics.tone === 'soft' ? '2' : '0';
  const lensFx = addNode(g, 'opticalLens', {
    halation: scene.optics.halation,
    starburst: scene.optics.starburst,
    catsEye: scene.optics.catsEye,
    denoise: scene.optics.denoise ?? 0.42,
    streak: scene.optics.streak,
    dispersion: scene.optics.dispersion,
    vignette: scene.optics.vignette,
    sssss: scene.optics.sssss ?? 0,
    hrcGi: scene.optics.hrcGi ?? 0,
    nrcGi: scene.optics.nrcGi ?? 0,
    caustics: scene.optics.caustics,
    causticStrength: 1.35,
    shutter: scene.camera.shutter ?? 0,
    maxCoc: scene.camera.maxCoc ?? 13,
    cinematic: !!scene.optics.cinematic,
    grain: scene.optics.grain ?? 0.14,
    tone: toneStr,
  });
  applyPublishedPins(lensFx, 'Optics', scene.publishedGlobal, {
    halation: 'halation',
    starburst: 'starburst',
    catsEye: 'catsEye',
    denoise: 'denoise',
  });
  connect(g, { from: { node: lensFx.id, port: 'out' }, to: { node: out.id, port: 'opticalLens' } });

  if (scene.optics.haze > 0.001) {
    const haze = addNode(g, 'smoke', { haze: scene.optics.haze });
    connect(g, { from: { node: haze.id, port: 'out' }, to: { node: out.id, port: 'smoke' } });
  }
  if (scene.artMedium !== 'none' || scene.artConfig?.painterlySplats) {
    const ac = { ...defaultArtConfig(), ...(scene.artConfig ?? {}) };
    const art = addNode(g, 'artMedium', {
      mode: scene.artMedium,
      amount: scene.artMediumStrength,
      strokeSize: ac.strokeScale,
      impasto: ac.relief,
      edgeInk: ac.inkWeight,
      paperGrain: ac.paperGrain,
      boilFps: ac.boilFps,
      pigmentMix: ac.pigment,
      painterlySplats: ac.painterlySplats,
      splatCount: ac.splatCount,
      splatSize: ac.splatSize,
    });
    applyPublishedPins(art, 'Art Medium', scene.publishedGlobal, { artMediumStrength: 'amount', artInkWeight: 'edgeInk' });
    connect(g, { from: { node: art.id, port: 'out' }, to: { node: out.id, port: 'artMedium' } });
  }
  const anyItemFur = activeItems.some((it) => 'furCoat' in it && it.furCoat);
  if (scene.furEnabled || anyItemFur) {
    const fc = { ...defaultFurConfig(), ...(scene.furConfig ?? {}) };
    const fur = addNode(g, 'hairFur', {
      enabled: true,
      mode: fc.mode,
      plume: fc.plume,
      length: fc.length || scene.furLength || 0.42,
      density: fc.density,
      thickness: fc.thickness,
      taper: fc.taper,
      clump: fc.clump,
      stiffness: fc.stiffness,
      gravity: fc.gravity,
      curl: fc.curl,
      windStrength: fc.windStrength ?? scene.furSway ?? 0.55,
      windFreq: fc.windFreq,
      rootColor: fc.rootColor,
      tipColor: fc.tipColor,
      roughness: fc.roughness,
      shift: fc.shift,
      glowWave: fc.glowWave ?? 0,
      glowSpeed: fc.glowSpeed ?? 1.8,
      glowFreq: fc.glowFreq ?? 2.4,
      glowColor: fc.glowColor ?? [46, 235, 255],
    });
    applyPublishedPins(fur, 'Hair / Fur', scene.publishedGlobal, {
      furLength: 'length',
      furWind: 'windStrength',
      furCurl: 'curl',
      furGlowWave: 'glowWave',
    });
    connect(g, { from: { node: fur.id, port: 'out' }, to: { node: out.id, port: 'fur' } });
  }
  let lastPicNode: { id: string } | null = null;
  if (scene.optics.postFx && scene.optics.postFx !== 'none') {
    const fx =
      scene.optics.postFx === 'feedback'
        ? addNode(g, 'feedback', { decay: 0.91, zoom: 0.14, turn: 0.08, drift: 0.2, hue: 0.06, mix: scene.optics.postFxMix ?? 0.65 })
        : addNode(g, 'warp', {
            mode: scene.optics.postFx === 'kaleido' ? '1' : scene.optics.postFx === 'prism-warp' ? '2' : '0',
            amount: 0.45,
            scale: 1.2,
            speed: scene.perfectLoop ? 0 : 0.45,
            segments: 6,
            mix: scene.optics.postFxMix ?? 0.65,
          });
    lastPicNode = fx;
  }
  if (scene.blueprint?.enabled) {
    const bpCfg = { ...defaultBlueprintConfig(), ...scene.blueprint };
    // True 3D CAD MBD Dimension Lines, Witness Extensions, Double-Headed Arrows, 0 Datum Triad, Notches & 3D Connectors
    const bpScale = Math.max(0.3, Math.min(2.2, bpCfg.boxScale ?? 1.0));
    const boxes3d = activeItems.slice(0, 6).map((it) => {
      const s = Math.max(0.25, Math.min(3.5, it.scale || 1)) * 0.72 * bpScale;
      const cx = it.position[0];
      const cy = it.position[1] + (it.kind === 'surface' && it.shape === 'plane' ? 0.05 : 0.85);
      const cz = it.position[2];
      const hx = it.kind === 'lens' && it.style === 'pill' ? s * 1.35 : s;
      const hy = it.kind === 'surface' && it.shape === 'plane' ? 0.06 : s;
      const hz = it.kind === 'lens' ? s * 0.48 : s;
      return {
        center: [Number(cx.toFixed(3)), Number(cy.toFixed(3)), Number(cz.toFixed(3))],
        half: [Number(hx.toFixed(3)), Number(hy.toFixed(3)), Number(hz.toFixed(3))],
      };
    });
    const cage = addNode(g, 'blueprintCage3d', {
      boxesJson: JSON.stringify(boxes3d),
      palette: String(bpCfg.palette),
      showAxes: bpCfg.showAxes,
      originX: bpCfg.originX * 3.0,
      originY: Math.max(0.02, 0.05 + bpCfg.originY * 2.0),
      showDimensions: bpCfg.showDimensions,
      showNotches: bpCfg.showNotches,
      notchDensity: bpCfg.notchDensity,
      connectorMode: String(bpCfg.connectorMode),
      boxStyle: String(bpCfg.boxStyle),
      showGrid: bpCfg.showGrid,
      gridDensity: bpCfg.gridDensity,
      lineWeight: bpCfg.lineWeight,
      audioPulse: bpCfg.audioPulse,
      mix: bpCfg.mix,
    });
    const cageMat = addMaterialNode(g, 'neon', [220, 240, 255], 1.6);
    wireMeshAndMaterial(cage, cageMat);

    // Optional 2D Blueprint Wash + Blob Tracking & Numeric Readouts
    if (bpCfg.show2dBlobHud || bpCfg.blueprintWash > 0.01) {
      const bp = addNode(g, 'blueprintHud', {
        mix: bpCfg.mix,
        blueprintWash: bpCfg.blueprintWash,
        palette: String(bpCfg.palette),
        trackMode: String(scene.perfectLoop ? 3 : bpCfg.trackMode),
        targetCount: bpCfg.show2dBlobHud ? bpCfg.targetCount : 1,
        threshold: bpCfg.threshold,
        follow: bpCfg.follow,
        drift: bpCfg.drift,
        showAxes: false,
        originX: bpCfg.originX,
        originY: bpCfg.originY,
        showDimensions: !!bpCfg.show2dBlobHud && bpCfg.showDimensions,
        showNotches: !!bpCfg.show2dBlobHud && bpCfg.showNotches,
        notchDensity: bpCfg.notchDensity,
        connectorMode: bpCfg.show2dBlobHud ? String(bpCfg.connectorMode) : '0',
        boxStyle: bpCfg.show2dBlobHud ? String(bpCfg.boxStyle) : '5',
        showGrid: false,
        gridDensity: bpCfg.gridDensity,
        showLabels: bpCfg.show2dBlobHud ? String(bpCfg.showLabels) : '0',
        lineWeight: bpCfg.lineWeight,
        boxScale: bpCfg.boxScale,
        audioPulse: bpCfg.audioPulse,
      });
      applyPublishedPins(bp, 'Blueprint', scene.publishedGlobal, {
        bpMix: 'mix',
        bpWash: 'blueprintWash',
        bpTargets: 'targetCount',
        bpNotchDensity: 'notchDensity',
        bpLineWeight: 'lineWeight',
        bpAudioPulse: 'audioPulse',
      });
      if (lastPicNode) {
        connect(g, { from: { node: lastPicNode.id, port: 'out' }, to: { node: bp.id, port: 'in' } });
      }
      lastPicNode = bp;
    }
  }
  if (lastPicNode) {
    connect(g, { from: { node: lastPicNode.id, port: 'out' }, to: { node: out.id, port: 'picture' } });
  }

  // 13. Cinema Camera Rig
  const loopOn = !!scene.perfectLoop;
  const loopDur = Math.max(4, Math.min(64, scene.loopDuration ?? 8));
  const cam = addNode(g, 'camera', {
    orbit: scene.camera.orbit,
    distance: scene.camera.distance,
    height: scene.camera.height,
    targetX: scene.camera.targetX ?? 0,
    targetY: scene.camera.targetY,
    targetZ: scene.camera.targetZ ?? 0,
    lens: scene.camera.lens,
    sensorWidth: scene.camera.sensorWidth ?? 36,
    roll: scene.camera.roll ?? 0,
    focus: scene.camera.autoFocus ? scene.camera.distance : scene.camera.focus,
    fStop: scene.camera.fStop,
    bloom: scene.optics.bloom,
    exposure: scene.optics.exposure,
    orbitSpeed: scene.camera.orbitSpeed,
    dolly: scene.camera.dolly ?? 0,
    dollyPeriod: loopOn ? loopDur : (scene.camera.dollyPeriod ?? 24),
    drift: loopOn ? 0 : (scene.camera.drift ?? 0),
  });
  applyPublishedPins(cam, 'Camera', scene.publishedGlobal, {
    orbitSpeed: 'orbitSpeed',
    dolly: 'dolly',
    drift: 'drift',
    distance: 'distance',
  });
  connect(g, { from: { node: cam.id, port: 'out' }, to: { node: out.id, port: 'camera' } });

  return layoutGraph(g);
}

// ── Visual Director Randomizer v2 (10 Compositional Directors · 24 Palettes) ──

const LENS_STYLES: OpticalLensStyle[] = ['biconvex', 'concave', 'toric', 'prism', 'droplet', 'pill', 'eye'];
const CLASSIC_FORM_TYPES: CreatorFormType[] = CREATOR_FORM_OPTIONS.filter((f) => f.category !== 'Frontier').map((f) => f.value);
const MOTIONS: CreatorMotionType[] = ['curl', 'twist', 'standingWave', 'radialWave', 'vortex', 'shatter', 'kickBurst'];
const MATERIALS: CreatorMaterialPreset[] = CREATOR_MATERIAL_OPTIONS.map((m) => m.value);
const FABRIC_MATERIALS: CreatorMaterialPreset[] = ['velvet', 'silk', 'satin', 'wool', 'felt', 'denim', 'linen'];
const LIGHTING_RIG_IDS: LightingRigId[] = [
  'fashion-softbox-studio',
  'caravaggio-chiaroscuro',
  'blade-runner-neon-rain',
  'cathedral-clerestory',
  'bioluminescent-abyss',
  'arena-truss-rig',
];

const ART_MEDIUMS_LOOP_SAFE: CreatorArtMedium[] = [
  'signal-ink', 'ink', 'charcoal', 'scratchboard', 'manga', 'sumi-e', 'pastel',
  'architect', 'oil', 'watercolor', 'cel', 'risograph', 'woodblock', 'stained-glass',
  'claymation', 'cyanotype', 'holo-scan', 'xray', 'thermal',
];

interface DirectorPalette {
  name: string;
  primary: [number, number, number];
  secondary: [number, number, number];
  tint: [number, number, number];
  particle: [number, number, number];
}

const PALETTES: DirectorPalette[] = [
  { name: 'Celadon Crown', primary: [210, 236, 224], secondary: [46, 132, 118], tint: [152, 242, 218], particle: [182, 255, 236] },
  { name: 'Solar Eclipse', primary: [255, 168, 62], secondary: [26, 28, 38], tint: [255, 198, 112], particle: [255, 224, 152] },
  { name: 'UV Orchid & Gold', primary: [186, 78, 255], secondary: [78, 24, 134], tint: [255, 188, 92], particle: [255, 122, 210] },
  { name: 'Swiss Vermilion', primary: [242, 244, 240], secondary: [24, 26, 30], tint: [252, 56, 32], particle: [255, 86, 54] },
  { name: 'Abyssal Cyan Coral', primary: [54, 228, 255], secondary: [255, 72, 128], tint: [122, 108, 255], particle: [140, 246, 255] },
  { name: 'Obsidian Kintsugi', primary: [28, 30, 38], secondary: [248, 206, 98], tint: [255, 226, 146], particle: [255, 212, 110] },
  { name: 'Glacial Sapphire', primary: [156, 214, 255], secondary: [22, 54, 128], tint: [194, 236, 255], particle: [212, 244, 255] },
  { name: 'Risograph Coral Teal', primary: [255, 96, 86], secondary: [22, 156, 168], tint: [255, 218, 126], particle: [88, 235, 224] },
  { name: 'Acid Chartreuse', primary: [198, 255, 58], secondary: [28, 36, 112], tint: [110, 255, 142], particle: [214, 255, 108] },
  { name: 'Crimson Lacquer', primary: [198, 24, 48], secondary: [32, 14, 22], tint: [255, 102, 122], particle: [255, 142, 112] },
  { name: 'Porcelain Daylight', primary: [244, 240, 232], secondary: [192, 178, 158], tint: [255, 232, 198], particle: [255, 246, 228] },
  { name: 'Verdigris Bronze', primary: [82, 196, 168], secondary: [138, 86, 54], tint: [148, 238, 212], particle: [242, 184, 120] },
  { name: 'Tokyo Neon Rain', primary: [255, 42, 156], secondary: [24, 210, 255], tint: [154, 86, 255], particle: [84, 232, 255] },
  { name: 'Desert Terracotta', primary: [224, 118, 72], secondary: [92, 46, 38], tint: [255, 186, 118], particle: [255, 214, 154] },
  { name: 'Indigo Woodblock', primary: [34, 62, 138], secondary: [232, 226, 212], tint: [236, 72, 52], particle: [146, 194, 255] },
  { name: 'Emerald Malachite', primary: [28, 186, 116], secondary: [16, 52, 46], tint: [128, 255, 192], particle: [196, 255, 168] },
  { name: 'Rose Quartz Silk', primary: [252, 182, 214], secondary: [134, 58, 102], tint: [255, 206, 232], particle: [255, 224, 240] },
  { name: 'Cobalt Blueprint', primary: [48, 122, 255], secondary: [12, 28, 86], tint: [188, 228, 255], particle: [224, 242, 255] },
  { name: 'Molten Basalt', primary: [42, 38, 44], secondary: [255, 86, 24], tint: [255, 148, 46], particle: [255, 192, 82] },
  { name: 'Iridescent Petrol', primary: [48, 112, 148], secondary: [152, 68, 192], tint: [92, 238, 216], particle: [176, 255, 232] },
  { name: 'Raw Linen & Ochre', primary: [226, 206, 174], secondary: [184, 126, 46], tint: [248, 212, 142], particle: [255, 234, 188] },
  { name: 'Amethyst Geode', primary: [138, 66, 218], secondary: [232, 222, 246], tint: [204, 146, 255], particle: [238, 196, 255] },
  { name: 'Arctic Aurora', primary: [62, 248, 192], secondary: [98, 72, 242], tint: [124, 255, 224], particle: [182, 146, 255] },
  { name: 'Silver Mercury', primary: [222, 228, 238], secondary: [72, 82, 102], tint: [198, 222, 255], particle: [238, 244, 255] },
];

const ADJ = [
  'Solar', 'Fractal', 'Abyssal', 'Velvet', 'Obsidian', 'Kintsugi', 'Chromatic', 'Aether',
  'Lumen', 'Brutalist', 'Quartz', 'Gerstner', 'Menger', 'Hyperbolic', 'Astral', 'Cobalt',
  'Indigo', 'Emerald', 'Tectonic', 'Crystalline',
];
const NOUN = [
  'Cathedral', 'Orrery', 'Horizon', 'Reef', 'Megastructure', 'Monolith', 'Flora', 'Gasket',
  'Tempest', 'Mycelium', 'Sanctuary', 'Refractor', 'Dune', 'Nexus', 'Atoll', 'Citadel',
  'Spire', 'Crown', 'Basalt', 'Archive',
];

type DirectorArchetype =
  | 'fractal-cathedral'
  | 'terrain-horizon'
  | 'organic-reef'
  | 'illustrative-print'
  | 'optical-atelier'
  | 'swarm-cosmos'
  | 'kinetic-hair'
  | 'brutalist-megalith'
  | 'boolean-sdf'
  | 'v3-flagship-remix';

type ShotArchetype = 'macro' | 'hero' | 'wide-epic' | 'worms-eye' | 'top-down' | 'dutch';

/** Generate a fresh, radically diverse, coherent 3D Specter — preserving all locked items! */
export function randomizeCreatorScene(
  current: CreatorScene,
  options: { style: CreatorRandomStyle; intensity: CreatorRandomIntensity; seed: number },
): CreatorScene {
  const rand = prng(options.seed);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length) % arr.length];
  const range = (lo: number, hi: number) => Number((lo + rand() * (hi - lo)).toFixed(2));
  const palette = pick(PALETTES);
  const wildFactor = options.intensity === 'subtle' ? 0.6 : options.intensity === 'balanced' ? 0.92 : 1.22;
  const loopOnly = !!current.perfectLoop;
  const loopDur = current.loopDuration ?? 8;

  const kept: CreatorItem[] = current.items.filter((it) => it.locked).map((it) => JSON.parse(JSON.stringify(it)));
  const items: CreatorItem[] = [...kept];

  const makeRandLens = (pos: Vec3, styleOverride?: OpticalLensStyle): CreatorLensItem => {
    const style = styleOverride ?? pick(LENS_STYLES);
    return createLensItem(style, {
      position: pos,
      radius: range(0.38, 0.92),
      thickness: range(0.65, 1.5),
      warp: rand() < 0.72 ? range(0.06, Math.min(0.95, 0.58 * wildFactor)) : 0,
      warpFreq: range(1.2, 4.0),
      warpSpeed: range(0.28, 1.15),
      erode: rand() < 0.32 ? range(0.04, 0.24) : 0,
      spin: range(-0.75, 0.75),
      twist: range(-2.4, 2.4),
      ior: range(1.36, 1.98),
      dispersion: range(0.022, Math.min(0.115, 0.088 * wildFactor)),
      frost: rand() < 0.24 ? range(0.03, 0.16) : 0.014,
      tint: rand() < 0.75 ? palette.tint : [242, 248, 255],
      tintAmount: range(0.08, 0.38),
      turn: Math.round((rand() - 0.5) * 56),
      pitch: Math.round((rand() - 0.5) * 28),
      roll: Math.round((rand() - 0.5) * 30),
      scale: range(0.7, 1.3),
    });
  };

  const makeRandForm = (pos: Vec3, formOverride?: CreatorFormType, targetId?: string, matPool?: readonly CreatorMaterialPreset[]): CreatorFormItem => {
    const ft = formOverride ?? pick(CLASSIC_FORM_TYPES);
    const inter: CreatorInteractionMode = targetId && rand() < 0.5 ? pick(['repel', 'surface', 'pass'] as const) : 'pass';
    const extra: Record<string, ParamValue> = {};
    if (ft === 'fractal3d') {
      const p = pick(['menger', 'mandelbulb', 'apollonian', 'hyperbolic', 'megastructure'] as const);
      extra.power = range(3.5, 8.5);
      extra.scale = range(1.05, 1.75);
      extra.fold = range(0.25, 1.15);
      extra.speed = range(0.16, 0.55) * (rand() < 0.5 ? 1 : -1);
      extra.glowColor = palette.tint;
      extra.glowStrength = range(0.45, 1.5);
      return createFormItem(ft, {
        label: FRONTIER_FORM_PRESETS.fractal3d.find((x) => x.value === p)?.label ?? '3D Fractal',
        preset: p,
        count: Math.round(range(950, 2600)),
        position: pos,
        turn: Math.round((rand() - 0.5) * 60),
        scale: range(0.85, 1.25),
        motion: rand() < 0.25 ? pick(['twist', 'standingWave'] as const) : 'none',
        motionAmount: range(0.04, 0.14),
        material: pick(matPool ?? MATERIALS),
        color: palette.primary,
        glow: range(0.15, 0.85),
        audioDrive: pick(['bass', 'mid', 'high', 'level'] as const),
        extraParams: extra,
      });
    }
    if (ft === 'terrainOcean') {
      const p = pick(['ocean', 'mountains', 'dunes', 'basalt', 'lunar'] as const);
      extra.width = range(8.0, 12.5);
      extra.depth = range(8.0, 12.5);
      extra.height = range(0.75, 1.85);
      extra.frequency = range(0.75, 1.85);
      extra.speed = range(0.25, 0.85);
      extra.crestColor = palette.tint;
      extra.crestGlow = range(0.35, 1.25);
      return createFormItem(ft, {
        label: FRONTIER_FORM_PRESETS.terrainOcean.find((x) => x.value === p)?.label ?? 'Terrain & Ocean',
        preset: p,
        position: pos,
        scale: 1,
        motion: 'none',
        motionAmount: 0,
        material: p === 'ocean' ? pick(['oilslick', 'chrome', 'pearl'] as const) : pick(['obsidian', 'kintsugi', 'patina', 'porcelain', 'velvet', 'frostCrystal'] as const),
        color: palette.secondary,
        glow: range(0.08, 0.45),
        audioDrive: 'bass',
        extraParams: extra,
      });
    }
    if (ft === 'organicGrowth') {
      const p = pick(['coral', 'mycelium', 'tree', 'ice-dendrite', 'lightning'] as const);
      extra.spread = range(1.3, 2.5);
      extra.height = range(1.4, 2.8);
      extra.branchiness = range(0.45, 1.15);
      extra.thickness = range(0.014, 0.042);
      extra.speed = range(0.2, 0.7);
      extra.tipColor = palette.tint;
      extra.tipGlow = range(0.65, 1.85);
      return createFormItem(ft, {
        label: FRONTIER_FORM_PRESETS.organicGrowth.find((x) => x.value === p)?.label ?? 'Organic Growth',
        preset: p,
        count: Math.round(range(140, 280)),
        position: pos,
        turn: Math.round((rand() - 0.5) * 80),
        scale: range(0.85, 1.25),
        motion: 'none',
        motionAmount: 0,
        material: p === 'lightning' ? 'neon' : p === 'ice-dendrite' ? 'frostCrystal' : pick(['pearl', 'velvet', 'oilslick', 'porcelain', 'diffraction', 'silk'] as const),
        color: palette.primary,
        glow: p === 'lightning' ? range(1.8, 3.6) : range(0.15, 0.9),
        audioDrive: pick(['bass', 'high', 'mid'] as const),
        extraParams: extra,
      });
    }
    return createFormItem(ft, {
      position: pos,
      turn: Math.round((rand() - 0.5) * 110),
      scale: range(0.72, 1.35),
      motion: rand() < 0.8 ? pick(MOTIONS) : 'none',
      motionAmount: range(0.05, 0.28 * wildFactor),
      material: pick(matPool ?? MATERIALS),
      color: rand() < 0.7 ? palette.primary : palette.secondary,
      glow: rand() < 0.55 ? range(0.2, 1.9) : 0.12,
      audioDrive: pick(['bass', 'mid', 'high', 'level', 'none'] as const),
      interaction: inter,
      ...(targetId ? { interactionTargetId: targetId } : {}),
      interactionStrength: range(0.35, 0.95),
    });
  };

  // Pick one of 10 Compositional Directors (or follow explicit user style pick)
  const ALL_DIRECTORS: DirectorArchetype[] = [
    'fractal-cathedral',
    'terrain-horizon',
    'organic-reef',
    'illustrative-print',
    'optical-atelier',
    'swarm-cosmos',
    'kinetic-hair',
    'brutalist-megalith',
    'boolean-sdf',
    'v3-flagship-remix',
  ];

  const director: DirectorArchetype =
    options.style === 'fractal' ? 'fractal-cathedral'
      : options.style === 'landscape' ? 'terrain-horizon'
      : options.style === 'botanical' ? 'organic-reef'
      : options.style === 'illustrative' ? 'illustrative-print'
      : options.style === 'architecture' ? 'brutalist-megalith'
      : options.style === 'lenses' || options.style === 'prism-lab' ? 'optical-atelier'
      : options.style === 'swarm' ? 'swarm-cosmos'
      : options.style === 'physics-sdf' ? 'boolean-sdf'
      : options.style === 'sculpture' ? 'kinetic-hair'
      : options.style === 'editorial' ? pick(['v3-flagship-remix', 'kinetic-hair', 'fractal-cathedral'] as const)
      : options.style === 'liquid-goo' ? (loopOnly ? 'boolean-sdf' : 'optical-atelier')
      : pick(ALL_DIRECTORS);

  let shot: ShotArchetype = pick(['hero', 'wide-epic', 'macro', 'worms-eye', 'top-down', 'dutch'] as const);
  let usePhysicalSky = rand() < 0.22;
  let forceSkydome: StageSkydomeMode | null = null;
  let forceArtMedium: CreatorArtMedium | null = null;
  let forceFur = false;
  let forceFurGlowWave = 0;
  let forceSssss = 0;

  if (options.style === 'liquid-goo' && !loopOnly) {
    const lens = makeRandLens([range(-0.4, 0.4), 0.1, 0.65]);
    items.push(lens);
    items.push(
      createGooItem({
        finish: pick(['chrome', 'iridescent', 'glass', 'gloss', 'milk'] as const),
        motion: pick(['cloud', 'vortex', 'tendrils'] as const),
        colorA: palette.primary,
        colorB: palette.tint,
        centre: pick(['mirrorBall', 'crystal', 'knot', 'gyroid', 'star'] as const),
        interaction: 'collide',
      }),
    );
    if (rand() < 0.6) items.push(createSurfaceItem('sphere', { position: [range(-0.9, 0.9), 1.0, 0.1], sizeX: 0.34, sizeY: 0.34, sizeZ: 0.34 }));
    shot = pick(['hero', 'macro'] as const);
  } else if (director === 'fractal-cathedral') {
    const frac = makeRandForm([0, 0, 0], 'fractal3d');
    items.push(frac);
    if (rand() < 0.4) items.push(makeRandLens([range(-1.1, 1.1), range(0.1, 0.6), range(0.6, 1.1)]));
    else if (rand() < 0.45) items.push(createParticlesItem({ engine: 'field', forceMode: 'swirl', renderMode: pick(['grains', 'wires', 'connectors'] as const), color: palette.particle, count: 140000, spread: 3.6, flow: range(0.2, 0.6) }));
    shot = pick(['wide-epic', 'worms-eye', 'top-down', 'dutch'] as const);
  } else if (director === 'terrain-horizon') {
    const land = makeRandForm([0, -0.25, 0], 'terrainOcean');
    items.push(land);
    const skyHero = pick(['lens', 'sun-eater', 'monolith', 'growth', 'none'] as const);
    if (skyHero === 'lens') items.push(makeRandLens([0, range(1.1, 1.8), range(-0.6, 0.2)], pick(['biconvex', 'toric', 'eye'] as const)));
    else if (skyHero === 'sun-eater') items.push(createWorldItem('v3:v3-sun-eater', { position: [0, 0.75, -0.8], scale: 1.05, coldColor: palette.secondary, hotColor: palette.primary, trimColor: palette.tint }));
    else if (skyHero === 'monolith') items.push(makeRandForm([0, 0.25, -0.5], pick(['monolithArray', 'gimbalRings', 'fractal3d'] as const)));
    else if (skyHero === 'growth') items.push(makeRandForm([0, 0.05, 0], 'organicGrowth'));
    usePhysicalSky = rand() < 0.78;
    shot = pick(['wide-epic', 'worms-eye', 'hero'] as const);
  } else if (director === 'organic-reef') {
    const pickKind = pick(['sea-anemone', 'coral-only', 'lumen-flora', 'eternal-bloom', 'coral-plus-flora'] as const);
    if (pickKind === 'sea-anemone') {
      const sp = pick(['anemone', 'jellyfish', 'comb-jelly', 'nudibranch'] as const);
      items.push(createFormItem('seaAnemone', {
        label: FRONTIER_FORM_PRESETS.seaAnemone.find((x) => x.value === sp)?.label ?? 'Sea Anemone',
        preset: sp,
        material: 'velvet',
        color: palette.secondary,
        glow: 0.85,
        furCoat: true,
        extraParams: {
          scale: range(0.95, 1.25),
          pulse: range(0.75, 1.35),
          speed: range(0.35, 0.85),
          bodyColor: palette.secondary,
          glowColor: palette.tint,
          glowStrength: range(0.75, 1.4),
        },
      }));
      if (rand() < 0.55) items.push(makeRandForm([0, -0.45, -0.4], 'organicGrowth'));
      forceFur = true;
      forceFurGlowWave = range(1.4, 2.8);
      forceSkydome = 'underwater-caustics';
    } else {
      if (pickKind === 'coral-only' || pickKind === 'coral-plus-flora') {
        items.push(makeRandForm([0, 0, 0], 'organicGrowth'));
      }
      if (pickKind === 'lumen-flora' || pickKind === 'coral-plus-flora') {
        items.push(createWorldItem('v3:lumenFlora', {
          position: pickKind === 'coral-plus-flora' ? [0, 0.1, 0.45] : [0, 0, 0],
          scale: pickKind === 'coral-plus-flora' ? 0.82 : 1.05,
          material: pick(['velvet', 'pearl', 'silk', 'oilslick'] as const),
          bloomSpecies: Math.floor(rand() * 5),
          coldColor: palette.secondary,
          hotColor: palette.primary,
          trimColor: palette.tint,
          accentColor: palette.particle,
        }));
      } else if (pickKind === 'eternal-bloom') {
        items.push(createWorldItem('v3:eternalBloom', {
          material: pick(['velvet', 'silk', 'pearl', 'gold', 'oilslick'] as const),
          bloomSpecies: Math.floor(rand() * 6),
          coldColor: palette.secondary,
          hotColor: palette.primary,
          trimColor: palette.tint,
          vineColor: [28, 128, 86],
        }));
      }
      if (rand() < 0.55) forceSkydome = 'underwater-caustics';
    }
    if (rand() < 0.4) items.push(createParticlesItem({ engine: 'field', forceMode: 'flow', renderMode: 'grains', color: palette.particle, count: 110000, spread: 3.0, flow: 0.32 }));
    forceSssss = range(0.32, 0.65);
    shot = pick(['macro', 'hero', 'worms-eye'] as const);
  } else if (director === 'illustrative-print') {
    const subj = pick(['fractal', 'growth', 'terrain', 'city', 'classic'] as const);
    if (subj === 'fractal') items.push(makeRandForm([0, 0, 0], 'fractal3d'));
    else if (subj === 'growth') items.push(makeRandForm([0, 0, 0], 'organicGrowth'));
    else if (subj === 'terrain') items.push(makeRandForm([0, -0.2, 0], 'terrainOcean'));
    else if (subj === 'city') items.push(makeRandForm([0, 0, 0], 'phaseCity'));
    else {
      items.push(makeRandForm([0, 0, 0], pick(['monolithArray', 'torusKnot', 'archStrings', 'blockPassage', 'faultSlabs'] as const)));
      if (rand() < 0.6) items.push(makeRandForm([range(-0.6, 0.6), 0.1, range(-0.4, 0.4)], pick(['gimbalRings', 'petals', 'whorl'] as const)));
    }
    forceArtMedium = pick(['signal-ink', 'ink', 'charcoal', 'scratchboard', 'manga', 'sumi-e', 'architect', 'oil', 'watercolor', 'risograph', 'woodblock', 'stained-glass', 'claymation', 'cyanotype'] as const);
    shot = pick(['hero', 'wide-epic', 'worms-eye', 'dutch'] as const);
  } else if (director === 'optical-atelier') {
    const count = options.style === 'prism-lab' ? 2 + (rand() < 0.65 ? 1 : 0) : 2 + Math.floor(rand() * 3);
    let firstId: string | undefined;
    for (let i = 0; i < count; i++) {
      const x = count === 2 ? (i === 0 ? -0.9 : 0.9) : (i - (count - 1) * 0.5) * 0.98;
      const st = options.style === 'prism-lab' ? pick(['prism', 'eye', 'toric', 'pill'] as const) : undefined;
      const l = makeRandLens([Number(x.toFixed(2)), range(-0.3, 0.45), i === 0 ? range(0.15, 0.55) : range(-0.55, 0.5)], st);
      if (!firstId) firstId = l.id;
      items.push(l);
    }
    if (rand() < 0.65) items.push(makeRandForm([0, 0, -0.55], pick(['ribbonArray', 'gimbalRings', 'splitLattice', 'helix', 'fractal3d'] as const), firstId));
    if (rand() < 0.35) {
      items.push(createLightPaintItem(pick(['spiral-halo', 'dna-ribbons', 'neon-crown'] as const), {
        brushStyle: pick(['neon-plasma', 'calligraphy', 'iridescent-silk', 'starlight'] as const),
        animMode: pick(['pulse-chase', 'draw-loop', 'float-curl'] as const),
        symmetry: pick([1, 2, 4] as const),
        brushColor: palette.tint,
      }));
    }
    shot = pick(['macro', 'hero', 'dutch'] as const);
  } else if (director === 'swarm-cosmos') {
    const anchor = rand() < 0.7 ? makeRandLens([0, range(-0.1, 0.35), range(0.15, 0.55)]) : makeRandForm([0, 0, 0], 'fractal3d');
    items.push(anchor);
    items.push(
      createParticlesItem({
        engine: 'field',
        color: palette.particle,
        count: Math.round(160000 + rand() * 200000),
        spread: range(2.5, 4.4),
        flow: range(0.28, 0.88),
        emitterShape: pick(['knot', 'ball', 'ring', 'gyroid', 'cloud', 'shell', 'funnel'] as const),
        forceMode: loopOnly
          ? pick(['flow', 'swirl', 'atoms'] as const)
          : pick(['flow', 'swirl', 'flock', 'fluid', 'atoms'] as const),
        renderMode: pick(['grains', 'spheres', 'wires', 'connectors', 'puffs'] as const),
        particleCoat: pick(['standard', 'hair', 'fabric', 'mirror', 'glass'] as const),
        interaction: 'attract',
        interactionTargetId: anchor.id,
      }),
    );
    shot = pick(['wide-epic', 'hero', 'top-down'] as const);
  } else if (director === 'kinetic-hair') {
    if (rand() < 0.52) {
      items.push(createWorldItem('v3:v3-soft-signal', {
        label: 'Hair Ball',
        material: 'silk',
        furCoat: true,
        coldColor: palette.secondary,
        hotColor: palette.primary,
        trimColor: palette.tint,
        shape: range(0.38, 0.82),
        motion: range(0.45, 0.88),
        detail: range(0.4, 0.8),
        speed: range(0.65, 1.25),
      }));
      forceFur = true;
    } else {
      const f = makeRandForm([0, 0, 0], pick(['torusKnot', 'whorl', 'petals', 'ribbonArray', 'attractor', 'organicGrowth'] as const), undefined, FABRIC_MATERIALS);
      f.furCoat = rand() < 0.65;
      forceFur = !!f.furCoat;
      items.push(f);
      if (rand() < 0.45) items.push(makeRandLens([range(-0.95, 0.95), range(-0.1, 0.35), 0.55]));
    }
    shot = pick(['macro', 'hero'] as const);
  } else if (director === 'brutalist-megalith') {
    const arch = pick(['phaseCity', 'monolithArray', 'blockPassage', 'faultSlabs', 'splitLattice', 'blockGrid', 'fractal3d'] as const);
    items.push(makeRandForm([0, 0, 0], arch, undefined, ['obsidian', 'kintsugi', 'porcelain', 'chrome', 'patina', 'copper', 'gold']));
    if (rand() < 0.45) items.push(makeRandForm([0, 0.2, -0.35], pick(['archStrings', 'gimbalRings', 'blockRing'] as const)));
    usePhysicalSky = rand() < 0.4;
    shot = pick(['worms-eye', 'wide-epic', 'top-down', 'dutch'] as const);
  } else if (director === 'boolean-sdf') {
    const sdf = createSdfItem({
      sdfKind: pick(['gyroid', 'torus', 'sphere', 'pillars'] as const),
      warpKind: pick(['twist', 'kaleidoscope', 'curl', 'ripple', 'mirror'] as const),
      warpAmount: range(0.25, 0.9),
      outputMode: pick(['surface', 'scatter'] as const),
      material: pick(MATERIALS),
      color: palette.primary,
      glow: range(0.2, 1.2),
    });
    items.push(sdf);
    if (!loopOnly && rand() < 0.55) items.push(createClothItem({ color: palette.secondary, wind: range(0.6, 1.8), interaction: 'collide' }));
    else items.push(makeRandLens([range(-0.85, 0.85), 0.15, 0.6]));
    shot = pick(['hero', 'macro', 'dutch'] as const);
  } else {
    // 'v3-flagship-remix'
    const heroKind = pick(['v3:v3-sun-eater', 'v3:v3-glasswing', 'v3:v3-red-crossing', 'v3:lumenFlora', 'v3:eternalBloom'] as const);
    items.push(createWorldItem(heroKind, {
      material: pick(['oilslick', 'diffraction', 'velvet', 'silk', 'kintsugi', 'pearl', 'chrome', 'gold'] as const),
      coldColor: palette.secondary,
      hotColor: palette.primary,
      trimColor: palette.tint,
      accentColor: palette.particle,
      shape: range(0.65, 1.2),
      motion: range(0.45, 0.95),
      detail: range(0.45, 0.9),
      speed: range(0.6, 1.2),
    }));
    if (rand() < 0.38) items.push(makeRandLens([range(-1.0, 1.0), range(0, 0.4), 0.75]));
    shot = pick(['hero', 'macro', 'wide-epic'] as const);
  }

  // Dynamic Camera Framing Grammar matched to ShotArchetype
  const camSpec =
    shot === 'macro'
      ? { distance: range(2.4, 3.6), height: range(-0.1, 0.65), lens: Math.round(range(62, 110)), fStop: range(1.4, 2.6), roll: 0 }
      : shot === 'wide-epic'
        ? { distance: range(5.0, 7.4), height: range(0.55, 1.9), lens: Math.round(range(20, 32)), fStop: range(4.0, 7.1), roll: 0 }
        : shot === 'worms-eye'
          ? { distance: range(3.8, 5.6), height: range(-0.85, -0.15), lens: Math.round(range(24, 38)), fStop: range(2.8, 5.6), roll: 0 }
          : shot === 'top-down'
            ? { distance: range(4.2, 6.4), height: range(2.3, 3.6), lens: Math.round(range(28, 48)), fStop: range(3.5, 6.3), roll: 0 }
            : shot === 'dutch'
              ? { distance: range(3.4, 5.4), height: range(0.0, 1.15), lens: Math.round(range(26, 52)), fStop: range(2.0, 4.5), roll: Math.round(range(6, 18) * (rand() < 0.5 ? 1 : -1)) }
              : { distance: range(3.5, 5.2), height: range(0.15, 1.1), lens: Math.round(range(34, 58)), fStop: range(2.0, 4.5), roll: 0 };

  const rigId: LightingRigId =
    options.style === 'prism-lab' ? pick(['blade-runner-neon-rain', 'arena-truss-rig'] as const)
      : options.style === 'editorial' ? pick(['fashion-softbox-studio', 'caravaggio-chiaroscuro'] as const)
      : director === 'organic-reef' ? pick(['bioluminescent-abyss', 'fashion-softbox-studio'] as const)
      : director === 'fractal-cathedral' || director === 'brutalist-megalith' ? pick(['cathedral-clerestory', 'caravaggio-chiaroscuro', 'arena-truss-rig'] as const)
      : pick(LIGHTING_RIG_IDS);
  const pkg = lightingPackage(rigId);

  const envConfig: StageEnvironmentConfig = usePhysicalSky
    ? {
        mode: 'physical-sky',
        preset: pkg.environment.preset,
        intensity: range(0.85, 1.4),
        rotation: 0,
        sunElevationDeg: range(-2, 42),
        sunAzimuthDeg: range(-160, 160),
        turbidity: range(1.6, 5.2),
        ozone: range(0.6, 2.4),
        cloudCover: range(0.05, 0.72),
        eclipse: rand() < 0.18 ? range(0.6, 0.98) : 0,
      }
    : pkg.environment;

  // Unlock Art Mediums, Fur, GI & Post-FX at ALL intensities (including default Balanced!)
  const artChance = options.intensity === 'subtle' ? 0.14 : options.intensity === 'balanced' ? 0.28 : 0.44;
  const chosenArt: CreatorArtMedium =
    forceArtMedium ?? (rand() < artChance ? pick(ART_MEDIUMS_LOOP_SAFE) : 'none');

  const furChance = options.intensity === 'subtle' ? 0.08 : options.intensity === 'balanced' ? 0.2 : 0.3;
  const furOn = forceFur || (options.style !== 'lenses' && director !== 'terrain-horizon' && rand() < furChance);

  const postChance = options.intensity === 'subtle' ? 0 : options.intensity === 'balanced' ? 0.16 : 0.32;
  const chosenPost: CreatorOptics['postFx'] =
    rand() < postChance
      ? (loopOnly ? pick(['kaleido', 'liquid-warp', 'prism-warp'] as const) : pick(['feedback', 'kaleido', 'liquid-warp', 'prism-warp'] as const))
      : 'none';

  const giRoll = rand();
  const hrcGi = giRoll < 0.42 ? range(0.28, 0.72) : 0;
  const nrcGi = giRoll >= 0.42 && giRoll < 0.62 ? range(0.32, 0.78) : 0;

  const chosenSkydomeMode: StageSkydomeMode =
    forceSkydome
      ?? (rand() < (options.intensity === 'subtle' ? 0.25 : 0.48)
        ? (director === 'swarm-cosmos' ? pick(['nebula', 'aurora', 'holodeck'] as const)
          : director === 'fractal-cathedral' ? pick(['nebula', 'stained-glass', 'holodeck', 'aurora'] as const)
          : director === 'terrain-horizon' ? pick(['sunset-clouds', 'aurora', 'nebula'] as const)
          : director === 'illustrative-print' ? pick(['sumi-sky', 'stained-glass', 'sunset-clouds'] as const)
          : director === 'brutalist-megalith' ? pick(['stained-glass', 'cyber-rain', 'holodeck'] as const)
          : director === 'optical-atelier' ? pick(['cyber-rain', 'aurora', 'nebula', 'stained-glass'] as const)
          : pick(['aurora', 'nebula', 'sunset-clouds', 'stained-glass', 'underwater-caustics', 'cyber-rain', 'holodeck', 'sumi-sky'] as const))
        : 'none');
  const skydomeConfig: StageSkydomeConfig =
    chosenSkydomeMode !== 'none'
      ? {
          ...defaultSkydomeConfig(chosenSkydomeMode),
          colorA: palette.primary,
          colorB: palette.tint,
          colorC: [Math.round(palette.secondary[0] * 0.16), Math.round(palette.secondary[1] * 0.16), Math.round(palette.secondary[2] * 0.22)],
          intensity: range(0.95, 1.4),
          speed: range(0.6, 1.6),
          rotation: range(-3.14, 3.14),
        }
      : defaultSkydomeConfig('none');

  return {
    ...current,
    name: `${pick(ADJ)} ${pick(NOUN)}`,
    items,
    ...(current.world ? { world: { ...current.world, mode: 'studio' as CreatorWorldBackdropMode } } : {}),
    lights: pkg.lights.length ? pkg.lights : current.lights,
    lightingPackage: pkg.id,
    environment: envConfig,
    skydome: skydomeConfig,
    camera: {
      ...current.camera,
      orbit: range(-1.1, 1.1),
      distance: camSpec.distance,
      height: camSpec.height,
      targetX: 0,
      targetY: director === 'terrain-horizon' ? 0.65 : 1.0,
      targetZ: 0,
      lens: camSpec.lens,
      fStop: camSpec.fStop,
      autoFocus: true,
      orbitSpeed: range(-0.26, 0.32),
      dolly: rand() < 0.4 ? range(0.15, 0.65) : 0,
      dollyPeriod: loopOnly ? loopDur : 24,
      drift: loopOnly ? 0 : (rand() < 0.28 ? range(0.08, 0.32) : 0),
      roll: camSpec.roll,
    },
    optics: {
      ...current.optics,
      bloom: range(0.04, 0.14),
      halation: options.style === 'prism-lab' ? range(0.35, 0.85) : range(0.08, 0.48),
      starburst: options.style === 'prism-lab' ? range(0.25, 0.68) : range(0.04, 0.36),
      streak: options.style === 'prism-lab' ? range(0.02, 0.065) : range(0.004, 0.028),
      dispersion: range(0.002, 0.01),
      caustics: director === 'optical-atelier' ? 'full' : 'auto',
      haze: range(0.005, 0.024),
      hrcGi,
      nrcGi,
      sssss: forceSssss > 0 ? forceSssss : (rand() < 0.2 ? range(0.22, 0.48) : 0),
      mirrorFloor: director === 'terrain-horizon' ? 'off' : (rand() < 0.38 ? pick(['mirror', 'water'] as const) : 'off'),
      mirrorCeiling: director !== 'terrain-horizon' && rand() < 0.16,
      postFx: chosenPost,
    },
    artMedium: chosenArt,
    artMediumStrength: chosenArt === 'none' ? current.artMediumStrength : range(0.68, 0.96),
    furEnabled: furOn,
    ...(furOn ? {
      furConfig: {
        ...defaultFurConfig(),
        ...(current.furConfig ?? {}),
        plume: rand() < 0.72,
        length: range(0.32, 0.68),
        curl: range(0.18, 0.65),
        windStrength: range(0.35, 0.85),
        rootColor: palette.secondary,
        tipColor: palette.tint,
        glowWave: forceFurGlowWave > 0 ? forceFurGlowWave : (rand() < 0.45 ? range(0.9, 2.4) : 0),
        glowSpeed: range(1.2, 3.0),
        glowFreq: range(1.6, 4.2),
        glowColor: palette.particle,
      },
    } : {}),
  };
}
