/**
 * Map Blocks: a Mapping layer of 3D facade stones that hinge, crumble,
 * blast or turn to reveal a live layer in a recessed room behind them.
 *
 * The content here is what the project saves; `mapBlocksForgeParams` turns
 * it into the Apparition scene the native core draws (`ghost_forge/blocks.rs`):
 * the core solves the camera and key light from the wall itself, so the
 * rest wall fills the layer's frame exactly before the layer's own
 * placement and warp.
 *
 * Elevation coordinates are 0..1 from the frame's top left, like the
 * painted regions and the wave origin.
 */
import type { Layer } from '$lib/types';

export type MapBlocksLayout = 'grid' | 'brick' | 'louvers' | 'hex';
export type MapBlocksBehavior = 'tiles' | 'crumble' | 'explode' | 'louvers' | 'pistons';
export type MapBlocksRoom = 'layer' | 'alpha' | 'glow';
export type MapBlocksRole = 'structure' | 'mover' | 'opening';
export type MapBlocksMaterial =
  | 'plaster'
  | 'limestone'
  | 'concrete'
  | 'obsidian'
  | 'chrome'
  | 'brass'
  | 'brick'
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
  revealLayerId: string | null;
  cavityDepth: number;
  roomGain: number;
  roomShadow: number;
  edgeBounce: number;
  seamGlow: number;
  recessAO: number;
  glowColor: Rgb;
  material: MapBlocksMaterial;
  perspective: number;
  lightAngle: number;
  lightElevation: number;
  lightColor: Rgb;
  lightPower: number;
  shadowSoftness: number;
  fill: number;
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
  { key: 'open', label: 'Open', min: 0, max: 1, step: 0.001 },
  { key: 'cols', label: 'Columns', min: 1, max: 64, step: 1, integer: true },
  { key: 'rows', label: 'Rows', min: 1, max: 64, step: 1, integer: true },
  { key: 'depth', label: 'Thickness', min: 0.05, max: 3, step: 0.01 },
  { key: 'bevel', label: 'Bevel', min: 0, max: 0.3, step: 0.005 },
  { key: 'grout', label: 'Groove shade', min: 0, max: 1, step: 0.01 },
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
  { key: 'perspective', label: 'Perspective', min: 0, max: 1, step: 0.01 },
  { key: 'lightAngle', label: 'Key angle (°)', min: -89, max: 89, step: 1 },
  { key: 'lightElevation', label: 'Key height (°)', min: -60, max: 89, step: 1 },
  { key: 'lightPower', label: 'Key power', min: 0, max: 8, step: 0.01 },
  { key: 'shadowSoftness', label: 'Shadow softness', min: 0, max: 4, step: 0.01 },
  { key: 'fill', label: 'Fill light', min: 0, max: 1, step: 0.01 },
  { key: 'exposure', label: 'Exposure', min: 0.05, max: 4, step: 0.01 },
];

const PARAM_BY_KEY = new Map(MAP_BLOCKS_PARAMS.map((p) => [p.key, p]));

export const MAP_BLOCKS_LAYOUTS: readonly { value: MapBlocksLayout; label: string }[] = [
  { value: 'grid', label: 'Ashlar grid' },
  { value: 'brick', label: 'Running bond' },
  { value: 'louvers', label: 'Louvers' },
  { value: 'hex', label: 'Basalt hex' },
];

export const MAP_BLOCKS_BEHAVIORS: readonly { value: MapBlocksBehavior; label: string; description: string }[] = [
  { value: 'tiles', label: 'Hinge', description: 'Stones swing out on one edge to open the room.' },
  { value: 'crumble', label: 'Crumble', description: 'Stones tip forward and fall away under gravity.' },
  { value: 'explode', label: 'Breach', description: 'The middle blasts outward while a locked frame holds.' },
  { value: 'louvers', label: 'Louvers', description: 'Blades turn on their axes; widest open at 90°.' },
  { value: 'pistons', label: 'Pistons', description: 'Stones push out and sink back in a traveling wave.' },
];

export const MAP_BLOCKS_ROLES: readonly { value: MapBlocksRole; label: string; description: string }[] = [
  { value: 'structure', label: 'Structure', description: 'Never moves and keeps casting shadows.' },
  { value: 'mover', label: 'Mover', description: 'Always moves, even inside a locked perimeter.' },
  { value: 'opening', label: 'Opening', description: 'No masonry: the room shows through.' },
];

interface MaterialPreset {
  label: string;
  /** Linear albedo. */
  albedo: Rgb;
  roughness: number;
  metallic: number;
  clearcoat: number;
}

