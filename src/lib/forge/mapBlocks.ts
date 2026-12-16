/**
 * Map Blocks: an intuitive, real-time 3D architectural sculpture & projection
 * mapping generator. Plays automatically (Ping-Pong, Loop, Once, Manual),
 * cuts transparent alpha openings to reveal layers below by default, supports
 * Mirror/Quad/Radial symmetry, built-in scene sequencing, and full building
 * facade/chamber mapping when needed.
 */
import type { Layer } from '$lib/types';

export type MapBlocksLayout = 'grid' | 'brick' | 'louvers' | 'hex' | 'voronoi' | 'triangles' | 'ashlar';
export type MapBlocksBehavior =
  | 'sculpt'
  | 'dissolve'
  | 'curtain'
  | 'tiles'
  | 'crumble'
  | 'explode'
  | 'louvers'
  | 'pistons'
  | 'origami'
  | 'ripple'
  | 'vortex'
  | 'gills'
  | 'splitFlap';
export type MapBlocksPlayMode = 'pingpong' | 'loop' | 'once' | 'manual';
export type MapBlocksEase = 'smooth' | 'bounce' | 'sharp' | 'linear';
export type MapBlocksSymmetry = 'off' | 'mirrorX' | 'mirrorY' | 'quad' | 'radial6' | 'radial8';
export type MapBlocksWaveShape = 'radial' | 'linear' | 'noise' | 'rings' | 'diamond';
export type MapBlocksRoom = 'alpha' | 'black' | 'layer' | 'glow';
export type MapBlocksRole = 'structure' | 'mover' | 'opening';
export type MapBlocksMaterial =
  | 'plaster'
  | 'limestone'
  | 'concrete'
  | 'alabaster'
  | 'brick'
  | 'obsidian'
  | 'chrome'
  | 'brass'
  | 'copper'
  | 'dichroic'
  | 'mercury'
  | 'frosted-glass';
export type MapBlocksHinge = 'top' | 'bottom' | 'left' | 'right';
type Rgb = [number, number, number];

/** A painted role over a rectangle of the elevation (survives regridding). */
export interface MapBlocksRegion {
  role: MapBlocksRole;
  rect: [number, number, number, number];
}

export interface MapBlocksContent {
  version: 1;
  /** The Look last applied (display only). */
  look: string | null;
  // --- Transport & Sequencing ---
  playing: boolean;
  playMode: MapBlocksPlayMode;
  ease: MapBlocksEase;
  playOrigin: number;
  sequenceEnabled: boolean;
  sequenceIds: string[];
  sequenceSeconds: number;
  sequenceMode: 'loop' | 'pingpong';
  // --- Core Geometry & Motion ---
  layout: MapBlocksLayout;
  cols: number;
  rows: number;
  louverAxis: 'vertical' | 'horizontal';
  depth: number;
  bevel: number;
  grout: number;
  relief: number;
  behavior: MapBlocksBehavior;
  symmetry: MapBlocksSymmetry;
  open: number;
  hinge: MapBlocksHinge;
  turn: number;
  extrusion: number;
  speed: number;
  waveShape: MapBlocksWaveShape;
  waveAngle: number;
  waveOrigin: [number, number];
  waveSpread: number;
  // --- Roles & Physics ---
  perimeterLock: number;
  perimeterWidth: number;
  perimeterJagged: number;
  regions: MapBlocksRegion[];
  gravity: number;
  tumble: number;
  audio: number;
  memory: number;
  seed: number;
  restMode: 'exact' | 'sculpted';
  // --- Background / Chamber & Live Media ---
  room: MapBlocksRoom;
  facadeLayerId: string | null;
  facadeMix: number;
  facadeEmission: number;
  revealLayerId: string | null;
  cavityDepth: number;
  roomGain: number;
  roomShadow: number;
  edgeBounce: number;
  seamGlow: number;
  recessAO: number;
  chamberLight: number;
  lightShafts: number;
  glowColor: Rgb;
  // --- Surface & Studio Lighting ---
  material: MapBlocksMaterial;
  surfaceTint: Rgb;
  perspective: number;
  lightAngle: number;
  lightElevation: number;
  lightColor: Rgb;
  lightPower: number;
  rimPower: number;
  shadowSoftness: number;
  fill: number;
  bloom: number;
  ssr: number;
  studioStrips: number;
  motionBlur: number;
  exposure: number;
}

export type MapBlocksNumberKey = {
  [K in keyof MapBlocksContent]: MapBlocksContent[K] extends number ? K : never;
}[keyof MapBlocksContent];

export interface MapBlocksParam {
  key: MapBlocksNumberKey;
  label: string;
  min: number;
  max: number;
  step: number;
  integer?: boolean;
}

