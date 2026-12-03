/**
 * Shared map surfaces.
 *
 * A mapping preset used to carry a full copy of every layer's geometry, so a
 * projector that moved meant re-warping and re-saving every preset. Geometry
 * now lives once per project in `project.mapSurfaces`, keyed by surface id
 * (the id of the editor layer the surface was made from). Preset layers point
 * at it with `surfaceId`; only a layer the user explicitly detached (or one an
 * older project disagreed on, see migrateMapSurfaces) keeps its own copy.
 *
 * Layer identity and surface identity are separate: a layer is its own
 * surface unless it was linked to another one (see surfaceIdOf and
 * mapSurfaceLinks.ts), and then it keeps its own id.
 *
 * Resolution order for a shared surface, used by the MAP output and by
 * loadComposition:
 *   1. the editor layer on that surface, when it is present and not
 *      detached, so a warp being dragged moves every preset on the same frame;
 *   2. the stored `project.mapSurfaces` entry;
 *   3. the preset's own copy.
 *
 * Everything here is pure: no stores, no side effects.
 */
import type { Composition, EdgeEffectsConfig, Layer, MapSurface, MapSurfaceGeometry, Project } from '../types';
import { isLookTarget } from '../looks/edgeLooks';

export const MAP_SURFACE_GEOMETRY_KEYS = [
  'position',
  'scale',
  'rotation',
  'flipH',
  'flipV',
  'warpMode',
  'corners',
  'cornerPerspective',
  'meshGrid',
  'mask',
  'paintMask',
  'cropRegion',
  'layerShape',
] as const satisfies ReadonlyArray<keyof MapSurfaceGeometry>;