/** Projection-tuned fronts: clean darks, readable shadows, no muddy greys. */
export const MAP_BLOCKS_MATERIALS: Readonly<Record<MapBlocksMaterial, MaterialPreset>> = {
  plaster: { label: 'Chalk plaster', albedo: [0.8, 0.77, 0.7], roughness: 0.95, metallic: 0, clearcoat: 0 },
  limestone: { label: 'Limestone', albedo: [0.72, 0.62, 0.47], roughness: 0.78, metallic: 0, clearcoat: 0 },
  concrete: { label: 'Brutalist concrete', albedo: [0.38, 0.38, 0.37], roughness: 0.92, metallic: 0, clearcoat: 0 },
  obsidian: { label: 'Obsidian', albedo: [0.025, 0.026, 0.03], roughness: 0.16, metallic: 0, clearcoat: 0.8 },
  chrome: { label: 'Mirror steel', albedo: [0.9, 0.9, 0.92], roughness: 0.09, metallic: 1, clearcoat: 0 },
  brass: { label: 'Burnished brass', albedo: [0.94, 0.56, 0.22], roughness: 0.28, metallic: 1, clearcoat: 0.1 },
  brick: { label: 'Fired brick', albedo: [0.42, 0.12, 0.07], roughness: 0.86, metallic: 0, clearcoat: 0 },
  'frosted-glass': { label: 'Smoked glass', albedo: [0.12, 0.14, 0.16], roughness: 0.32, metallic: 0, clearcoat: 1 },
};