/** Every numeric parameter the panel and timeline can set, with its range. */
export const MAP_BLOCKS_PARAMS: readonly MapBlocksParam[] = [
  { key: 'playOrigin', label: 'Trigger origin', min: -1e6, max: 1e6, step: 0.01 },
  { key: 'sequenceSeconds', label: 'Step length (s)', min: 1.5, max: 60, step: 0.5 },
  { key: 'facadeMix', label: 'Image mix', min: 0, max: 1, step: 0.01 },
  { key: 'facadeEmission', label: 'Self illumination', min: 0, max: 1, step: 0.01 },
  { key: 'open', label: 'Progress', min: 0, max: 1, step: 0.001 },
  { key: 'cols', label: 'Columns', min: 1, max: 64, step: 1, integer: true },
  { key: 'rows', label: 'Rows', min: 1, max: 64, step: 1, integer: true },
  { key: 'depth', label: 'Depth', min: 0.05, max: 3, step: 0.01 },
  { key: 'bevel', label: 'Bevel', min: 0, max: 0.3, step: 0.005 },
  { key: 'grout', label: 'Edge shade', min: 0, max: 1, step: 0.01 },
  { key: 'relief', label: 'Stone relief', min: 0, max: 0.6, step: 0.01 },
  { key: 'turn', label: 'Rotation (°)', min: 0, max: 360, step: 1 },
  { key: 'extrusion', label: 'Extrude', min: -3, max: 3, step: 0.01 },
  { key: 'speed', label: 'Speed', min: 0, max: 4, step: 0.01 },
  { key: 'waveAngle', label: 'Sweep angle (°)', min: -180, max: 180, step: 1 },
  { key: 'waveSpread', label: 'Wave spread', min: 0, max: 0.95, step: 0.01 },
  { key: 'perimeterLock', label: 'Frame lock', min: 0, max: 1, step: 0.01 },
  { key: 'perimeterWidth', label: 'Frame width', min: 0, max: 16, step: 0.1 },
  { key: 'perimeterJagged', label: 'Ragged edge', min: 0, max: 1, step: 0.01 },
  { key: 'gravity', label: 'Gravity', min: 0, max: 3, step: 0.01 },
  { key: 'tumble', label: 'Tumble', min: 0, max: 3, step: 0.01 },
  { key: 'audio', label: 'Audio react', min: 0, max: 2, step: 0.01 },
  { key: 'memory', label: 'Memory', min: 0, max: 1, step: 0.01 },
  { key: 'seed', label: 'Seed', min: 0, max: 9999, step: 1, integer: true },
  { key: 'cavityDepth', label: 'Room depth', min: 0, max: 8, step: 0.05 },
  { key: 'roomGain', label: 'Room brightness', min: 0, max: 8, step: 0.01 },
  { key: 'roomShadow', label: 'Shadow on room', min: 0, max: 1, step: 0.01 },
  { key: 'edgeBounce', label: 'Edge glow', min: 0, max: 4, step: 0.01 },
  { key: 'seamGlow', label: 'Seam glow', min: 0, max: 2, step: 0.01 },
  { key: 'recessAO', label: 'Recess shade', min: 0, max: 1, step: 0.01 },
  { key: 'chamberLight', label: 'Chamber light', min: 0, max: 3, step: 0.01 },
  { key: 'lightShafts', label: 'Light shafts', min: 0, max: 1, step: 0.01 },
  { key: 'perspective', label: 'Perspective', min: 0, max: 1, step: 0.01 },
  { key: 'lightAngle', label: 'Light angle (°)', min: -89, max: 89, step: 1 },
  { key: 'lightElevation', label: 'Light height (°)', min: -60, max: 89, step: 1 },
  { key: 'lightPower', label: 'Key light', min: 0, max: 8, step: 0.01 },
  { key: 'rimPower', label: 'Rim light', min: 0, max: 3, step: 0.01 },
  { key: 'shadowSoftness', label: 'Shadow soft', min: 0, max: 4, step: 0.01 },
  { key: 'fill', label: 'Ambient fill', min: 0, max: 1, step: 0.01 },
  { key: 'bloom', label: 'Bloom', min: 0, max: 1, step: 0.01 },
  { key: 'ssr', label: 'Reflections', min: 0, max: 1, step: 0.01 },
  { key: 'studioStrips', label: 'Bevel catch-light', min: 0, max: 1, step: 0.01 },
  { key: 'motionBlur', label: 'Motion blur', min: 0, max: 1, step: 0.01 },
  { key: 'exposure', label: 'Exposure', min: 0.05, max: 4, step: 0.01 },
];

const PARAM_BY_KEY = new Map(MAP_BLOCKS_PARAMS.map((p) => [p.key, p]));

export const MAP_BLOCKS_LAYOUTS: readonly { value: MapBlocksLayout; label: string }[] = [
  { value: 'grid', label: 'Cubes' },
  { value: 'hex', label: 'Hex' },
  { value: 'voronoi', label: 'Voronoi' },
  { value: 'louvers', label: 'Slats' },
  { value: 'triangles', label: 'Triangles' },
  { value: 'brick', label: 'Brick' },
  { value: 'ashlar', label: 'Ashlar' },
];

export const MAP_BLOCKS_BEHAVIORS: readonly { value: MapBlocksBehavior; label: string; description: string }[] = [
  { value: 'sculpt', label: 'Cube Wave', description: 'Silky 3D architectural relief wave with deep crevice shadows.' },
  { value: 'dissolve', label: 'Dissolve', description: 'Blocks shrink cleanly into transparent void revealing layers below.' },
  { value: 'curtain', label: 'Curtain', description: 'Staggered bars and blocks slide and retract like a kinetic shutter.' },
  { value: 'origami', label: 'Origami', description: 'Alternating facets fold along shared edges into 3D pyramids.' },
  { value: 'ripple', label: 'Ripple', description: 'Harmonic interference rings lift and tilt blocks like liquid stone.' },
  { value: 'vortex', label: 'Vortex', description: 'Blocks peel away and spiral inward into a central portal.' },
  { value: 'louvers', label: 'Twist Flip', description: 'Slats and tiles rotate on their axes in sweeping graphic bands.' },
  { value: 'explode', label: 'Breach', description: 'Radial shockwave blast opening the center cleanly.' },
  { value: 'crumble', label: 'Shatter', description: 'Tremor, tip forward, gravity fall and sill bounce.' },
  { value: 'tiles', label: 'Hinge', description: 'Blocks swing open cleanly along an edge.' },
  { value: 'pistons', label: 'Pistons', description: 'Traveling rhythmic wave pushing blocks forward and back.' },
  { value: 'gills', label: 'Gills', description: 'Rows of scales lift on a travelling band and settle.' },
  { value: 'splitFlap', label: 'Split Flap', description: 'Reversible tiles flip 180° from front image to back.' },
];

