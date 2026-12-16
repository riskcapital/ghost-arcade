/**
 * Map Blocks: a Mapping layer of 3D architectural stonework in front of a
 * recessed 3D chamber that hinges, crumbles, breaches, folds, ripples,
 * turns or spirals to reveal a live layer behind it.
 *
 * The content here is what the project saves; `mapBlocksForgeParams` turns
 * it into the Apparition scene the native core draws (`ghost_forge/blocks.rs`):
 * the core solves the camera and 4-light architectural rig from the wall
 * itself, so the rest wall fills the layer's frame exactly before the layer's
 * own placement and warp.
 *
 * Elevation coordinates are 0..1 from the frame's top left, like the
 * painted regions and the wave origin.
 */
import type { Layer } from '$lib/types';

export type MapBlocksLayout = 'grid' | 'brick' | 'louvers' | 'hex' | 'voronoi' | 'triangles' | 'ashlar';
export type MapBlocksBehavior = 'tiles' | 'crumble' | 'explode' | 'louvers' | 'pistons' | 'origami' | 'ripple' | 'vortex' | 'gills' | 'splitFlap';
export type MapBlocksRoom = 'layer' | 'alpha' | 'glow';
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

/** A painted role over a rectangle of the elevation (survives regridding:
 *  a cell takes the role of the last region its centre falls in). */
export interface MapBlocksRegion {
  role: MapBlocksRole;
  rect: [number, number, number, number];
}

export interface MapBlocksContent {
  version: 1;
  /** The Look last applied (display only). */
  look: string | null;
  layout: MapBlocksLayout;
  cols: number;
  rows: number;
  louverAxis: 'vertical' | 'horizontal';
  depth: number;
  bevel: number;
  grout: number;
  /** Subtle per-stone Z relief jitter when sculpted (0..0.6). */
  relief: number;
  behavior: MapBlocksBehavior;
  open: number;
  hinge: MapBlocksHinge;
  turn: number;
  extrusion: number;
  speed: number;
  waveShape: 'linear' | 'radial';
  waveAngle: number;
  waveOrigin: [number, number];
  waveSpread: number;
  perimeterLock: number;
  perimeterWidth: number;
  perimeterJagged: number;
  regions: MapBlocksRegion[];
  gravity: number;
  tumble: number;
  audio: number;
  memory: number;
  seed: number;
  /** Exact: one flat front at Open 0, seams appear as it opens. */
  restMode: 'exact' | 'sculpted';
  room: MapBlocksRoom;
  /** The layer shown in the room (its frame before placement and warp). */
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
  /** Dynamic interior chamber light shining outward through cracks (0..3). */
  chamberLight: number;
  /** Volumetric light shafts density (0..1). */
  lightShafts: number;
  glowColor: Rgb;
  material: MapBlocksMaterial;
  perspective: number;
  lightAngle: number;
  lightElevation: number;
  lightColor: Rgb;
  lightPower: number;
  /** Grazing bevel rim light (0..3). */
  rimPower: number;
  shadowSoftness: number;
  fill: number;
  /** Optical bloom & streak intensity (0..1). */
  bloom: number;
  /** Screen-space reflections (0..1). */
  ssr: number;
  /** Studio environment reflection strips for bevel catch-lights (0..1). */
  studioStrips: number;
  /** Motion blur shutter (0..1). */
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
  /** Whole numbers only. */
  integer?: boolean;
}