export function createDefaultMapBlocksContent(): MapBlocksContent {
  return {
    version: 1,
    look: null,
    layout: 'grid',
    cols: 6,
    rows: 4,
    louverAxis: 'vertical',
    depth: 0.5,
    bevel: 0.06,
    grout: 0.3,
    behavior: 'tiles',
    open: 0,
    hinge: 'top',
    turn: 90,
    extrusion: 0.6,
    speed: 0.5,
    waveShape: 'linear',
    waveAngle: 90,
    waveOrigin: [0.5, 0.5],
    waveSpread: 0.5,
    perimeterLock: 0,
    perimeterWidth: 1,
    perimeterJagged: 0,
    regions: [],
    gravity: 1,
    tumble: 1,
    audio: 0,
    memory: 0.4,
    seed: 7,
    restMode: 'exact',
    room: 'layer',
    revealLayerId: null,
    cavityDepth: 1.5,
    roomGain: 1,
    roomShadow: 0.7,
    edgeBounce: 0.6,
    seamGlow: 0,
    recessAO: 0.4,
    glowColor: [70, 120, 255],
    material: 'plaster',
    perspective: 0.15,
    lightAngle: -55,
    lightElevation: 35,
    lightColor: [255, 244, 228],
    lightPower: 1,
    shadowSoftness: 0.8,
    fill: 0.25,
    exposure: 1,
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
    layout: oneOf(v.layout, ['grid', 'brick', 'louvers', 'hex'], d.layout),
    louverAxis: oneOf(v.louverAxis, ['vertical', 'horizontal'], d.louverAxis),
    behavior: oneOf(v.behavior, ['tiles', 'crumble', 'explode', 'louvers', 'pistons'], d.behavior),
    hinge: oneOf(v.hinge, ['top', 'bottom', 'left', 'right'], d.hinge),
    waveShape: oneOf(v.waveShape, ['linear', 'radial'], d.waveShape),
    waveOrigin: [unit(origin[0], 0.5), unit(origin[1], 0.5)],
    regions: regions
      .filter((r): r is MapBlocksRegion => !!r && typeof r === 'object' && ['structure', 'mover', 'opening'].includes((r as any).role) && Array.isArray((r as any).rect))
      .slice(0, 4096)
      .map((r) => ({ role: r.role, rect: [0, 1, 2, 3].map((i) => unit(r.rect[i], 0)) as MapBlocksRegion['rect'] })),
    restMode: oneOf(v.restMode, ['exact', 'sculpted'], d.restMode),
    room: oneOf(v.room, ['layer', 'alpha', 'glow'], d.room),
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
  /** Motion, material and lighting: what applying the Look changes. */
  look: Partial<MapBlocksContent>;
  /** The layout it was made for: applied only when asked. */
  layout: Partial<Pick<MapBlocksContent, 'layout' | 'cols' | 'rows' | 'louverAxis' | 'depth' | 'bevel'>>;
}

export const MAP_BLOCKS_LOOKS: readonly MapBlocksLook[] = [
  {
    id: 'hinged-stone',
    label: 'Hinged Stone',
    look: {
      behavior: 'tiles', hinge: 'right', material: 'plaster', perimeterLock: 0, waveSpread: 0, room: 'layer',
      cavityDepth: 1, roomShadow: 0.75, edgeBounce: 0.7, grout: 0.3, lightAngle: -40, lightElevation: 25, perspective: 0.15,
      regions: [
        { role: 'structure', rect: [0, 0, 1, 1] },
        { role: 'mover', rect: [2 / 6, 1 / 4, 3 / 6, 2 / 4] },
      ],
    },
    layout: { layout: 'grid', cols: 6, rows: 4, depth: 0.5, bevel: 0.06 },
  },
  {
    id: 'vault-breach',
    label: 'Vault Breach',
    look: {
      behavior: 'explode', material: 'concrete', perimeterLock: 1, perimeterWidth: 2, perimeterJagged: 0.6,
      waveShape: 'radial', waveOrigin: [0.5, 0.5], waveSpread: 0.6, tumble: 1.2, edgeBounce: 1.1, roomShadow: 0.8,
      lightAngle: -40, lightElevation: 30, regions: [],
    },
    layout: { layout: 'brick', cols: 18, rows: 12, depth: 0.6, bevel: 0.05 },
  },
  {
    id: 'falling-masonry',
    label: 'Falling Masonry',
    look: {
      behavior: 'crumble', material: 'limestone', perimeterLock: 0, waveShape: 'linear', waveAngle: 90,
      waveSpread: 0.7, gravity: 1, tumble: 1, grout: 0.8, roomShadow: 0.85, edgeBounce: 0.6,
      lightAngle: -60, lightElevation: 40, regions: [],
    },
    layout: { layout: 'brick', cols: 20, rows: 14, depth: 0.55, bevel: 0.06 },
  },
  {
    id: 'chrome-louvers',
    label: 'Chrome Louvers',
    look: {
      behavior: 'louvers', material: 'chrome', turn: 180, waveShape: 'linear', waveAngle: 0, waveSpread: 0.6,
      perimeterLock: 0, edgeBounce: 0.4, lightAngle: 50, lightElevation: 25, lightColor: [200, 235, 255], regions: [],
    },
    layout: { layout: 'louvers', cols: 24, louverAxis: 'vertical', depth: 0.25, bevel: 0.04 },
  },
  {
    id: 'breathing-monolith',
    label: 'Breathing Monolith',
    look: {
      behavior: 'pistons', material: 'plaster', extrusion: 0.6, speed: 0.4, waveShape: 'radial', waveOrigin: [0.5, 0.5],
      perimeterLock: 0, lightAngle: -70, lightElevation: 20, lightPower: 1.3, fill: 0.15, regions: [],
    },
    layout: { layout: 'grid', cols: 16, rows: 10, depth: 0.8, bevel: 0.04 },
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
  const path = [layerId];
  let at: string | null = revealId;
  while (at) {
    if (path.includes(at)) {
      const names = [...path, at].map((id) => byId.get(id)?.name ?? id);
      return `Feedback: ${names.join(' → ')}`;
    }
    path.push(at);
    const l = byId.get(at);
    at = l && MAP_BLOCK_TYPES.has(l.type) ? (l.mapBlocksContent?.revealLayerId ?? null) : null;
  }
  return null;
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
  const revealOk = c.room === 'layer' && c.revealLayerId && !mapBlocksRevealProblem(layer.id, c.revealLayerId, layers);
  const m = MAP_BLOCKS_MATERIALS[c.material];
  const fill = c.fill;
  return {
    forge: {
      ...(revealOk ? { revealSource: `layer-frame:${c.revealLayerId}` } : {}),
      // The core solves camera and key from the wall; no stage floor.
      ambient: { sky: [0.6 * fill, 0.62 * fill, 0.66 * fill], ground: [0.24 * fill, 0.22 * fill, 0.2 * fill], strips: 0 },
      fog: { density: 0 },
      smoke: { density: 0 },
      optics: { bloom: 0, streak: 0, dispersion: 0, vignette: 0, maxCoc: 0, shutter: 0, exposure: c.exposure },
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
          // A room with nowhere to come from stands as a dim glowing room.
          room: c.room === 'layer' && !revealOk ? 'glow' : c.room,
          cavityDepth: c.cavityDepth,
          roomGain: c.room === 'layer' && !revealOk ? 0.25 * c.roomGain : c.roomGain,
          roomShadow: c.roomShadow,
          edgeBounce: c.edgeBounce,
          seamGlow: c.seamGlow,
          recessAO: c.recessAO,
          glowColor: linear(c.glowColor),
          material: { albedo: m.albedo, roughness: m.roughness, metallic: m.metallic, clearcoat: m.clearcoat },
          perspective: c.perspective,
          lightAngle: c.lightAngle,
          lightElevation: c.lightElevation,
          lightColor: linear(c.lightColor),
          lightPower: c.lightPower,
          shadowSoftness: c.shadowSoftness,
        },
      ],
    },
  };
}