export const MAP_BLOCKS_SYMMETRIES: readonly { value: MapBlocksSymmetry; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'mirrorX', label: 'Mirror X' },
  { value: 'mirrorY', label: 'Mirror Y' },
  { value: 'quad', label: 'Quad 4×' },
  { value: 'radial6', label: 'Radial 6×' },
  { value: 'radial8', label: 'Radial 8×' },
];

export const MAP_BLOCKS_WAVE_SHAPES: readonly { value: MapBlocksWaveShape; label: string }[] = [
  { value: 'radial', label: 'Iris' },
  { value: 'linear', label: 'Sweep' },
  { value: 'noise', label: 'Scatter' },
  { value: 'rings', label: 'Rings' },
  { value: 'diamond', label: 'Diamond' },
];

export const MAP_BLOCKS_ROLES: readonly { value: MapBlocksRole; label: string; description: string }[] = [
  { value: 'structure', label: 'Lock', description: 'Never moves and keeps casting shadows.' },
  { value: 'mover', label: 'Move', description: 'Always moves, even inside a locked frame.' },
  { value: 'opening', label: 'Cutout', description: 'Always open / transparent.' },
];

interface MaterialFinishSpec {
  microPattern?: 'brushed' | 'hammered' | 'concrete' | 'stone' | 'weave' | 'frost' | 'liquid';
  microScale?: number;
  microStrength?: number;
  iridescence?: number;
  filmThicknessNm?: number;
  filmIor?: number;
  anisotropy?: number;
  anisotropyRotation?: number;
  sss?: number;
  sssColor?: Rgb;
  attenuation?: number;
  sheen?: number;
  coverage?: number;
  coatRoughness?: number;
  coatGlaze?: number;
  coatMetal?: number;
  coatTint?: Rgb;
}

interface MaterialPreset {
  label: string;
  albedo: Rgb;
  roughness: number;
  metallic: number;
  clearcoat: number;
  translucency?: number;
  finish?: MaterialFinishSpec;
}

/** Clean architectural surfaces — led by crisp Gallery White (C4D matte sculpture look). */
export const MAP_BLOCKS_MATERIALS: Readonly<Record<MapBlocksMaterial, MaterialPreset>> = {
  plaster: {
    label: 'Gallery White',
    albedo: [0.91, 0.91, 0.9],
    roughness: 0.78,
    metallic: 0,
    clearcoat: 0,
    finish: { microPattern: 'concrete', microScale: 28, microStrength: 0.08 },
  },
  concrete: {
    label: 'Raw Concrete',
    albedo: [0.46, 0.46, 0.47],
    roughness: 0.86,
    metallic: 0,
    clearcoat: 0,
    finish: { microPattern: 'concrete', microScale: 24, microStrength: 0.48 },
  },
  obsidian: {
    label: 'Matte Obsidian',
    albedo: [0.04, 0.042, 0.048],
    roughness: 0.22,
    metallic: 0.08,
    clearcoat: 0.85,
    finish: { microPattern: 'stone', microScale: 14, microStrength: 0.22 },
  },
  alabaster: {
    label: 'Porcelain Clay',
    albedo: [0.88, 0.85, 0.8],
    roughness: 0.4,
    metallic: 0,
    clearcoat: 0.28,
    translucency: 0.14,
    finish: { microPattern: 'stone', microScale: 10, microStrength: 0.16, sss: 0.42, sssColor: [1.0, 0.85, 0.7], attenuation: 16 },
  },
  chrome: {
    label: 'Brushed Steel',
    albedo: [0.9, 0.91, 0.94],
    roughness: 0.12,
    metallic: 1,
    clearcoat: 0.12,
    finish: { microPattern: 'brushed', microScale: 45, microStrength: 0.2, anisotropy: 0.55 },
  },
  brass: {
    label: 'Satin Brass',
    albedo: [0.92, 0.64, 0.28],
    roughness: 0.26,
    metallic: 1,
    clearcoat: 0.12,
    finish: { microPattern: 'hammered', microScale: 16, microStrength: 0.35, anisotropy: 0.22 },
  },
  limestone: {
    label: 'Travertine',
    albedo: [0.74, 0.67, 0.55],
    roughness: 0.74,
    metallic: 0,
    clearcoat: 0.04,
    finish: { microPattern: 'stone', microScale: 12, microStrength: 0.44 },
  },
  brick: {
    label: 'Kiln Brick',
    albedo: [0.46, 0.16, 0.1],
    roughness: 0.84,
    metallic: 0,
    clearcoat: 0.02,
    finish: { microPattern: 'stone', microScale: 22, microStrength: 0.5 },
  },
  copper: {
    label: 'Aged Copper',
    albedo: [0.82, 0.4, 0.24],
    roughness: 0.32,
    metallic: 0.92,
    clearcoat: 0.16,
    finish: { microPattern: 'hammered', microScale: 20, microStrength: 0.38 },
  },
  dichroic: {
    label: 'Dichroic Prism',
    albedo: [0.12, 0.14, 0.2],
    roughness: 0.12,
    metallic: 0.35,
    clearcoat: 1,
    translucency: 0.26,
    finish: { iridescence: 0.92, filmThicknessNm: 465, filmIor: 1.55, microPattern: 'frost', microScale: 32, microStrength: 0.12 },
  },
  mercury: {
    label: 'Liquid Mercury',
    albedo: [0.92, 0.94, 0.97],
    roughness: 0.06,
    metallic: 1,
    clearcoat: 0.4,
    finish: { microPattern: 'liquid', microScale: 10, microStrength: 0.36, coverage: 0.85, coatRoughness: 0.05, coatGlaze: 0.85, coatMetal: 1 },
  },
  'frosted-glass': {
    label: 'Frosted Glass',
    albedo: [0.8, 0.86, 0.92],
    roughness: 0.26,
    metallic: 0,
    clearcoat: 1,
    translucency: 0.74,
    finish: { microPattern: 'frost', microScale: 36, microStrength: 0.44, sss: 0.35, sssColor: [0.76, 0.88, 1.0], attenuation: 10 },
  },
};

