/**
 * The project as the exporter sees it: the editor stack and every preset's stack with shared
 * geometry resolved, and the surfaces they make (spec 2.1).
 *
 * - One surface per distinct `surfaceId` over the editor and every preset; a detached preset
 *   layer gets its own surface, '<presetId>/<layerId>'.
 * - Group containers are not surfaces; their children are (2.7). Mask layers are not surfaces.
 * - The surface list is bottom first: the editor order reversed (desktop index 0 is the top),
 *   with surfaces only presets use slotted in above the surface beneath them in that preset.
 * - Layers carry two private tags through every copy the scene builders make (they spread
 *   layers): `_ipadSurface`, the surface a layer draws on, and `_ipadPreset`, its preset.
 */
import type { IpadReportItem, IpadSurface } from '../ipadShowSchema';
import type { Composition, Layer, MapSurface } from '../../types';
import { createSurfaceLookup, presetLayersForEditing, surfaceIdOf, type SurfaceLookup } from '../../stores/mapSurfaces';
import { resolveGroupLayers, surfaceGeometry, type ExportScreen } from './geometryPort';
import type { PaintMaskRasterizer, SurfaceGeometry } from './geometry';
import { safeId } from './ids';
import type { ExportedProject } from './types';

export type TaggedLayer = Layer & { _ipadSurface?: string; _ipadPreset?: string | null; _ipadGroup?: string };

/** The editor's stack as a preset. */
export const CURRENT_PRESET_ID = 'current';

export interface SurfaceEntry {
  id: string;
  name: string;
  /** The layer whose geometry the surface takes (the editor's when it has one). */
  layer: Layer;
  group?: string;
  locked: boolean;
  linkedTo?: string;
  /** The stack the layer is drawn in (groups flattened) and its place there, for mask layers. */
  stack?: readonly Layer[];
  index?: number;
}

export interface ProjectModel {
  name: string;
  projectId: string;
  editor: TaggedLayer[];
  compositions: Composition[];
  mapSurfaces: MapSurface[];
  lookup: SurfaceLookup;
  /** A preset's stack (null: the editor), geometry resolved and tagged. Cached. */
  stack(presetId: string | null): TaggedLayer[] | null;
  /** The same, with groups flattened (what the core draws). */
  drawn(presetId: string | null): TaggedLayer[] | null;
  surfaces: SurfaceTable;
}

/** The surface a layer of `presetId`'s stack draws on. */
export function surfaceIdFor(layer: Layer, presetId: string | null): string {
  if (presetId && layer.surfaceDetached) return safeId(`${presetId}/${layer.id}`);
  return safeId(surfaceIdOf(layer));
}

function tagStack(layers: Layer[], presetId: string | null): TaggedLayer[] {
  return layers.map((layer) => ({ ...layer, _ipadSurface: surfaceIdFor(layer, presetId), _ipadPreset: presetId }));
}

/** The surface of a layer the scene holds (a show copy, a preset dissolve's copy, the layer). */
export function sceneLayerSurface(layer: TaggedLayer): string | null {
  const id = String(layer.id);
  if (id.startsWith('showwarm::') || id.startsWith('showwhere::')) return null;
  if (id.startsWith('showsub::')) {
    const rest = id.slice('showsub::'.length);
    const cut = rest.lastIndexOf('::');
    return cut > 0 ? subSurfaceId(rest.slice(cut + 2)) : null;
  }
  if (id.startsWith('showxf::sub:')) return subSurfaceId(id.slice('showxf::sub:'.length));
  if (layer._ipadSurface) return layer._ipadSurface;
  const stripped = id.replace(/^(showtrack::|showxf::|showfade::)/, '');
  return safeId(surfaceIdOf({ ...layer, id: stripped }));
}

/** A layer the Timeline adds on a piece (a sub-row) is a surface linked to the piece. */
export function subSurfaceId(trackId: string): string {
  return safeId(`sub:${trackId}`);
}

export class SurfaceTable {
  private readonly entries = new Map<string, SurfaceEntry>();
  /** Bottom first. */
  private order: string[] = [];
  private readonly geometries = new Map<string, SurfaceGeometry>();

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get(id: string): SurfaceEntry | undefined {
    return this.entries.get(id);
  }

  /** Merge a stack (top first, groups flattened) into the table and the order. */
  addStack(drawn: readonly TaggedLayer[], preferLayers: boolean): void {
    let below = -1;
    for (let i = drawn.length - 1; i >= 0; i--) {
      const layer = drawn[i];
      if (layer.type === 'mask' || layer.type === 'group') continue;
      const id = layer._ipadSurface ?? safeId(surfaceIdOf(layer));
      const known = this.entries.get(id);
      if (known) {
        if (preferLayers && known.layer !== layer) { known.layer = layer; known.stack = drawn; known.index = i; }
        below = this.order.indexOf(id);
        continue;
      }
      this.entries.set(id, { id, name: layer.name || 'Surface', layer, stack: drawn, index: i, locked: layer.locked === true, ...(layer._ipadGroup ? { group: safeId(layer._ipadGroup) } : {}) });
      this.order.splice(below + 1, 0, id);
      below += 1;
    }
  }