/** Every number the panel and the timeline can set, with its range. */
export const MAP_BLOCKS_PARAMS: readonly MapBlocksParam[] = [
  { key: 'facadeMix', label: 'Image mix', min: 0, max: 1, step: 0.01 },
  { key: 'facadeEmission', label: 'Self illumination', min: 0, max: 1, step: 0.01 },
  { key: 'open', label: 'Open', min: 0, max: 1, step: 0.001 },
  { key: 'cols', label: 'Columns', min: 1, max: 64, step: 1, integer: true },
  { key: 'rows', label: 'Rows', min: 1, max: 64, step: 1, integer: true },
  { key: 'depth', label: 'Thickness', min: 0.05, max: 3, step: 0.01 },
  { key: 'bevel', label: 'Bevel', min: 0, max: 0.3, step: 0.005 },
  { key: 'grout', label: 'Groove shade', min: 0, max: 1, step: 0.01 },
  { key: 'relief', label: 'Stone relief', min: 0, max: 0.6, step: 0.01 },
  { key: 'turn', label: 'Turn (°)', min: 0, max: 360, step: 1 },
  { key: 'extrusion', label: 'Travel', min: -3, max: 3, step: 0.01 },
  { key: 'speed', label: 'Speed', min: 0, max: 4, step: 0.01 },
  { key: 'waveAngle', label: 'Direction (°)', min: -180, max: 180, step: 1 },
  { key: 'waveSpread', label: 'Stagger', min: 0, max: 0.95, step: 0.01 },
  { key: 'perimeterLock', label: 'Perimeter lock', min: 0, max: 1, step: 0.01 },
  { key: 'perimeterWidth', label: 'Perimeter width', min: 0, max: 16, step: 0.1 },
  { key: 'perimeterJagged', label: 'Ragged edge', min: 0, max: 1, step: 0.01 },
  { key: 'gravity', label: 'Gravity', min: 0, max: 3, step: 0.01 },
  { key: 'tumble', label: 'Tumble', min: 0, max: 3, step: 0.01 },
  { key: 'audio', label: 'Audio push', min: 0, max: 2, step: 0.01 },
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
  { key: 'lightAngle', label: 'Key angle (°)', min: -89, max: 89, step: 1 },
  { key: 'lightElevation', label: 'Key height (°)', min: -60, max: 89, step: 1 },
  { key: 'lightPower', label: 'Key power', min: 0, max: 8, step: 0.01 },
  { key: 'rimPower', label: 'Bevel rim light', min: 0, max: 3, step: 0.01 },
  { key: 'shadowSoftness', label: 'Shadow softness', min: 0, max: 4, step: 0.01 },
  { key: 'fill', label: 'Fill light', min: 0, max: 1, step: 0.01 },
  { key: 'bloom', label: 'Bloom', min: 0, max: 1, step: 0.01 },
  { key: 'ssr', label: 'Reflections', min: 0, max: 1, step: 0.01 },
  { key: 'studioStrips', label: 'Bevel catch-light', min: 0, max: 1, step: 0.01 },
  { key: 'motionBlur', label: 'Motion blur', min: 0, max: 1, step: 0.01 },
  { key: 'exposure', label: 'Exposure', min: 0.05, max: 4, step: 0.01 },
];

const PARAM_BY_KEY = new Map(MAP_BLOCKS_PARAMS.map((p) => [p.key, p]));

export const MAP_BLOCKS_LAYOUTS: readonly { value: MapBlocksLayout; label: string }[] = [
  { value: 'grid', label: 'Ashlar grid' },
  { value: 'brick', label: 'Running bond' },
  { value: 'ashlar', label: 'Irregular stonework' },
  { value: 'voronoi', label: 'Voronoi shatter' },
  { value: 'triangles', label: 'Origami facets' },
  { value: 'louvers', label: 'Louvers' },
  { value: 'hex', label: 'Basalt hex' },
];

export const MAP_BLOCKS_BEHAVIORS: readonly { value: MapBlocksBehavior; label: string; description: string }[] = [
  { value: 'tiles', label: 'Hinge', description: 'Stones swing out on one edge to open the room.' },
  { value: 'crumble', label: 'Crumble', description: 'Seismic tremor, tip forward, gravity fall and sill bounce.' },
  { value: 'explode', label: 'Breach', description: 'Radial shockwave blast while a locked jagged frame holds.' },
  { value: 'louvers', label: 'Louvers', description: 'Blades turn on their axes; widest open at 90°.' },
  { value: 'pistons', label: 'Pistons', description: 'Stones push out and sink back in a multi-harmonic wave.' },
  { value: 'origami', label: 'Origami', description: 'Alternating facets fold along shared edges into 3D relief.' },
  { value: 'ripple', label: 'Ripple', description: 'Concentric seismic rings tilt and lift stones like liquid stone.' },
  { value: 'gills', label: 'Gills', description: 'A leading band of light lifts rows of scales, then releases them.' },
  { value: 'splitFlap', label: 'Split flap', description: 'Flip from the facade to a second image on the reverse side.' },
  { value: 'vortex', label: 'Vortex', description: 'Stones peel off and spiral inward into the glowing chamber.' },
];