export const DEFAULT_GALLERY_SEQUENCE: readonly string[] = [
  'cube-relief',
  'hex-iris',
  'quad-mandala',
  'voronoi-shatter',
  'barcode-curtain',
  'origami-facets',
];

export function createDefaultMapBlocksContent(): MapBlocksContent {
  return {
    version: 1,
    look: 'hex-iris',
    playing: true,
    playMode: 'pingpong',
    ease: 'smooth',
    playOrigin: 0,
    sequenceEnabled: false,
    sequenceIds: [...DEFAULT_GALLERY_SEQUENCE],
    sequenceSeconds: 6,
    sequenceMode: 'loop',
    layout: 'grid',
    cols: 6,
    rows: 4,
    louverAxis: 'vertical',
    depth: 0.75,
    bevel: 0.025,
    grout: 0.12,
    relief: 0.0,
    behavior: 'dissolve',
    symmetry: 'quad',
    open: 0.55,
    hinge: 'top',
    turn: 90,
    extrusion: 0.85,
    speed: 0.5,
    waveShape: 'radial',
    waveAngle: 0,
    waveOrigin: [0.5, 0.5],
    waveSpread: 0.65,
    perimeterLock: 0,
    perimeterWidth: 1,
    perimeterJagged: 0.3,
    regions: [],
    gravity: 1,
    tumble: 1,
    audio: 0,
    memory: 0.4,
    seed: 7,
    restMode: 'sculpted',
    room: 'alpha',
    facadeLayerId: null,
    facadeMix: 1,
    facadeEmission: 0.2,
    revealLayerId: null,
    cavityDepth: 1.6,
    roomGain: 1.0,
    roomShadow: 0.75,
    edgeBounce: 0.0,
    seamGlow: 0.0,
    recessAO: 0.55,
    chamberLight: 0.0,
    lightShafts: 0.0,
    glowColor: [255, 255, 255],
    material: 'plaster',
    surfaceTint: [255, 255, 255],
    perspective: 0.14,
    lightAngle: -52,
    lightElevation: 28,
    lightColor: [255, 252, 248],
    lightPower: 1.15,
    rimPower: 0.45,
    shadowSoftness: 1.1,
    fill: 0.48,
    bloom: 0.0,
    ssr: 0.0,
    studioStrips: 0.2,
    motionBlur: 0.18,
    exposure: 1.05,
  };
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

function clampParam(key: MapBlocksNumberKey, value: unknown, fallback: number): number {
  const p = PARAM_BY_KEY.get(key);
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (!p) return n;
  const v = Math.min(p.max, Math.max(p.min, n));
  return p.integer ? Math.round(v) : v;
}

function rgb(value: unknown, fallback: Rgb): Rgb {
  if (!Array.isArray(value) || value.length < 3) return [...fallback];
  return [0, 1, 2].map((i) => {
    const n = Number(value[i]);
    return Number.isFinite(n) ? Math.min(255, Math.max(0, n)) : fallback[i];
  }) as Rgb;
}

const unit = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
};

/** The cells a wall has at most (the core's budget). */
export const MAP_BLOCKS_MAX_CELLS = 2048;

const ALLOWED_LAYOUTS: readonly MapBlocksLayout[] = ['grid', 'brick', 'louvers', 'hex', 'voronoi', 'triangles', 'ashlar'];
const ALLOWED_BEHAVIORS: readonly MapBlocksBehavior[] = [
  'sculpt', 'dissolve', 'curtain', 'tiles', 'crumble', 'explode', 'louvers', 'pistons', 'origami', 'ripple', 'vortex', 'gills', 'splitFlap',
];
const ALLOWED_PLAY_MODES: readonly MapBlocksPlayMode[] = ['pingpong', 'loop', 'once', 'manual'];
const ALLOWED_EASES: readonly MapBlocksEase[] = ['smooth', 'bounce', 'sharp', 'linear'];
const ALLOWED_SYMMETRIES: readonly MapBlocksSymmetry[] = ['off', 'mirrorX', 'mirrorY', 'quad', 'radial6', 'radial8'];
const ALLOWED_WAVES: readonly MapBlocksWaveShape[] = ['radial', 'linear', 'noise', 'rings', 'diamond'];
const ALLOWED_ROOMS: readonly MapBlocksRoom[] = ['alpha', 'black', 'layer', 'glow'];

/** Any stored value (an older or hand-edited save, a partial edit) as
 *  complete, clamped content. Unknown fields are kept for newer versions. */