function deepCopy<T>(value: T): T {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/** The layer's geometry by reference. Callers that store it must copy. */
export function layerGeometryView(layer: Layer): MapSurfaceGeometry {
  return {
    position: layer.position,
    scale: layer.scale,
    rotation: layer.rotation,
    flipH: layer.flipH,
    flipV: layer.flipV,
    warpMode: layer.warpMode,
    corners: layer.corners,
    meshGrid: layer.meshGrid ?? null,
    mask: layer.mask ?? null,
    // Left out (not null) when there is none, so surfaces saved before
    // painted masks still compare equal to their layers.
    ...(layer.paintMask ? { paintMask: layer.paintMask } : {}),
    cropRegion: layer.cropRegion ?? null,
    layerShape: layer.layerShape ?? null,
  };
}

/** A detached, JSON-clean copy of the layer's geometry. */
export function layerSurfaceGeometry(layer: Layer): MapSurfaceGeometry {
  return deepCopy(layerGeometryView(layer));
}

/** Key-order independent JSON, so two geometries that went through different
 *  clone paths still compare equal. */
function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(',')}}`;
}

export function surfaceGeometryKey(geometry: MapSurfaceGeometry): string {
  return canonicalJson(geometry);
}

export function sameSurfaceGeometry(a: MapSurfaceGeometry, b: MapSurfaceGeometry): boolean {
  return surfaceGeometryKey(a) === surfaceGeometryKey(b);
}

/** Replace the layer's geometry with `geometry` (by reference). */
export function withSurfaceGeometry<T extends Layer>(layer: T, geometry: MapSurfaceGeometry): T {
  return {
    ...layer,
    position: geometry.position,
    scale: geometry.scale,
    rotation: geometry.rotation,
    flipH: geometry.flipH,
    flipV: geometry.flipV,
    warpMode: geometry.warpMode,
    corners: geometry.corners,
    meshGrid: geometry.meshGrid,
    mask: geometry.mask,
    paintMask: geometry.paintMask ?? null,
    cropRegion: geometry.cropRegion,
    layerShape: geometry.layerShape,
  };
}

/**
 * The shared surface a layer belongs to: its own id, unless it was linked to
 * another surface. A link holds only for the layer it was made for
 * (`surfaceLinkFor` equals the layer's id), so a pasted or duplicated copy,
 * or a `surfaceId` an older build carried along on one, never shares by
 * accident.
 */
export function surfaceIdOf(layer: Pick<Layer, 'id' | 'surfaceId' | 'surfaceLinkFor'>): string {
  const surfaceId = layer.surfaceId;
  if (!surfaceId || surfaceId === layer.id) return layer.id;
  return layer.surfaceLinkFor === layer.id ? surfaceId : layer.id;
}

/** True when the layer draws with another layer's surface. */
export function isLinkedToSurface(layer: Pick<Layer, 'id' | 'surfaceId' | 'surfaceLinkFor'>): boolean {
  return surfaceIdOf(layer) !== layer.id;
}

/** The layer pointing at `surfaceId`: a link when that is another
 *  layer's surface, its own surface otherwise. */
export function withSurfaceRef<T extends Layer>(layer: T, surfaceId: string): T {
  const next = { ...layer, surfaceId };
  if (surfaceId === layer.id) delete next.surfaceLinkFor;
  else next.surfaceLinkFor = layer.id;
  return next;
}

export interface SurfaceLookup {
  /** Editor layers by the surface they are on (the first one not detached,
   *  else the first one). */
  live: ReadonlyMap<string, Layer>;
  /** Stored surfaces by id. */
  stored: ReadonlyMap<string, MapSurface>;
}

export function createSurfaceLookup(liveLayers: readonly Layer[], surfaces: readonly MapSurface[] | undefined): SurfaceLookup {
  return {
    live: editorLayersBySurface(liveLayers),
    stored: new Map((surfaces ?? []).map((surface) => [surface.id, surface])),
  };
}

/** Editor layers keyed by surface. Linking never puts two layers of one
 *  stack on a surface; should a file still have that, the first layer not
 *  detached defines it. */
function editorLayersBySurface(layers: readonly Layer[]): Map<string, Layer> {
  const bySurface = new Map<string, Layer>();
  for (const layer of layers) {
    const id = surfaceIdOf(layer);
    const held = bySurface.get(id);
    if (!held || (held.surfaceDetached && !layer.surfaceDetached)) bySurface.set(id, layer);
  }
  return bySurface;
}

/** Current shared geometry for a surface, or null when nothing defines it. */
export function resolveSharedGeometry(surfaceId: string, lookup: SurfaceLookup): MapSurfaceGeometry | null {
  const live = lookup.live.get(surfaceId);
  if (live && !live.surfaceDetached) return layerGeometryView(live);
  return lookup.stored.get(surfaceId)?.geometry ?? null;
}

/**
 * A preset layer with the shared geometry applied. Layers without an explicit
 * `surfaceId` (never migrated) and detached layers keep their own copy, so
 * nothing moves unless it opted into the shared map. `surfaceId` is taken as
 * given: render copies carry ids of their own, so whoever makes one sets it
 * to the source layer's surfaceIdOf (see mapPresetLayers.buildEntry).
 */
export function resolvePresetLayer<T extends Layer>(layer: T, lookup: SurfaceLookup): T {
  if (!layer.surfaceId || layer.surfaceDetached) return layer;
  const geometry = resolveSharedGeometry(layer.surfaceId, lookup);
  return geometry ? withSurfaceGeometry(layer, geometry) : layer;
}

/**
 * VJ MAP Looks live on surfaces, not on preset layers: a surface wearing a
 * Look (`lookEffects`) gives its Edge Effects to every layer drawn on it, so
 * the Look stays put while different presets fire. Detached layers still
 * share the surface id and take it too. Groups, masks and the VJ feed never
 * wear a Look (see isLookTarget). Returns the layer itself when nothing
 * applies.
 */
export function withSurfaceLook<T extends Layer>(layer: T, surfaceId: string, stored: ReadonlyMap<string, MapSurface>): T {
  const look = stored.get(surfaceId)?.lookEffects;
  if (!look || !isLookTarget(layer)) return layer;
  return { ...layer, edgeEffects: look };
}

/** Stored surfaces a VJ MAP Look can dress, in map order: those some preset
 *  (or the editor) draws with an outline. */
export function mapLookSurfaceIds(project: Pick<Project, 'layers' | 'mapSurfaces' | 'vjMode'>): string[] {
  const outlined = new Set<string>();
  const visit = (layer: Layer) => { if (isLookTarget(layer)) outlined.add(surfaceIdOf(layer)); };
  project.layers.forEach(visit);
  for (const composition of project.vjMode?.compositions ?? []) (composition.layers ?? []).forEach(visit);
  return (project.mapSurfaces ?? []).filter((surface) => outlined.has(surface.id)).map((surface) => surface.id);
}

/** Set (or with `build` returning null, clear) the Look on the surfaces in
 *  `ids`. Returns the same array when nothing changed. */
export function setSurfaceLooks(
  surfaces: MapSurface[] | undefined,
  ids: readonly string[],
  build: (surface: MapSurface) => EdgeEffectsConfig | null,
): MapSurface[] | undefined {
  if (!surfaces?.length) return surfaces;
  const targets = new Set(ids);
  let changed = false;
  const next = surfaces.map((surface) => {
    if (!targets.has(surface.id)) return surface;
    const lookEffects = build(surface);
    if (!lookEffects && !surface.lookEffects) return surface;
    changed = true;
    const { lookEffects: _old, ...rest } = surface;
    return lookEffects ? { ...rest, lookEffects } : rest;
  });
  return changed ? next : surfaces;
}

/**
 * Write the editor's geometry into the stored surfaces it defines. Only
 * surfaces that already exist are updated; detached editor layers are left
 * out. Returns the same array when nothing changed.
 */
export function captureMapSurfaces(
  surfaces: MapSurface[] | undefined,
  layers: readonly Layer[],
): MapSurface[] | undefined {
  if (!surfaces?.length) return surfaces;
  const byId = editorLayersBySurface(layers);
  let changed = false;
  const next = surfaces.map((surface) => {
    const layer = byId.get(surface.id);
    if (!layer || layer.surfaceDetached) return surface;
    const geometry = layerSurfaceGeometry(layer);
    if (surface.name === layer.name && sameSurfaceGeometry(geometry, surface.geometry)) return surface;
    changed = true;
    return { ...surface, name: layer.name, geometry };
  });
  return changed ? next : surfaces;
}

/**
 * Make sure every layer of a preset being saved has a shared surface. New
 * surfaces take the layer's geometry; existing ones take it only from a
 * layer that is not detached.
 */
export function registerMapSurfaces(
  surfaces: MapSurface[] | undefined,
  layers: readonly Layer[],
): MapSurface[] {
  const next = [...(surfaces ?? [])];
  const index = new Map(next.map((surface, i) => [surface.id, i]));
  for (const layer of layers) {
    const id = surfaceIdOf(layer);
    const at = index.get(id);
    if (at === undefined) {
      index.set(id, next.length);
      next.push({ id, name: layer.name, geometry: layerSurfaceGeometry(layer) });
      continue;
    }
    if (layer.surfaceDetached) continue;
    const geometry = layerSurfaceGeometry(layer);
    if (next[at].name !== layer.name || !sameSurfaceGeometry(geometry, next[at].geometry)) {
      next[at] = { ...next[at], name: layer.name, geometry };
    }
  }
  return next;
}

/** Tag a preset snapshot's layers with the surface they are on. An editor
 *  layer is its own surface unless it was linked to another one; a stale
 *  `surfaceId` copied along by a duplicate must not make two layers share
 *  one (surfaceIdOf). */
export function tagPresetSurfaces(layers: Layer[]): Layer[] {
  return layers.map((layer) => withSurfaceRef(layer, surfaceIdOf(layer)));
}

/**
 * Load a preset's layers for editing: shared surfaces get the current shared
 * geometry (deep-copied, the editor mutates through the store), detached ones
 * keep their own.
 */
export function presetLayersForEditing(layers: Layer[], surfaces: readonly MapSurface[] | undefined): Layer[] {
  const stored = new Map((surfaces ?? []).map((surface) => [surface.id, surface]));
  return layers.map((layer) => {
    if (!layer.surfaceId || layer.surfaceDetached) return layer;
    const surface = stored.get(surfaceIdOf(layer));
    return surface ? withSurfaceGeometry(layer, deepCopy(surface.geometry)) : layer;
  });
}

/**
 * One-time upgrade of a project saved before shared surfaces.
 *
 * Every layer id used by a preset becomes a shared surface. Its geometry is
 * the one most presets agree on (a tie goes to the editor's own copy, then to
 * the earliest preset). A preset whose copy differs keeps it as a detached
 * override, and so does an editor layer that differs, so no preset and no
 * editor layer moves. Runs once: a project that has `mapSurfaces` (even
 * empty) is returned untouched.
 */
export function migrateMapSurfaces(project: Project): Project {
  if (Array.isArray(project.mapSurfaces)) return project;
  const compositions = project.vjMode?.compositions ?? [];
  if (!compositions.some((composition) => composition.layers?.length)) {
    return { ...project, mapSurfaces: [] };
  }

  type Variant = { key: string; geometry: MapSurfaceGeometry; count: number; first: number };
  const variants = new Map<string, Map<string, Variant>>();
  const names = new Map<string, string>();
  const order: string[] = [];
  let seen = 0;
  for (const composition of compositions) {
    for (const layer of composition.layers ?? []) {
      const id = surfaceIdOf(layer);
      const geometry = layerSurfaceGeometry(layer);
      const key = surfaceGeometryKey(geometry);
      let byKey = variants.get(id);
      if (!byKey) {
        byKey = new Map();
        variants.set(id, byKey);
        order.push(id);
      }
      const variant = byKey.get(key);
      if (variant) variant.count += 1;
      else byKey.set(key, { key, geometry, count: 1, first: seen++ });
      if (!names.has(id)) names.set(id, layer.name);
    }
  }

  const liveById = new Map(project.layers.map((layer) => [layer.id, layer]));
  const canonicalKey = new Map<string, string>();
  const surfaces: MapSurface[] = [];
  for (const id of order) {
    const live = liveById.get(id);
    const liveKey = live ? surfaceGeometryKey(layerSurfaceGeometry(live)) : null;
    const best = [...variants.get(id)!.values()].sort((a, b) =>
      b.count - a.count
      || Number(b.key === liveKey) - Number(a.key === liveKey)
      || a.first - b.first)[0];
    canonicalKey.set(id, best.key);
    surfaces.push({ id, name: live?.name ?? names.get(id) ?? 'Surface', geometry: best.geometry });
  }

  const tag = (layer: Layer): Layer => {
    const id = surfaceIdOf(layer);
    const key = canonicalKey.get(id);
    if (key === undefined) return layer;
    const differs = surfaceGeometryKey(layerSurfaceGeometry(layer)) !== key;
    const tagged: Layer = { ...layer, surfaceId: id };
    if (differs) tagged.surfaceDetached = true;
    else delete tagged.surfaceDetached;
    return tagged;
  };

  const migratedCompositions: Composition[] = compositions.map((composition) => ({
    ...composition,
    layers: (composition.layers ?? []).map(tag),
  }));
  const layers = project.layers.map((layer) => {
    const key = canonicalKey.get(layer.id);
    if (key === undefined) return layer;
    return surfaceGeometryKey(layerSurfaceGeometry(layer)) === key ? layer : { ...layer, surfaceDetached: true };
  });

  return {
    ...project,
    layers,
    mapSurfaces: surfaces,
    vjMode: project.vjMode ? { ...project.vjMode, compositions: migratedCompositions } : project.vjMode,
  };
}