export const MAP_BLOCKS_ROLES: readonly { value: MapBlocksRole; label: string; description: string }[] = [
  { value: 'structure', label: 'Structure', description: 'Never moves and keeps casting shadows.' },
  { value: 'mover', label: 'Mover', description: 'Always moves, even inside a locked perimeter.' },
  { value: 'opening', label: 'Opening', description: 'No masonry: the room shows through.' },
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
  /** Linear albedo. */
  albedo: Rgb;
  roughness: number;
  metallic: number;
  clearcoat: number;
  /** Real blurred room transmission on front faces (0 opaque .. 1 frosted glass). */
  translucency?: number;
  /** Luxury Apparition PBR surface finish (parsed directly by `ghost_forge/layer.rs`). */
  finish?: MaterialFinishSpec;
}

/** Architectural PBR materials wired to Apparition's procedural micro-detail, SSS, iridescence and clearcoat. */
export const MAP_BLOCKS_MATERIALS: Readonly<Record<MapBlocksMaterial, MaterialPreset>> = {
  plaster: {
    label: 'Venetian plaster',
    albedo: [0.76, 0.72, 0.65],
    roughness: 0.76,
    metallic: 0,
    clearcoat: 0.08,
    finish: { microPattern: 'concrete', microScale: 18, microStrength: 0.28, sheen: 0.12 },
  },
  limestone: {
    label: 'Travertine stone',
    albedo: [0.68, 0.59, 0.45],
    roughness: 0.72,
    metallic: 0,
    clearcoat: 0.05,
    finish: { microPattern: 'stone', microScale: 10, microStrength: 0.52 },
  },
  concrete: {
    label: 'Brutalist concrete',
    albedo: [0.34, 0.35, 0.36],
    roughness: 0.86,
    metallic: 0,
    clearcoat: 0,
    finish: { microPattern: 'concrete', microScale: 24, microStrength: 0.62 },
  },
  alabaster: {
    label: 'Carved alabaster',
    albedo: [0.88, 0.84, 0.77],
    roughness: 0.34,
    metallic: 0,
    clearcoat: 0.38,
    translucency: 0.16,
    finish: { microPattern: 'stone', microScale: 8, microStrength: 0.22, sss: 0.5, sssColor: [1.0, 0.72, 0.45], attenuation: 14 },
  },
  brick: {
    label: 'Kiln brick',
    albedo: [0.44, 0.14, 0.08],
    roughness: 0.82,
    metallic: 0,
    clearcoat: 0.04,
    finish: { microPattern: 'stone', microScale: 22, microStrength: 0.58 },
  },
  obsidian: {
    label: 'Obsidian basalt',
    albedo: [0.032, 0.035, 0.042],
    roughness: 0.15,
    metallic: 0.1,
    clearcoat: 0.9,
    finish: { microPattern: 'stone', microScale: 14, microStrength: 0.34 },
  },
  chrome: {
    label: 'Mirror steel',
    albedo: [0.9, 0.91, 0.94],
    roughness: 0.1,
    metallic: 1,
    clearcoat: 0.15,
    finish: { microPattern: 'brushed', microScale: 45, microStrength: 0.22, anisotropy: 0.55 },
  },
  brass: {
    label: 'Hammered brass',
    albedo: [0.94, 0.62, 0.25],
    roughness: 0.24,
    metallic: 1,
    clearcoat: 0.15,
    finish: { microPattern: 'hammered', microScale: 16, microStrength: 0.45, anisotropy: 0.25 },
  },
  copper: {
    label: 'Aged copper',
    albedo: [0.82, 0.38, 0.22],
    roughness: 0.32,
    metallic: 0.92,
    clearcoat: 0.18,
    finish: { microPattern: 'hammered', microScale: 20, microStrength: 0.42, sheen: 0.15 },
  },
  dichroic: {
    label: 'Dichroic prism',
    albedo: [0.1, 0.12, 0.18],
    roughness: 0.12,
    metallic: 0.35,
    clearcoat: 1,
    translucency: 0.28,
    finish: { iridescence: 0.92, filmThicknessNm: 465, filmIor: 1.55, microPattern: 'frost', microScale: 32, microStrength: 0.12 },
  },
  mercury: {
    label: 'Liquid mercury',
    albedo: [0.92, 0.94, 0.97],
    roughness: 0.06,
    metallic: 1,
    clearcoat: 0.4,
    finish: { microPattern: 'liquid', microScale: 10, microStrength: 0.38, coverage: 0.85, coatRoughness: 0.05, coatGlaze: 0.85, coatMetal: 1 },
  },
  'frosted-glass': {
    label: 'Frosted glass',
    albedo: [0.74, 0.82, 0.9],
    roughness: 0.26,
    metallic: 0,
    clearcoat: 1,
    translucency: 0.74,
    finish: { microPattern: 'frost', microScale: 36, microStrength: 0.48, sss: 0.35, sssColor: [0.7, 0.86, 1.0], attenuation: 10 },
  },
};