export function normalizeMapBlocksContent(value: unknown): MapBlocksContent {
  const d = createDefaultMapBlocksContent();
  const v = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...v };
  for (const p of MAP_BLOCKS_PARAMS) out[p.key] = clampParam(p.key, v[p.key], d[p.key]);
  let cols = out.cols as number;
  let rows = out.rows as number;
  while (cols * rows > MAP_BLOCKS_MAX_CELLS) {
    if (cols >= rows) cols--;
    else rows--;
  }
  const origin = Array.isArray(v.waveOrigin) ? v.waveOrigin : d.waveOrigin;
  const regions = Array.isArray(v.regions) ? v.regions : [];
  const seqIds = Array.isArray(v.sequenceIds)
    ? v.sequenceIds.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, 24)
    : [...d.sequenceIds];
  return {
    ...(out as unknown as MapBlocksContent),
    version: 1,
    look: typeof v.look === 'string' ? v.look : v.look === null ? null : d.look,
    playing: typeof v.playing === 'boolean' ? v.playing : d.playing,
    playMode: oneOf(v.playMode, ALLOWED_PLAY_MODES, d.playMode),
    ease: oneOf(v.ease, ALLOWED_EASES, d.ease),
    sequenceEnabled: typeof v.sequenceEnabled === 'boolean' ? v.sequenceEnabled : d.sequenceEnabled,
    sequenceIds: seqIds.length > 0 ? seqIds : [...d.sequenceIds],
    sequenceMode: oneOf(v.sequenceMode, ['loop', 'pingpong'], d.sequenceMode),
    cols,
    rows,
    layout: oneOf(v.layout, ALLOWED_LAYOUTS, d.layout),
    louverAxis: oneOf(v.louverAxis, ['vertical', 'horizontal'], d.louverAxis),
    behavior: oneOf(v.behavior, ALLOWED_BEHAVIORS, d.behavior),
    symmetry: oneOf(v.symmetry, ALLOWED_SYMMETRIES, d.symmetry),
    hinge: oneOf(v.hinge, ['top', 'bottom', 'left', 'right'], d.hinge),
    waveShape: oneOf(v.waveShape, ALLOWED_WAVES, d.waveShape),
    waveOrigin: [unit(origin[0], 0.5), unit(origin[1], 0.5)],
    regions: regions
      .filter((r): r is MapBlocksRegion => !!r && typeof r === 'object' && ['structure', 'mover', 'opening'].includes((r as any).role) && Array.isArray((r as any).rect))
      .slice(0, 4096)
      .map((r) => ({ role: r.role, rect: [0, 1, 2, 3].map((i) => unit(r.rect[i], 0)) as MapBlocksRegion['rect'] })),
    restMode: oneOf(v.restMode, ['exact', 'sculpted'], d.restMode),
    room: oneOf(v.room, ALLOWED_ROOMS, d.room),
    facadeLayerId: typeof v.facadeLayerId === 'string' && v.facadeLayerId ? v.facadeLayerId : null,
    revealLayerId: typeof v.revealLayerId === 'string' && v.revealLayerId ? v.revealLayerId : null,
    glowColor: rgb(v.glowColor, d.glowColor),
    surfaceTint: rgb(v.surfaceTint, d.surfaceTint),
    material: oneOf(v.material, Object.keys(MAP_BLOCKS_MATERIALS) as MapBlocksMaterial[], d.material),
    lightColor: rgb(v.lightColor, d.lightColor),
  };
}

/** Map a single intuitive Density level (3..32) to harmonious 16:9 columns & rows. */
export function densityToGrid(density: number, layout: MapBlocksLayout): { cols: number; rows: number } {
  const n = Math.max(2, Math.min(36, Math.round(density)));
  if (layout === 'louvers') return { cols: Math.min(64, n * 2), rows: Math.min(64, n * 2) };
  const cols = Math.min(48, Math.max(2, Math.round(n * 1.6)));
  const rows = Math.min(32, Math.max(2, n));
  return { cols, rows };
}

/** The cell grid a wall paints on: columns and rows actually drawn. */
export function mapBlocksPaintGrid(content: MapBlocksContent): { cols: number; rows: number } {
  if (content.layout === 'louvers') {
    return content.louverAxis === 'horizontal' ? { cols: 1, rows: content.rows } : { cols: content.cols, rows: 1 };
  }
  return { cols: content.cols, rows: content.rows };
}

/** Paint one cell of the paint grid with `role` (or clear it with null). */
export function paintMapBlocksCell(
  content: MapBlocksContent,
  col: number,
  row: number,
  role: MapBlocksRole | null,
): MapBlocksRegion[] {
  const { cols, rows } = mapBlocksPaintGrid(content);
  const rect: MapBlocksRegion['rect'] = [col / cols, row / rows, (col + 1) / cols, (row + 1) / rows];
  const same = (r: MapBlocksRegion) => r.rect.every((x, i) => Math.abs(x - rect[i]) < 1e-6);
  const kept = content.regions.filter((r) => !same(r));
  return role ? [...kept, { role, rect }] : kept;
}

/** The role a cell of the paint grid has (its centre's last region). */
export function mapBlocksCellRole(content: MapBlocksContent, col: number, row: number): MapBlocksRole | null {
  const { cols, rows } = mapBlocksPaintGrid(content);
  const u = (col + 0.5) / cols;
  const v = (row + 0.5) / rows;
  let role: MapBlocksRole | null = null;
  for (const r of content.regions) {
    const [u0, v0, u1, v1] = r.rect;
    if (u >= Math.min(u0, u1) && u <= Math.max(u0, u1) && v >= Math.min(v0, v1) && v <= Math.max(v0, v1)) role = r.role;
  }
  return role;
}

export interface MapBlocksLook {
  id: string;
  label: string;
  accent: string;
  tag: string;
  /** Featured in the primary visual preset grid (legacy Looks stay callable by id). */
  featured?: boolean;
  look: Partial<MapBlocksContent>;
  layout: Partial<Pick<MapBlocksContent, 'layout' | 'cols' | 'rows' | 'louverAxis' | 'depth' | 'bevel' | 'relief'>>;
}

/** Pure Gallery White studio base shared by the stark architectural looks. */
const GALLERY_STUDIO: Partial<MapBlocksContent> = {
  material: 'plaster',
  surfaceTint: [255, 255, 255],
  restMode: 'sculpted',
  room: 'alpha',
  grout: 0.08,
  edgeBounce: 0,
  seamGlow: 0,
  chamberLight: 0,
  lightShafts: 0,
  bloom: 0,
  ssr: 0,
  studioStrips: 0.2,
  lightAngle: -52,
  lightElevation: 28,
  lightColor: [255, 252, 248],
  lightPower: 1.15,
  rimPower: 0.42,
  shadowSoftness: 1.15,
  fill: 0.5,
  perspective: 0.14,
  exposure: 1.06,
  perimeterLock: 0,
  regions: [],
};