  /** A sub-row's surface: the piece's geometry, directly over the piece. */
  ensureLinked(id: string, pieceId: string, name: string, fallbackLayer: Layer | null): boolean {
    if (this.entries.has(id)) return true;
    const piece = this.entries.get(pieceId);
    const layer = piece?.layer ?? fallbackLayer;
    if (!layer) return false;
    this.entries.set(id, { id, name, layer, ...(piece?.stack ? { stack: piece.stack, index: piece.index } : {}), locked: false, linkedTo: piece ? pieceId : undefined, ...(piece?.group ? { group: piece.group } : {}) });
    const at = this.order.indexOf(pieceId);
    // Over the piece and over sub-rows already added on it.
    let insert = at < 0 ? this.order.length : at + 1;
    while (insert < this.order.length && this.entries.get(this.order[insert])?.linkedTo === pieceId) insert++;
    this.order.splice(insert, 0, id);
    return true;
  }

  /** A surface only a show row brings (a piece in no preset). */
  ensure(id: string, layer: Layer): void {
    if (this.entries.has(id)) return;
    this.entries.set(id, { id, name: layer.name || 'Surface', layer, locked: layer.locked === true });
    this.order.push(id);
  }

  ids(): string[] {
    return [...this.order];
  }

  /** A surface's geometry on the Screen (geometry.ts), worked out once. */
  geometry(id: string, screen: ExportScreen, rasterizePaintMask?: PaintMaskRasterizer): SurfaceGeometry | null {
    const hit = this.geometries.get(id);
    if (hit) return hit;
    const e = this.entries.get(id);
    if (!e) return null;
    const g = surfaceGeometry(e.layer, screen, { surfaceId: id, ...(e.stack && e.index !== undefined ? { stack: e.stack, index: e.index } : {}), ...(rasterizePaintMask ? { rasterizePaintMask } : {}) });
    this.geometries.set(id, g);
    return g;
  }

  /** The package surfaces, bottom first, with their geometry on the Screen. Surfaces with
   *  nothing on this Screen are left out (`outside`). */
  build(screen: ExportScreen, report: (item: IpadReportItem) => void, rasterizePaintMask?: PaintMaskRasterizer): { surfaces: IpadSurface[]; outside: Set<string> } {
    const outside = new Set<string>();
    const surfaces: IpadSurface[] = [];
    for (const id of this.order) {
      const e = this.entries.get(id)!;
      const g = this.geometry(id, screen, rasterizePaintMask)!;
      for (const item of g.reportItems) report({ ...item, subject: item.subject || e.name });
      if (g.outside) { outside.add(id); continue; }
      const s: IpadSurface = { ...g.surface, id, name: e.name };
      delete s.linkedTo; delete s.locked; delete s.group;
      if (e.linkedTo) s.linkedTo = e.linkedTo;
      if (e.locked) s.locked = true;
      if (e.group) s.group = e.group;
      surfaces.push(s);
    }
    return { surfaces, outside };
  }

  /** Groups for the package: each top-level group with its surfaces. */
  groups(names: ReadonlyMap<string, string>): { id: string; name: string; surfaces: string[] }[] {
    const byGroup = new Map<string, string[]>();
    for (const id of this.order) {
      const g = this.entries.get(id)!.group;
      if (!g) continue;
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g)!.push(id);
    }
    return [...byGroup.entries()].map(([id, surfaces]) => ({ id, name: names.get(id) ?? 'Group', surfaces })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
}

/** Build the model from the project export. */
export function buildProjectModel(exported: ExportedProject): ProjectModel {
  const project = exported.project ?? {};
  const editorRaw = (Array.isArray(project.layers) ? project.layers : []) as Layer[];
  const compositions = ((project.vjMode?.compositions ?? []) as Composition[]).filter((c) => c && typeof c.id === 'string' && Array.isArray(c.layers));
  const mapSurfaces = (Array.isArray(project.mapSurfaces) ? project.mapSurfaces : []) as MapSurface[];
  const editor = tagStack(editorRaw, null);
  const lookup = createSurfaceLookup(editorRaw, mapSurfaces);
  const stacks = new Map<string | null, TaggedLayer[] | null>([[null, editor]]);
  const drawnStacks = new Map<string | null, TaggedLayer[] | null>();
  const stack = (presetId: string | null): TaggedLayer[] | null => {
    if (stacks.has(presetId)) return stacks.get(presetId)!;
    const c = compositions.find((x) => x.id === presetId);
    // As loadComposition loads it: shared surfaces take the shared geometry.
    const layers = c ? tagStack(presetLayersForEditing(JSON.parse(JSON.stringify(c.layers)) as Layer[], mapSurfaces), presetId) : null;
    stacks.set(presetId, layers);
    return layers;
  };
  const drawn = (presetId: string | null): TaggedLayer[] | null => {
    if (drawnStacks.has(presetId)) return drawnStacks.get(presetId)!;
    const s = stack(presetId);
    const out = s ? (resolveGroupLayers(s) as TaggedLayer[]) : null;
    drawnStacks.set(presetId, out);
    return out;
  };
  const surfaces = new SurfaceTable();
  surfaces.addStack(drawn(null)!, true);
  for (const c of compositions) surfaces.addStack(drawn(c.id) ?? [], false);
  return {
    name: typeof project.name === 'string' && project.name ? project.name : 'Show',
    projectId: safeId(typeof project.id === 'string' && project.id ? project.id : 'project'),
    editor, compositions, mapSurfaces, lookup, stack, drawn, surfaces,
  };
}

/** Group names by id, from every stack. */
export function groupNames(model: ProjectModel): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (layers: readonly Layer[] | null) => { for (const l of layers ?? []) if (l.type === 'group' && !out.has(safeId(l.id))) out.set(safeId(l.id), l.name || 'Group'); };
  visit(model.stack(null));
  for (const c of model.compositions) visit(model.stack(c.id));
  return out;
}