export function createDefaultMapBlocksContent(): MapBlocksContent {
  return {
    version: 1,
    look: null,
    layout: 'grid',
    cols: 6,
    rows: 4,
    louverAxis: 'vertical',
    depth: 0.55,
    bevel: 0.065,
    grout: 0.48,
    relief: 0.12,
    behavior: 'tiles',
    open: 0.28,
    hinge: 'top',
    turn: 90,
    extrusion: 0.75,
    speed: 0.5,
    waveShape: 'radial',
    waveAngle: 90,
    waveOrigin: [0.5, 0.5],
    waveSpread: 0.55,
    perimeterLock: 0,
    perimeterWidth: 1,
    perimeterJagged: 0.35,
    regions: [],
    gravity: 1,
    tumble: 1,
    audio: 0,
    memory: 0.4,
    seed: 7,
    restMode: 'sculpted',
    room: 'layer',
    facadeLayerId: null,
    facadeMix: 1,
    facadeEmission: 0.25,
    revealLayerId: null,
    cavityDepth: 1.8,
    roomGain: 1.15,
    roomShadow: 0.78,
    edgeBounce: 1.05,
    seamGlow: 0.22,
    recessAO: 0.55,
    chamberLight: 1.0,
    lightShafts: 0.18,
    glowColor: [255, 138, 56],
    material: 'plaster',
    perspective: 0.22,
    lightAngle: -55,
    lightElevation: 35,
    lightColor: [255, 240, 220],
    lightPower: 1.15,
    rimPower: 0.65,
    shadowSoftness: 0.8,
    fill: 0.22,
    bloom: 0.3,
    ssr: 0.65,
    studioStrips: 0.65,
    motionBlur: 0.3,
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
const ALLOWED_BEHAVIORS: readonly MapBlocksBehavior[] = ['tiles', 'crumble', 'explode', 'louvers', 'pistons', 'origami', 'ripple', 'vortex', 'gills', 'splitFlap'];

/** Any stored value (an older or hand-edited save, a partial edit) as
 *  complete, clamped content. Unknown fields are kept for newer versions. */
export function normalizeMapBlocksContent(value: unknown): MapBlocksContent {
  const d = createDefaultMapBlocksContent();
  const v = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...v };
  for (const p of MAP_BLOCKS_PARAMS) out[p.key] = clampParam(p.key, v[p.key], d[p.key]);
  // Keep the wall inside the cell budget.
  let cols = out.cols as number;
  let rows = out.rows as number;
  while (cols * rows > MAP_BLOCKS_MAX_CELLS) {
    if (cols >= rows) cols--;
    else rows--;
  }
  const origin = Array.isArray(v.waveOrigin) ? v.waveOrigin : d.waveOrigin;
  const regions = Array.isArray(v.regions) ? v.regions : [];
  return {
    ...(out as unknown as MapBlocksContent),
    version: 1,
    look: typeof v.look === 'string' ? v.look : null,
    cols,
    rows,
    layout: oneOf(v.layout, ALLOWED_LAYOUTS, d.layout),
    louverAxis: oneOf(v.louverAxis, ['vertical', 'horizontal'], d.louverAxis),
    behavior: oneOf(v.behavior, ALLOWED_BEHAVIORS, d.behavior),
    hinge: oneOf(v.hinge, ['top', 'bottom', 'left', 'right'], d.hinge),
    waveShape: oneOf(v.waveShape, ['linear', 'radial'], d.waveShape),
    waveOrigin: [unit(origin[0], 0.5), unit(origin[1], 0.5)],
    regions: regions
      .filter((r): r is MapBlocksRegion => !!r && typeof r === 'object' && ['structure', 'mover', 'opening'].includes((r as any).role) && Array.isArray((r as any).rect))
      .slice(0, 4096)
      .map((r) => ({ role: r.role, rect: [0, 1, 2, 3].map((i) => unit(r.rect[i], 0)) as MapBlocksRegion['rect'] })),
    restMode: oneOf(v.restMode, ['exact', 'sculpted'], d.restMode),
    room: oneOf(v.room, ['layer', 'alpha', 'glow'], d.room),
    facadeLayerId: typeof v.facadeLayerId === 'string' && v.facadeLayerId ? v.facadeLayerId : null,
    revealLayerId: typeof v.revealLayerId === 'string' && v.revealLayerId ? v.revealLayerId : null,
    glowColor: rgb(v.glowColor, d.glowColor),
    material: oneOf(v.material, Object.keys(MAP_BLOCKS_MATERIALS) as MapBlocksMaterial[], d.material),
    lightColor: rgb(v.lightColor, d.lightColor),
  };
}

/** The cell grid a wall paints on: columns and rows actually drawn. */
export function mapBlocksPaintGrid(content: MapBlocksContent): { cols: number; rows: number } {
  if (content.layout === 'louvers') {
    return content.louverAxis === 'horizontal' ? { cols: 1, rows: content.rows } : { cols: content.cols, rows: 1 };
  }
  return { cols: content.cols, rows: content.rows };
}

/** Paint one cell of the paint grid with `role` (or clear it with null):
 *  the region is that cell's rectangle, replacing any region with the same
 *  rectangle. */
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
  /** Accent hex swatch shown on the Look card. */
  accent: string;
  /** Short subtitle shown on the Look card. */
  tag: string;
  /** Motion, material and lighting: what applying the Look changes. */
  look: Partial<MapBlocksContent>;
  /** The layout it was made for: applied only when asked. */
  layout: Partial<Pick<MapBlocksContent, 'layout' | 'cols' | 'rows' | 'louverAxis' | 'depth' | 'bevel' | 'relief'>>;
}