export const MAP_BLOCKS_LOOKS: readonly MapBlocksLook[] = [
  // ── 12 Featured Gallery & Mapping Presets (directly modeled after reference contact sheets) ──
  {
    id: 'cube-relief',
    label: 'Cube Relief',
    accent: '#f0f0ee',
    tag: 'White Wave · AO',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'sculpt', symmetry: 'off', waveShape: 'linear', waveAngle: 0, waveSpread: 0.5,
      extrusion: 1.1, speed: 0.45, playMode: 'pingpong', playing: true, open: 0.85,
      lightAngle: -62, lightElevation: 22, fill: 0.52, rimPower: 0.35, perspective: 0.12,
    },
    layout: { layout: 'grid', cols: 14, rows: 8, depth: 1.2, bevel: 0.015, relief: 0 },
  },
  {
    id: 'hex-iris',
    label: 'Hex Iris',
    accent: '#dce4ec',
    tag: 'Radial · Transparent',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'dissolve', symmetry: 'quad', waveShape: 'radial', waveOrigin: [0.5, 0.5], waveSpread: 0.72,
      turn: 45, extrusion: 0.75, speed: 0.5, playMode: 'pingpong', playing: true, open: 0.65,
    },
    layout: { layout: 'hex', cols: 11, rows: 7, depth: 0.65, bevel: 0.03, relief: 0 },
  },
  {
    id: 'quad-mandala',
    label: 'Quad Mandala',
    accent: '#c8d6ff',
    tag: '4× Symmetry · Kaleido',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'dissolve', symmetry: 'radial6', waveShape: 'rings', waveOrigin: [0.5, 0.5], waveSpread: 0.68,
      turn: 120, extrusion: 0.9, speed: 0.42, playMode: 'pingpong', playing: true, open: 0.72,
      perspective: 0.22,
    },
    layout: { layout: 'hex', cols: 16, rows: 10, depth: 0.7, bevel: 0.035, relief: 0.04 },
  },
  {
    id: 'voronoi-shatter',
    label: 'Voronoi Shatter',
    accent: '#d8d4ce',
    tag: 'Fracture · Void',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'dissolve', symmetry: 'mirrorX', waveShape: 'radial', waveOrigin: [0.5, 0.5], waveSpread: 0.68,
      turn: 65, extrusion: 0.8, speed: 0.48, playMode: 'pingpong', playing: true, open: 0.62,
      grout: 0.22,
    },
    layout: { layout: 'voronoi', cols: 12, rows: 8, depth: 0.6, bevel: 0.03, relief: 0.06 },
  },
  {
    id: 'barcode-curtain',
    label: 'Slat Curtain',
    accent: '#cfd6e0',
    tag: 'Mirror Bars · Slide',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'curtain', symmetry: 'mirrorX', waveShape: 'radial', waveOrigin: [0.5, 0.5], waveSpread: 0.78,
      extrusion: 0.85, speed: 0.55, playMode: 'pingpong', playing: true, open: 0.7,
    },
    layout: { layout: 'louvers', cols: 26, rows: 1, louverAxis: 'vertical', depth: 0.75, bevel: 0.02, relief: 0 },
  },
  {
    id: 'origami-facets',
    label: 'Origami Fold',
    accent: '#e6dfd4',
    tag: 'Triangles · 4× Fold',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'origami', symmetry: 'quad', waveShape: 'diamond', waveOrigin: [0.5, 0.5], waveSpread: 0.65,
      turn: 110, extrusion: 0.6, speed: 0.45, playMode: 'pingpong', playing: true, open: 0.72,
    },
    layout: { layout: 'triangles', cols: 12, rows: 7, depth: 0.28, bevel: 0.025, relief: 0 },
  },
  {
    id: 'wave-echoes',
    label: 'Wave Echoes',
    accent: '#b4c6e0',
    tag: 'Acoustic · Slats',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'ripple', symmetry: 'quad', waveShape: 'radial', waveOrigin: [0.5, 0.5], waveSpread: 0.5,
      extrusion: 1.25, speed: 0.6, playMode: 'pingpong', playing: true, open: 0.9,
      lightAngle: -68, lightElevation: 18, fill: 0.42, rimPower: 0.7,
    },
    layout: { layout: 'louvers', cols: 38, rows: 1, louverAxis: 'vertical', depth: 0.85, bevel: 0.02, relief: 0 },
  },
  {
    id: 'pixel-dissolve',
    label: 'Pixel Scatter',
    accent: '#e0e6ee',
    tag: 'Noise · Micro Grid',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'dissolve', symmetry: 'off', waveShape: 'noise', waveSpread: 0.82,
      turn: 35, extrusion: 0.65, speed: 0.5, playMode: 'pingpong', playing: true, open: 0.68,
    },
    layout: { layout: 'grid', cols: 24, rows: 14, depth: 0.7, bevel: 0.02, relief: 0 },
  },
  {
    id: 'mirror-vortex',
    label: 'Mirror Vortex',
    accent: '#b8a8ff',
    tag: 'Radial 6× · Swirl',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'vortex', symmetry: 'radial6', waveShape: 'radial', waveOrigin: [0.5, 0.5], waveSpread: 0.72,
      tumble: 1.1, speed: 0.44, playMode: 'pingpong', playing: true, open: 0.58,
      perspective: 0.28,
    },
    layout: { layout: 'voronoi', cols: 12, rows: 8, depth: 0.5, bevel: 0.03, relief: 0.04 },
  },
  {
    id: 'checker-flip',
    label: 'Band Flip',
    accent: '#d0d0d0',
    tag: 'Graphic · 180° Bands',
    featured: true,
    look: {
      ...GALLERY_STUDIO,
      behavior: 'louvers', symmetry: 'quad', waveShape: 'rings', waveSpread: 0.68,
      turn: 180, speed: 0.52, playMode: 'pingpong', playing: true, open: 0.75,
    },
    layout: { layout: 'grid', cols: 14, rows: 10, louverAxis: 'horizontal', depth: 0.25, bevel: 0.02, relief: 0 },
  },
  {
    id: 'branchial',
    label: 'Porcelain Gills',
    tag: 'Scales · Tidal light',
    accent: '#acf0df',
    featured: true,
    look: {
      behavior: 'gills', material: 'alabaster', restMode: 'sculpted', open: 0.88,
      playing: true, playMode: 'pingpong', symmetry: 'off',
      turn: 73, extrusion: 0.22, speed: 0.35, waveShape: 'linear', waveAngle: -27, waveSpread: 0.62,
      perimeterLock: 0, edgeBounce: 0.82, seamGlow: 0.08, chamberLight: 1.25, glowColor: [62, 239, 209],
      lightAngle: 68, lightElevation: 14, fill: 0.24, lightPower: 0.96, rimPower: 0.46,
      bloom: 0.14, lightShafts: 0.09, motionBlur: 0.25, ssr: 0.2,
    },
    layout: { layout: 'hex', cols: 18, rows: 11, depth: 0.14, bevel: 0.035, relief: 0.02 },
  },
  {
    id: 'departure',
    label: 'Last Departure',
    tag: 'Two images · Flip',
    accent: '#ffb875',
    featured: true,
    look: {
      behavior: 'splitFlap', material: 'obsidian', restMode: 'exact', open: 0.5,
      playing: true, playMode: 'pingpong', symmetry: 'off',
      waveShape: 'linear', waveAngle: 12, waveSpread: 0.76, perimeterLock: 0,
      extrusion: 0.65, speed: 0.45, lightAngle: -58, lightElevation: 25, glowColor: [255, 144, 51],
      seamGlow: 0.025, chamberLight: 0.68, edgeBounce: 0.5, lightShafts: 0.05,
      bloom: 0.08, motionBlur: 0.28, ssr: 0.18, rimPower: 0.52,
    },
    layout: { layout: 'grid', cols: 16, rows: 9, louverAxis: 'horizontal', depth: 0.11, bevel: 0.02, relief: 0 },
  },
  // ── Additional Building-Mapping & Legacy Looks (preserved for saved projects & tests) ──
  {
    id: 'vault-breach',
    label: 'Vault Breach',
    accent: '#59a6ff',
    tag: 'Brick · Shockwave',
    look: {
      behavior: 'explode', material: 'concrete', restMode: 'sculpted', open: 0.42,
      playing: true, playMode: 'pingpong', symmetry: 'off',
      perimeterLock: 1, perimeterWidth: 2, perimeterJagged: 0.6, waveShape: 'radial', waveOrigin: [0.5, 0.5],
      waveSpread: 0.6, tumble: 1.2, edgeBounce: 1.35, seamGlow: 0.38, chamberLight: 1.5, lightShafts: 0.28,
      bloom: 0.38, roomShadow: 0.82, glowColor: [80, 165, 255], lightAngle: -40, lightElevation: 30, rimPower: 0.8, regions: [],
    },
    layout: { layout: 'brick', cols: 18, rows: 12, depth: 0.6, bevel: 0.05, relief: 0.14 },
  },
  {
    id: 'hinged-stone',
    label: 'Borrowed Room',
    accent: '#d4b88c',
    tag: 'Ashlar · Hinge',
    look: {
      behavior: 'tiles', hinge: 'right', material: 'limestone', restMode: 'sculpted', open: 0.45,
      playing: true, playMode: 'pingpong', symmetry: 'off',
      perimeterLock: 0, waveSpread: 0, room: 'layer', cavityDepth: 1.8, roomShadow: 0.8, edgeBounce: 1.1,
      seamGlow: 0.18, chamberLight: 1.1, lightShafts: 0.16, bloom: 0.25, grout: 0.42, lightAngle: -44,
      lightElevation: 28, rimPower: 0.65, perspective: 0.22,
      regions: [
        { role: 'structure', rect: [0, 0, 1, 1] },
        { role: 'mover', rect: [2 / 6, 1 / 4, 3 / 6, 2 / 4] },
      ],
    },
    layout: { layout: 'ashlar', cols: 6, rows: 4, depth: 0.55, bevel: 0.06, relief: 0.1 },
  },
  {
    id: 'chrome-louvers',
    label: 'Chrome Louvers',
    accent: '#b8dcff',
    tag: 'Steel · 180° Flip',
    look: {
      behavior: 'louvers', material: 'chrome', restMode: 'sculpted', open: 0.45,
      playing: true, playMode: 'pingpong', symmetry: 'off',
      turn: 180, waveShape: 'linear', waveAngle: 0, waveSpread: 0.6, perimeterLock: 0, edgeBounce: 0.75,
      seamGlow: 0.14, chamberLight: 0.85, lightShafts: 0.12, bloom: 0.34, ssr: 0.95, studioStrips: 1.0,
      lightAngle: 52, lightElevation: 25, rimPower: 1.1, lightColor: [205, 236, 255], regions: [],
    },
    layout: { layout: 'louvers', cols: 22, louverAxis: 'vertical', depth: 0.28, bevel: 0.045, relief: 0.0 },
  },
];

/** Apply a Look: its motion, material and lighting; its layout only when
 *  `withLayout` (mapped sources & painted regions are kept unless the Look brings its own). */
export function applyMapBlocksLook(content: MapBlocksContent, id: string, withLayout = false): MapBlocksContent {
  const look = MAP_BLOCKS_LOOKS.find((l) => l.id === id);
  if (!look) return content;
  const next = { ...content, ...look.look, ...(withLayout ? look.layout : {}), look: id };
  return normalizeMapBlocksContent(next);
}

const MAP_BLOCK_TYPES = new Set(['map-blocks']);

/** Why `revealId` cannot feed `layerId`'s room, or null when it can. */
export function mapBlocksRevealProblem(layerId: string, revealId: string | null, layers: readonly Layer[]): string | null {
  if (!revealId) return null;
  if (revealId === layerId) return 'A wall cannot show itself in its own room.';
  const byId = new Map(layers.map((l) => [l.id, l]));
  if (!byId.has(revealId)) return 'The room layer is missing. Pick another layer.';
  const visiting = new Set([layerId]);
  const complete = new Set<string>();
  const path = [layerId];
  function visit(id: string): string | null {
    if (visiting.has(id)) return 'Feedback: ' + [...path, id].map((k) => byId.get(k)?.name ?? k).join(' → ');
    if (complete.has(id)) return null;
    const layer = byId.get(id);
    if (!layer || !MAP_BLOCK_TYPES.has(layer.type)) return null;
    visiting.add(id);
    path.push(id);
    const c = layer.mapBlocksContent;
    for (const input of [c?.facadeLayerId, c?.room === 'layer' ? c.revealLayerId : null]) {
      if (!input) continue;
      const problem = visit(input);
      if (problem) return problem;
    }
    path.pop();
    visiting.delete(id);
    complete.add(id);
    return null;
  }
  return visit(revealId);
}