export const MAP_BLOCKS_LOOKS: readonly MapBlocksLook[] = [
  {
    id: 'branchial',
    label: 'Porcelain Gills',
    tag: 'Scales · Tidal light',
    accent: '#acf0df',
    look: {
      behavior: 'gills', material: 'alabaster', restMode: 'sculpted', open: 0.88,
      turn: 73, extrusion: 0.22, speed: 0.29, waveShape: 'linear', waveAngle: -27, waveSpread: 0.62,
      perimeterLock: 0, edgeBounce: 0.82, seamGlow: 0.08, chamberLight: 1.25, glowColor: [62, 239, 209],
      lightAngle: 68, lightElevation: 14, fill: 0.17, lightPower: 0.92, rimPower: 0.46,
      bloom: 0.14, lightShafts: 0.09, motionBlur: 0.25, ssr: 0.2,
    },
    layout: { layout: 'hex', cols: 18, rows: 11, depth: 0.14, bevel: 0.035, relief: 0.02 },
  },
  {
    id: 'departure',
    label: 'Last Departure',
    tag: 'Two images · Flip',
    accent: '#ffb875',
    look: {
      behavior: 'splitFlap', material: 'obsidian', restMode: 'exact', open: 0.5,
      waveShape: 'linear', waveAngle: 12, waveSpread: 0.76, perimeterLock: 0,
      extrusion: 0.65, lightAngle: -58, lightElevation: 25, glowColor: [255, 144, 51],
      seamGlow: 0.025, chamberLight: 0.68, edgeBounce: 0.5, lightShafts: 0.05,
      bloom: 0.08, motionBlur: 0.28, ssr: 0.18, rimPower: 0.52,
    },
    layout: { layout: 'grid', cols: 16, rows: 9, louverAxis: 'horizontal', depth: 0.11, bevel: 0.02, relief: 0 },
  },
  {
    id: 'cathedral-breach',
    label: 'Cathedral Breach',
    accent: '#ff8a38',
    tag: 'Voronoi · Shafts',
    look: {
      behavior: 'explode', material: 'concrete', restMode: 'sculpted', open: 0.36,
      perimeterLock: 1, perimeterWidth: 1.6, perimeterJagged: 0.72, waveShape: 'radial', waveOrigin: [0.5, 0.5],
      waveSpread: 0.58, tumble: 1.15, edgeBounce: 1.6, seamGlow: 0.55, chamberLight: 1.75, lightShafts: 0.34,
      bloom: 0.42, glowColor: [255, 130, 48], lightAngle: -48, lightElevation: 32, rimPower: 0.9, perspective: 0.28, regions: [],
    },
    layout: { layout: 'voronoi', cols: 10, rows: 7, depth: 0.68, bevel: 0.055, relief: 0.16 },
  },
  {
    id: 'hinged-stone',
    label: 'Borrowed Room',
    accent: '#d4b88c',
    tag: 'Ashlar · Hinge',
    look: {
      behavior: 'tiles', hinge: 'right', material: 'limestone', restMode: 'sculpted', open: 0.45,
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
    id: 'vault-breach',
    label: 'Vault Breach',
    accent: '#59a6ff',
    tag: 'Brick · Shockwave',
    look: {
      behavior: 'explode', material: 'concrete', restMode: 'sculpted', open: 0.42,
      perimeterLock: 1, perimeterWidth: 2, perimeterJagged: 0.6, waveShape: 'radial', waveOrigin: [0.5, 0.5],
      waveSpread: 0.6, tumble: 1.2, edgeBounce: 1.35, seamGlow: 0.38, chamberLight: 1.5, lightShafts: 0.28,
      bloom: 0.38, roomShadow: 0.82, glowColor: [80, 165, 255], lightAngle: -40, lightElevation: 30, rimPower: 0.8, regions: [],
    },
    layout: { layout: 'brick', cols: 18, rows: 12, depth: 0.6, bevel: 0.05, relief: 0.14 },
  },
  {
    id: 'falling-masonry',
    label: 'Falling Masonry',
    accent: '#c98856',
    tag: 'Crumble · Bounce',
    look: {
      behavior: 'crumble', material: 'limestone', restMode: 'sculpted', open: 0.34,
      perimeterLock: 0, waveShape: 'linear', waveAngle: 90, waveSpread: 0.72, gravity: 1.1, tumble: 1.05,
      grout: 0.75, roomShadow: 0.85, edgeBounce: 0.95, seamGlow: 0.25, chamberLight: 1.2, lightShafts: 0.22,
      bloom: 0.28, lightAngle: -60, lightElevation: 40, rimPower: 0.7, regions: [],
    },
    layout: { layout: 'brick', cols: 18, rows: 12, depth: 0.58, bevel: 0.06, relief: 0.16 },
  },
  {
    id: 'obsidian-monolith',
    label: 'Obsidian Kinetic',
    accent: '#7f9cff',
    tag: 'Pistons · SSR',
    look: {
      behavior: 'pistons', material: 'obsidian', restMode: 'sculpted', open: 0.68,
      extrusion: 0.95, speed: 0.45, waveShape: 'radial', waveOrigin: [0.5, 0.5], perimeterLock: 0,
      edgeBounce: 1.35, seamGlow: 0.42, chamberLight: 1.1, lightShafts: 0.14, bloom: 0.36, ssr: 0.9,
      studioStrips: 0.95, glowColor: [110, 150, 255], lightAngle: -68, lightElevation: 24, lightPower: 1.35,
      rimPower: 1.2, fill: 0.14, regions: [],
    },
    layout: { layout: 'grid', cols: 14, rows: 9, depth: 0.9, bevel: 0.05, relief: 0.08 },
  },
  {
    id: 'chrome-louvers',
    label: 'Chrome Louvers',
    accent: '#b8dcff',
    tag: 'Steel · 180° Flip',
    look: {
      behavior: 'louvers', material: 'chrome', restMode: 'sculpted', open: 0.45,
      turn: 180, waveShape: 'linear', waveAngle: 0, waveSpread: 0.6, perimeterLock: 0, edgeBounce: 0.75,
      seamGlow: 0.14, chamberLight: 0.85, lightShafts: 0.12, bloom: 0.34, ssr: 0.95, studioStrips: 1.0,
      lightAngle: 52, lightElevation: 25, rimPower: 1.1, lightColor: [205, 236, 255], regions: [],
    },
    layout: { layout: 'louvers', cols: 22, louverAxis: 'vertical', depth: 0.28, bevel: 0.045, relief: 0.0 },
  },
  {
    id: 'frosted-louvers',
    label: 'Frosted Glass',
    accent: '#8cd9ff',
    tag: 'Translucent · Glow',
    look: {
      behavior: 'louvers', material: 'frosted-glass', restMode: 'sculpted', open: 0.25,
      turn: 115, waveShape: 'linear', waveAngle: 0, waveSpread: 0.55, perimeterLock: 0, roomGain: 1.35,
      edgeBounce: 1.2, seamGlow: 0.22, chamberLight: 1.25, lightShafts: 0.2, bloom: 0.38, ssr: 0.85,
      studioStrips: 0.85, lightAngle: -50, lightElevation: 22, rimPower: 1.0, regions: [],
    },
    layout: { layout: 'louvers', cols: 16, louverAxis: 'vertical', depth: 0.24, bevel: 0.05, relief: 0.04 },
  },
  {
    id: 'origami-brass',
    label: 'Origami Brass',
    accent: '#f0a94c',
    tag: 'Triangles · Fold',
    look: {
      behavior: 'origami', material: 'brass', restMode: 'sculpted', open: 0.52,
      turn: 95, extrusion: 0.55, waveShape: 'radial', waveOrigin: [0.5, 0.5], waveSpread: 0.62,
      perimeterLock: 0, edgeBounce: 1.15, seamGlow: 0.3, chamberLight: 1.2, lightShafts: 0.18,
      bloom: 0.36, ssr: 0.85, studioStrips: 0.9, glowColor: [255, 190, 95], lightAngle: -58,
      lightElevation: 30, rimPower: 1.05, regions: [],
    },
    layout: { layout: 'triangles', cols: 10, rows: 6, depth: 0.35, bevel: 0.045, relief: 0.06 },
  },
  {
    id: 'seismic-ripple',
    label: 'Seismic Ripple',
    accent: '#ff6440',
    tag: 'Hex · Liquid Stone',
    look: {
      behavior: 'ripple', material: 'obsidian', restMode: 'sculpted', open: 0.78,
      extrusion: 1.05, speed: 0.65, waveShape: 'radial', waveOrigin: [0.5, 0.5], perimeterLock: 0,
      edgeBounce: 1.5, seamGlow: 0.58, chamberLight: 1.4, lightShafts: 0.24, bloom: 0.44, ssr: 0.8,
      studioStrips: 0.85, glowColor: [255, 88, 38], lightAngle: -62, lightElevation: 26, rimPower: 1.15, regions: [],
    },
    layout: { layout: 'hex', cols: 14, rows: 9, depth: 0.85, bevel: 0.06, relief: 0.1 },
  },
  {
    id: 'portal-vortex',
    label: 'Portal Vortex',
    accent: '#b47cff',
    tag: 'Dichroic · Swirl',
    look: {
      behavior: 'vortex', material: 'dichroic', restMode: 'sculpted', open: 0.46,
      tumble: 1.25, waveShape: 'radial', waveOrigin: [0.5, 0.5], waveSpread: 0.68,
      perimeterLock: 1, perimeterWidth: 1.4, perimeterJagged: 0.5, edgeBounce: 1.65, seamGlow: 0.45,
      chamberLight: 1.7, lightShafts: 0.32, bloom: 0.46, ssr: 0.9, studioStrips: 0.95,
      glowColor: [168, 92, 255], lightAngle: -45, lightElevation: 28, rimPower: 1.0, perspective: 0.32, regions: [],
    },
    layout: { layout: 'voronoi', cols: 10, rows: 7, depth: 0.55, bevel: 0.055, relief: 0.1 },
  },
  {
    id: 'breathing-monolith',
    label: 'Breathing Monolith',
    accent: '#e8e0d0',
    tag: 'Alabaster · Wave',
    look: {
      behavior: 'pistons', material: 'alabaster', restMode: 'sculpted', open: 0.62,
      extrusion: 0.72, speed: 0.4, waveShape: 'radial', waveOrigin: [0.5, 0.5], perimeterLock: 0,
      edgeBounce: 0.9, seamGlow: 0.2, chamberLight: 1.0, lightShafts: 0.14, bloom: 0.26, ssr: 0.45,
      studioStrips: 0.55, lightAngle: -70, lightElevation: 20, lightPower: 1.3, rimPower: 0.85, fill: 0.16, regions: [],
    },
    layout: { layout: 'grid', cols: 16, rows: 10, depth: 0.8, bevel: 0.045, relief: 0.08 },
  },
];

/** Apply a Look: its motion, material and lighting; its layout only when
 *  `withLayout` (painted regions are kept unless the Look brings its own). */
export function applyMapBlocksLook(content: MapBlocksContent, id: string, withLayout = false): MapBlocksContent {
  const look = MAP_BLOCKS_LOOKS.find((l) => l.id === id);
  if (!look) return content;
  const next = { ...content, ...look.look, ...(withLayout ? look.layout : {}), look: id };
  return normalizeMapBlocksContent(next);
}

const MAP_BLOCK_TYPES = new Set(['map-blocks']);

/** Why `revealId` cannot feed `layerId`'s room, or null when it can:
 *  missing, itself, or a Map Blocks chain that leads back to it. */
export function mapBlocksRevealProblem(layerId: string, revealId: string | null, layers: readonly Layer[]): string | null {
  if (!revealId) return null;
  if (revealId === layerId) return 'A wall cannot show itself in its own room.';
  const byId = new Map(layers.map((l) => [l.id, l]));
  if (!byId.has(revealId)) return 'The room layer is missing. Pick another layer.';
  const visiting = new Set([layerId]);
  const complete = new Set<string>();
  const path = [layerId];
  function visit(id: string): string | null {
    if (visiting.has(id)) return 'Feedback: ' + [...path, id].map(k => byId.get(k)?.name ?? k).join(' → ');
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
  const fill = c.fill;
  const fogDensity = c.room === 'alpha' ? 0 : c.lightShafts * 0.14;
  return {
    forge: {
      ...(facadeOk ? { facadeSource: `layer-frame:${c.facadeLayerId}`, facadeMix: c.facadeMix, facadeEmission: c.facadeEmission } : {}),
      ...(revealOk ? { revealSource: `layer-frame:${c.revealLayerId}` } : {}),
      // The core solves camera and 4-light architectural rig from the wall; studio strips carve bevel rims.
      ambient: {
        sky: [0.55 * fill, 0.58 * fill, 0.65 * fill],
        ground: [0.22 * fill, 0.2 * fill, 0.19 * fill],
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
        streak: c.bloom * 0.3,
        dispersion: 0,
        vignette: c.room === 'alpha' ? 0 : 0.12,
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
          // A room with nowhere to come from stands as an atmospheric glowing vault.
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
            albedo: m.albedo,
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