/** Layers a wall's room can show: everything but itself, masks and groups. */
export function mapBlocksRevealCandidates(layerId: string, layers: readonly Layer[]): Layer[] {
  return layers.filter((l) => l.id !== layerId && l.type !== 'mask' && l.type !== 'group' && !mapBlocksRevealProblem(layerId, l.id, layers));
}

/** An sRGB 0-255 color as linear 0-1. */
const linear = (c: Rgb): Rgb => c.map((x) => Math.pow(x / 255, 2.2)) as Rgb;

/** The Apparition scene for a Map Blocks layer. */
export function mapBlocksForgeParams(layer: Pick<Layer, 'id' | 'mapBlocksContent'>, layers: readonly Layer[] = []) {
  const c = normalizeMapBlocksContent(layer.mapBlocksContent);
  const facadeOk = c.facadeLayerId && c.facadeMix > 0 && !mapBlocksRevealProblem(layer.id, c.facadeLayerId, layers);
  const revealOk = c.room === 'layer' && c.revealLayerId && !mapBlocksRevealProblem(layer.id, c.revealLayerId, layers);
  const m = MAP_BLOCKS_MATERIALS[c.material];
  const tint = linear(c.surfaceTint);
  const tintedAlbedo: Rgb = [m.albedo[0] * tint[0], m.albedo[1] * tint[1], m.albedo[2] * tint[2]];
  const fill = c.fill;
  const noRoom = c.room === 'alpha' || c.room === 'black';
  const fogDensity = noRoom ? 0 : c.lightShafts * 0.14;
  return {
    forge: {
      ...(facadeOk ? { facadeSource: `layer-frame:${c.facadeLayerId}`, facadeMix: c.facadeMix, facadeEmission: c.facadeEmission } : {}),
      ...(revealOk ? { revealSource: `layer-frame:${c.revealLayerId}` } : {}),
      ambient: {
        sky: [0.68 * fill, 0.7 * fill, 0.74 * fill],
        ground: [0.3 * fill, 0.29 * fill, 0.28 * fill],
        strips: c.studioStrips,
      },
      fog: {
        density: fogDensity,
        heightFalloff: 0.08,
        anisotropy: 0.72,
        noise: 0.42,
        albedo: [0.92, 0.93, 0.97],
        ambient: 0.02,
        far: 24,
      },
      smoke: { density: 0 },
      optics: {
        taa: true,
        ssr: c.ssr,
        bloom: c.bloom,
        streak: c.bloom * 0.25,
        dispersion: 0,
        vignette: noRoom ? 0 : 0.1,
        maxCoc: 0,
        shutter: c.motionBlur,
        exposure: c.exposure,
      },
      producers: [
        {
          kind: 'blocks',
          layout: c.layout,
          cols: c.cols,
          rows: c.rows,
          louverAxis: c.louverAxis,
          depth: c.depth,
          bevel: c.bevel,
          grout: c.grout,
          relief: c.relief,
          behavior: c.behavior,
          playing: c.playing,
          playMode: c.playMode,
          ease: c.ease,
          playOrigin: c.playOrigin,
          symmetry: c.symmetry,
          open: c.open,
          hinge: c.hinge,
          turn: c.turn,
          extrusion: c.extrusion,
          speed: c.speed,
          waveShape: c.waveShape,
          waveAngle: c.waveAngle,
          waveOrigin: c.waveOrigin,
          waveSpread: c.waveSpread,
          perimeterLock: c.perimeterLock,
          perimeterWidth: c.perimeterWidth,
          perimeterJagged: c.perimeterJagged,
          regions: c.regions,
          gravity: c.gravity,
          tumble: c.tumble,
          audio: c.audio,
          memory: c.memory,
          seed: c.seed,
          restMode: c.restMode,
          room: c.room === 'layer' && !revealOk ? 'glow' : c.room,
          cavityDepth: c.cavityDepth,
          roomGain: c.room === 'layer' && !revealOk ? 0.45 * c.roomGain : c.roomGain,
          roomShadow: c.roomShadow,
          edgeBounce: c.edgeBounce,
          seamGlow: c.seamGlow,
          recessAO: c.recessAO,
          chamberLight: c.chamberLight,
          translucency: m.translucency ?? 0,
          glowColor: linear(c.glowColor),
          material: {
            albedo: tintedAlbedo,
            roughness: m.roughness,
            metallic: m.metallic,
            clearcoat: m.clearcoat,
            ...(m.finish ?? {}),
          },
          perspective: c.perspective,
          lightAngle: c.lightAngle,
          lightElevation: c.lightElevation,
          lightColor: linear(c.lightColor),
          lightPower: c.lightPower,
          rimPower: c.rimPower,
          shadowSoftness: c.shadowSoftness,
        },
      ],
    },
  };
}
