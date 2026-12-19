import { get } from 'svelte/store';
import { project } from '../../stores/layers';
import { mediaLibrary } from '../../stores/media';
import { shaderLibrary } from '../../stores/shaderLibrary';
import { mapBlocksPresets } from '../../stores/mapBlocksPresets';
import { parseISF } from '../../isf/parser';
import type {
  BlendMode, ContentFitMode, CropRegion, Effect, EffectType, ISFInputDef, Layer, MaskConfig, MediaSource,
  MeshWarpGrid, Point2D, WarpCorners,
} from '../../types';
import { BLEND_MODE_ORDER, DEFAULT_AUTO, createMeshGrid } from '../../types';
import { EFFECT_CATALOG } from '../../effects/effectCatalog';
import { EFFECT_PARAM_DEFS } from '../../effects/effectParamDefs';
import { getDefaultEffectParams } from '../../renderer/effects';
import { isNativeSelectableEffect } from '../../renderer/nativeEffectCoverage';
import { getShaderDef, isArchivedGpuShaderId, isApparition3DShaderId } from '../../renderer/gpuShaderCatalog';
import type { ParamControl } from '../../renderer/gpuShaderTypes';
import { getApparitionDef, apparitionShaderId, apparitionSystems } from '../../apparition/registry';
import { MAP_BLOCKS_LOOKS, MAP_BLOCKS_PARAMS, applyMapBlocksLook, normalizeMapBlocksContent, type MapBlocksContent } from '../../forge/mapBlocks';
import { jsAnimationFromHtml } from '../../renderer/jsAnimationPage';
import { mcpSketchOrigin } from '../../renderer/js-animation';
import {
  SIGNAL_CURVES, SIGNAL_ROUTE_MODES, makeSignalRoute, splitSourceId, type SignalRoute,
} from '../../control/signalBus';
import { projectTargetResolver } from '../../control/signalBusRuntime';
import { targetScopeOf } from '../../control/signalBus';
import { agentMayCast, checkShaderValues, describeShaderInputs, safeIsfRef, type ShaderValue } from '../agentSurface';
import type { McpToolResult } from '../mcpTools';
import {
  UNKNOWN_LAYER, fail, finite, inRange, isObj, layerById, layerIds, newLayerIdSince, ok, oneStep,
} from './common';

/**
 * Layers, mapping, FX and signal bindings for AI clients.
 *
 * Every call goes through the project store's own actions (the ones the
 * panels use), checks everything before changing anything, and lands as one
 * undo step (runAsOneStep), so undo takes back exactly one call.
 */

export const LAYERS_TOOL_NAMES = [
  'create_layer', 'delete_layer', 'reorder_layers', 'update_layer', 'set_layer_source',
  'manage_layer_effects', 'bind_signal',
] as const;

/** Layer types an agent can create, and the store action that makes each with its defaults. */
const CREATORS: Record<string, (name?: string) => unknown> = {
  media: (name) => project.addLayer(name, 'media'),
  // An Interactive Studio scene, opening on the Painting on fire preset.
  interactive: (name) => project.addLayer(name, 'interactive'),
  gpu: (name) => project.addGPULayer(name),
  apparition: (name) => project.addApparitionLayer(name),
  'map-blocks': (name) => project.addMapBlocksLayer(name),
  text: (name) => project.addTextLayer(name),
  lines: (name) => project.addLinesLayer(name),
  svg: (name) => project.addSVGLayer(name),
  lightpainting: (name) => project.addLightPaintingLayer(name),
  model3d: (name) => project.addModel3DLayer(name),
  splat: (name) => project.addSplatLayer(name),
  color: (name) => project.addColorLayer(name),
  screen: (name) => project.addScreenLayer(name),
  group: (name) => project.addGroupLayer(name),
};
export const CREATABLE_LAYER_TYPES = Object.keys(CREATORS);

// ── Checks ──────────────────────────────────────────────────────────────

const CORNER_KEYS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;
const COORD_MIN = -2;
const COORD_MAX = 3;

function point(name: string, raw: unknown, errors: string[]): Point2D | null {
  if (!isObj(raw)) { errors.push(`${name} must be { x, y }`); return null; }
  const ex = inRange(`${name}.x`, raw.x, COORD_MIN, COORD_MAX);
  const ey = inRange(`${name}.y`, raw.y, COORD_MIN, COORD_MAX);
  if (ex) errors.push(ex);
  if (ey) errors.push(ey);
  return ex || ey ? null : { x: raw.x as number, y: raw.y as number };
}

function checkCorners(raw: unknown, errors: string[]): WarpCorners | null {
  if (!isObj(raw)) { errors.push('corners must be { topLeft, topRight, bottomLeft, bottomRight }'); return null; }
  const out: Partial<WarpCorners> = {};
  for (const key of CORNER_KEYS) {
    const p = point(`corners.${key}`, raw[key], errors);
    if (p) out[key] = p;
  }
  return Object.keys(out).length === 4 ? out as WarpCorners : null;
}

function checkBlend(raw: unknown, errors: string[]): BlendMode | null {
  if (typeof raw === 'string' && (BLEND_MODE_ORDER as readonly string[]).includes(raw)) return raw as BlendMode;
  errors.push(`blendMode must be one of ${BLEND_MODE_ORDER.join(', ')}`);
  return null;
}

function checkMesh(raw: unknown, errors: string[]): MeshWarpGrid | null {
  if (!isObj(raw)) { errors.push('meshGrid must be { rows, cols, points? }'); return null; }
  const rows = Number(raw.rows);
  const cols = Number(raw.cols);
  if (!Number.isInteger(rows) || rows < 2 || rows > 33) errors.push('meshGrid.rows must be an integer 2..33');
  if (!Number.isInteger(cols) || cols < 2 || cols > 33) errors.push('meshGrid.cols must be an integer 2..33');
  if (errors.length) return null;
  if (raw.points === undefined) {
    // An even grid over the layer, exactly as a fresh mesh starts (row 0 at the top, y up).
    return { ...createMeshGrid(rows, cols), bezier: raw.bezier === true };
  }
  if (!Array.isArray(raw.points) || raw.points.length !== rows) { errors.push(`meshGrid.points must have ${rows} rows`); return null; }
  const points: Point2D[][] = [];
  raw.points.forEach((row: unknown, r: number) => {
    if (!Array.isArray(row) || row.length !== cols) { errors.push(`meshGrid.points[${r}] must have ${cols} points`); return; }
    points.push(row.map((p: unknown, c: number) => point(`meshGrid.points[${r}][${c}]`, p, errors) ?? { x: 0, y: 0 }));
  });
  return errors.length ? null : { rows, cols, points, bezier: raw.bezier === true };
}

function checkMask(raw: unknown, errors: string[]): MaskConfig | null {
  if (!isObj(raw) || !Array.isArray(raw.shapes) || raw.shapes.length === 0) {
    errors.push('mask must be { shapes: [[{x,y}, …], …], inverted?, feather? } with at least one shape');
    return null;
  }
  const shapes = raw.shapes.map((shape: unknown, i: number) => {
    if (!Array.isArray(shape) || shape.length < 3) { errors.push(`mask.shapes[${i}] needs at least 3 points`); return null; }
    return { points: shape.map((p: unknown, j: number) => point(`mask.shapes[${i}][${j}]`, p, errors) ?? { x: 0, y: 0 }), closed: true };
  });
  let feather = 0;
  if (raw.feather !== undefined) {
    const e = inRange('mask.feather', raw.feather, 0, 1);
    if (e) errors.push(e); else feather = raw.feather as number;
  }
  if (errors.length) return null;
  return { enabled: true, shapes: shapes as MaskConfig['shapes'], inverted: raw.inverted === true, feather };
}

function checkCrop(raw: unknown, errors: string[]): CropRegion | null {
  if (!isObj(raw)) { errors.push('cropRegion must be { x, y, width, height } in 0..1, or null'); return null; }
  for (const k of ['x', 'y', 'width', 'height']) {
    const e = inRange(`cropRegion.${k}`, raw[k], 0, 1);
    if (e) errors.push(e);
  }
  if (!errors.length && ((raw.x as number) + (raw.width as number) > 1.0001 || (raw.y as number) + (raw.height as number) > 1.0001)) {
    errors.push('cropRegion must stay inside the picture (x + width ≤ 1, y + height ≤ 1)');
  }
  if (!errors.length && ((raw.width as number) <= 0 || (raw.height as number) <= 0)) errors.push('cropRegion width and height must be above 0');
  return errors.length ? null : { x: raw.x as number, y: raw.y as number, width: raw.width as number, height: raw.height as number };
}

/** Values for a schema of panel controls (GPU shaders, Apparition systems). Out of range is an error, not a clamp. */
export function checkControls(schema: readonly ParamControl[], params: Record<string, unknown>): { applied: Record<string, unknown>; errors: Record<string, string> } {
  const byKey = new Map(schema.map((p) => [p.key, p]));
  const applied: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [key, v] of Object.entries(params)) {
    const def = byKey.get(key);
    if (!def) { errors[key] = 'no such control'; continue; }
    switch (def.kind) {
      case 'slider': {
        const e = inRange(key, v, def.min, def.max);
        if (e) errors[key] = e; else applied[key] = v;
        break;
      }
      case 'angle':
        if (!finite(v)) errors[key] = 'expected a number (degrees)'; else applied[key] = v;
        break;
      case 'toggle':
        if (typeof v !== 'boolean') errors[key] = 'expected true or false'; else applied[key] = v;
        break;
      case 'select': {
        const values = def.options.map((o) => o.value);
        if (typeof v !== 'string' || !values.includes(v)) errors[key] = `expected one of ${values.join(', ')}`; else applied[key] = v;
        break;
      }
      case 'color':
        if (!Array.isArray(v) || v.length < 3 || !v.slice(0, 3).every(finite)) errors[key] = 'expected [r, g, b]';
        else applied[key] = v.slice(0, 3);
        break;
      case 'button':
        errors[key] = 'a button cannot be set';
        break;
      default:
        if (typeof v === 'string' || finite(v)) applied[key] = v; else errors[key] = 'expected a string';
    }
  }
  return { applied, errors };
}

/** Effect params against the effect's ranges. Unknown names are refused. */
export function checkEffectParams(type: string, params: Record<string, unknown>): { applied: Record<string, number>; errors: Record<string, string> } {
  const defs = EFFECT_PARAM_DEFS[type] ?? [];
  const known = new Set([...defs.map((d) => d.param), ...Object.keys(getDefaultEffectParams(type as EffectType) ?? {})]);
  for (const d of defs) if (d.colorParams) for (const k of Object.values(d.colorParams)) known.add(k);
  const applied: Record<string, number> = {};
  const errors: Record<string, string> = {};
  for (const [key, v] of Object.entries(params)) {
    if (!known.has(key)) { errors[key] = `no such param on ${type}`; continue; }
    const raw = typeof v === 'boolean' ? (v ? 1 : 0) : v;
    const def = defs.find((d) => d.param === key);
    const e = def ? inRange(key, raw, def.min, def.max) : (finite(raw) ? null : `${key} must be a number`);
    if (e) errors[key] = e; else applied[key] = raw as number;
  }
  return { applied, errors };
}

// ── create / delete / reorder ───────────────────────────────────────────

function createLayer(input: Record<string, unknown>): McpToolResult {
  const type = String(input.type ?? '');
  const create = CREATORS[type];
  if (!create) return fail(`type must be one of ${CREATABLE_LAYER_TYPES.join(', ')}.`);
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 80) : undefined;

  const errors: string[] = [];
  const corners = input.corners !== undefined ? checkCorners(input.corners, errors) : null;
  const blend = input.blendMode !== undefined ? checkBlend(input.blendMode, errors) : null;
  if (input.opacity !== undefined) { const e = inRange('opacity', input.opacity, 0, 1); if (e) errors.push(e); }
  const layersNow = get(project).layers;
  if (input.insertIndex !== undefined && (!Number.isInteger(input.insertIndex) || (input.insertIndex as number) < 0 || (input.insertIndex as number) > layersNow.length)) {
    errors.push(`insertIndex must be an integer 0..${layersNow.length} (0 is the top of the stack)`);
  }
  const group = input.groupId !== undefined ? layerById(input.groupId) : null;
  if (input.groupId !== undefined && group?.type !== 'group') errors.push('groupId is not a group layer');
  if (input.groupId !== undefined && type === 'group') errors.push('groups do not nest');
  if (errors.length) return fail('Nothing was created.', errors);

  const before = layerIds();
  let id: string | null = null;
  oneStep(() => {
    create(name);
    id = newLayerIdSince(before);
    if (!id) return;
    if (corners) project.updateLayer(id, { corners });
    if (blend) project.updateLayer(id, { blendMode: blend });
    if (input.opacity !== undefined) project.updateLayer(id, { opacity: input.opacity as number });
    if (input.visible !== undefined) project.updateLayer(id, { visible: !!input.visible });
    if (group) project.addToGroup([id], group.id);
    if (input.insertIndex !== undefined && !group) {
      const from = get(project).layers.findIndex((l) => l.id === id);
      const to = input.insertIndex as number;
      if (from >= 0 && from !== to) project.reorderLayers(from, Math.min(to, get(project).layers.length - 1));
    }
  });
  if (!id) {
    return fail(`The app did not add a ${type} layer: the layer limit for this licence may be reached, or this layer type is not available in this build.`);
  }
  const layer = layerById(id)!;
  return ok({ layerId: id, name: layer.name, type: layer.type, index: get(project).layers.findIndex((l) => l.id === id) });
}

function deleteLayer(input: Record<string, unknown>): McpToolResult {
  const layer = layerById(input.layerId);
  if (!layer) return fail(UNKNOWN_LAYER);
  oneStep(() => project.removeLayer(layer.id));
  return ok({ deleted: layer.id, name: layer.name });
}

function reorderLayers(input: Record<string, unknown>): McpToolResult {
  const order = Array.isArray(input.order) ? input.order.map(String) : null;
  const layers = get(project).layers;
  if (!order) return fail('order must be a list of every layer id, top of the stack first.');
  const ids = layers.map((l) => l.id);
  const missing = ids.filter((id) => !order.includes(id));
  const unknown = order.filter((id) => !ids.includes(id));
  if (missing.length || unknown.length || new Set(order).size !== order.length) {
    return fail('order must name every layer exactly once.', { missing, unknown });
  }
  // Group children travel with their group: order the top-level items.
  const units = order.filter((id) => !layers.find((l) => l.id === id)?.parentGroupId);
  oneStep(() => {
    let at = 0;
    for (const id of units) {
      const now = get(project).layers;
      const from = now.findIndex((l) => l.id === id);
      if (from !== at && from >= 0) project.reorderLayers(from, at);
      const size = 1 + get(project).layers.filter((l) => l.parentGroupId === id).length;
      at += size;
    }
  });
  return ok({ order: get(project).layers.map((l) => l.id) });
}

// ── update_layer ────────────────────────────────────────────────────────

function updateLayer(input: Record<string, unknown>): McpToolResult {
  const layer = layerById(input.layerId);
  if (!layer) return fail(UNKNOWN_LAYER);
  const errors: string[] = [];
  const patch: Partial<Layer> = {};

  if (input.name !== undefined) {
    if (typeof input.name !== 'string' || !input.name.trim()) errors.push('name must be a non-empty string');
    else patch.name = input.name.trim().slice(0, 80);
  }
  for (const key of ['visible', 'locked', 'flipH', 'flipV'] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'boolean') errors.push(`${key} must be true or false`);
    else (patch as Record<string, unknown>)[key] = input[key];
  }
  if (input.opacity !== undefined) {
    const e = inRange('opacity', input.opacity, 0, 1);
    if (e) errors.push(e); else patch.opacity = input.opacity as number;
  }
  if (input.blendMode !== undefined) { const b = checkBlend(input.blendMode, errors); if (b) patch.blendMode = b; }
  if (input.contentFit !== undefined) {
    if (!['stretch', 'fill', 'crop'].includes(String(input.contentFit))) errors.push('contentFit must be stretch, fill or crop');
    else patch.contentFit = input.contentFit as ContentFitMode;
  }
  if (input.cropRegion !== undefined) {
    if (input.cropRegion === null) patch.cropRegion = null;
    else { const c = checkCrop(input.cropRegion, errors); if (c) patch.cropRegion = c; }
  }
  if (input.corners !== undefined) { const c = checkCorners(input.corners, errors); if (c) patch.corners = c; }
  let warpMode: Layer['warpMode'] | null = null;
  if (input.warpMode !== undefined) {
    if (!['corners', 'mesh', 'none'].includes(String(input.warpMode))) errors.push('warpMode must be corners, mesh or none');
    else warpMode = input.warpMode as Layer['warpMode'];
  }
  if (input.meshGrid !== undefined) { const m = checkMesh(input.meshGrid, errors); if (m) patch.meshGrid = m; }
  if (input.mask !== undefined) {
    if (input.mask === null) patch.mask = null;
    else { const m = checkMask(input.mask, errors); if (m) patch.mask = m; }
  }
  if (input.renderQuality !== undefined) {
    if (input.renderQuality === null) patch.renderQuality = undefined;
    else { const e = inRange('renderQuality', input.renderQuality, 0.25, 1); if (e) errors.push(e); else patch.renderQuality = input.renderQuality as number; }
  }
  if (errors.length) return fail('Nothing was changed.', errors);
  if (!Object.keys(patch).length && !warpMode) return fail('Give at least one field to change (see get_schema("layers")).');

  oneStep(() => {
    // Through the store's own action, which fits a fresh mesh to the layer's shape.
    if (warpMode) project.setWarpMode(layer.id, warpMode);
    if (Object.keys(patch).length) project.updateLayer(layer.id, patch);
  });
  return ok({ layerId: layer.id, changed: [...Object.keys(patch), ...(warpMode ? ['warpMode'] : [])] });
}

// ── set_layer_source ────────────────────────────────────────────────────

const SHADER_LAYER_TYPES = new Set(['media', 'group']);
let shaderManifest: Array<{ file: string; category?: string }> | null = null;

async function builtInIsf(ref: string): Promise<string | null> {
  try {
    const res = await fetch(`./ISF/${ref.split('/').map(encodeURIComponent).join('/')}`);
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

export async function isfManifest(): Promise<Array<{ file: string; category?: string; tags?: string[] }>> {
  if (shaderManifest) return shaderManifest;
  try {
    const json = await (await fetch('./ISF/manifest.json')).json();
    shaderManifest = (json?.shaders ?? []).filter((s: any) => s?.enabled !== false && s?.retired !== true && typeof s?.file === 'string')
      .map((s: any) => ({ file: s.file, category: s.category, tags: s.tags }));
  } catch {
    shaderManifest = [];
  }
  return shaderManifest!;
}

/** An ISF shader as a layer source, from the user's library ("library:<id>") or the built-in folder. */
export async function isfSourceFor(ref: string, values: Record<string, unknown>): Promise<{ source?: MediaSource; error?: string; rejected?: Record<string, string> }> {
  let code: string | null = null;
  let src = '';
  let name = ref;
  let id = '';
  if (ref.startsWith('library:')) {
    const saved = shaderLibrary.getById(ref.slice('library:'.length));
    if (!saved || saved.type !== 'shader-isf') return { error: `No ISF shader "${ref}" in the user library (list_media_library kind=shader).` };
    code = saved.code;
    src = `library-shader:${saved.id}`;
    name = saved.name;
    id = saved.id;
  } else {
    // The same checks cast_content makes: a plain file name, and never a shader that strobes.
    const safe = safeIsfRef(ref);
    if (!safe) return { error: 'ref must be an ISF file name from list_media_library (e.g. "GA2-Eclipse.fs") or "library:<id>".' };
    if (!agentMayCast(safe)) return { error: `"${safe}" strobes and is not available to agents.` };
    ref = safe;
    code = await builtInIsf(ref);
    if (!code) return { error: `Could not load ISF "${ref}".` };
    src = `./ISF/${ref.split('/').map(encodeURIComponent).join('/')}`;
    name = ref.replace(/\.fs$/i, '').split('/').pop() ?? ref;
    id = ref;
  }
  let inputs: ISFInputDef[];
  try {
    inputs = parseISF(code).metadata.INPUTS as ISFInputDef[];
  } catch (err) {
    return { error: `The shader's header cannot be read: ${(err as Error).message}` };
  }
  const defaults: Record<string, ShaderValue> = {};
  for (const i of inputs) if (i.DEFAULT !== undefined && typeof i.DEFAULT !== 'string') defaults[i.NAME] = i.DEFAULT as ShaderValue;
  const check = checkShaderValues(inputs, values);
  return {
    source: {
      id: `mcp:${id}-${crypto.randomUUID().slice(0, 13)}`,
      type: 'shader', src, name, shaderCode: code, shaderInputs: inputs,
      shaderValues: { ...defaults, ...check.applied }, shaderImageInputs: {},
    } as MediaSource,
    ...(Object.keys(check.rejected).length ? { rejected: check.rejected } : {}),
  };
}

/** Shader input values where out of range is an error (set_layer clamps; authoring does not). */
function strictShaderValues(inputs: readonly ISFInputDef[], values: Record<string, unknown>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [name, v] of Object.entries(values)) {
    const def = inputs.find((i) => i.NAME.toLowerCase() === name.toLowerCase());
    if (!def) continue;
    if ((def.TYPE === 'float' || def.TYPE === 'long') && finite(v)) {
      const lo = finite(def.MIN) ? def.MIN : -Infinity;
      const hi = finite(def.MAX) ? def.MAX : Infinity;
      if (v < lo || v > hi) errors[def.NAME] = `${v} is outside ${lo}..${hi}`;
    }
  }
  return errors;
}

async function setLayerSource(input: Record<string, unknown>): Promise<McpToolResult> {
  const layer = layerById(input.layerId);
  if (!layer) return fail(UNKNOWN_LAYER);
  const kind = String(input.kind ?? '');
  const ref = typeof input.ref === 'string' ? input.ref.trim() : '';
  const params = isObj(input.params) ? input.params : {};

  switch (kind) {
    case 'media': {
      if (!SHADER_LAYER_TYPES.has(layer.type)) return fail(`A ${layer.type} layer draws its own content; put media on a media layer.`);
      if (!ref) return fail('ref must be a media library id (list_media_library).');
      // Only what the person imported: a path the library does not hold is
      // refused, or any file on this computer could be put on a layer and read
      // back with get_preview_frame.
      const item = get(mediaLibrary).find((m) => m.id === ref || m.name === ref || (m._assetRef as { originalPath?: string } | undefined)?.originalPath === ref);
      if (!item) return fail(`No media "${ref}" in the library. Use list_media_library; the person imports files themselves.`);
      const source = { id: `mcp-media-${crypto.randomUUID().slice(0, 13)}`, type: item.type, name: item.name, src: item.src, ...(item._assetRef ? { _assetRef: item._assetRef } : {}) } as MediaSource;
      oneStep(() => project.setLayerSource(layer.id, source));
      return ok({ layerId: layer.id, source: { type: source.type, name: source.name } });
    }

    case 'shader': {
      if (!SHADER_LAYER_TYPES.has(layer.type)) return fail(`A ${layer.type} layer draws its own content; cast shaders onto a media layer.`);
      if (!ref) return fail('ref must be an ISF file name or "library:<id>" from list_media_library.');
      const made = await isfSourceFor(ref, params);
      if (!made.source) return fail(made.error ?? 'Could not load the shader.');
      const strict = strictShaderValues(made.source.shaderInputs ?? [], params);
      if (made.rejected || Object.keys(strict).length) {
        return fail('Nothing was changed: some values do not fit this shader.', { ...made.rejected, ...strict, inputs: describeShaderInputs(made.source.shaderInputs, made.source.shaderValues) });
      }
      if (!layerById(layer.id)) return fail('The layer was removed meanwhile.');
      oneStep(() => project.setLayerSource(layer.id, made.source!));
      return ok({ layerId: layer.id, shader: made.source.name, inputs: describeShaderInputs(made.source.shaderInputs, made.source.shaderValues) });
    }

    case 'gpu':
    case 'specter': {
      if (layer.type !== 'gpu' && layer.type !== 'apparition') return fail(`Put ${kind === 'gpu' ? 'a GPU shader' : 'a Specter'} on a gpu or apparition layer (create_layer type ${kind === 'gpu' ? 'gpu' : 'apparition'}).`);
      let shaderId = ref;
      if (kind === 'specter') {
        const system = get(apparitionSystems).find((s) => s.id === ref || apparitionShaderId(s.id) === ref);
        if (system) shaderId = apparitionShaderId(system.id);
        else if (!isApparition3DShaderId(ref)) return fail(`No Specter "${ref}". Use list_media_library kind=specter.`);
      } else if (!getShaderDef(ref) || isArchivedGpuShaderId(ref)) {
        return fail(`No GPU shader "${ref}". Use list_media_library kind=gpu.`);
      }
      const def = getApparitionDef(shaderId) ?? getShaderDef(shaderId);
      if (!def) return fail(`"${ref}" has no controls loaded yet; try again in a moment.`);
      const check = checkControls(def.paramSchema ?? [], params);
      if (Object.keys(check.errors).length) return fail('Nothing was changed: some values do not fit.', check.errors);
      oneStep(() => project.updateGPULayerContent(layer.id, { shaderId, params: { ...(def.defaultParams ?? {}), ...check.applied } }));
      return ok({ layerId: layer.id, shaderId, layerType: layerById(layer.id)?.type });
    }

    case 'map-blocks': {
      if (layer.type !== 'map-blocks') return fail('Map Blocks go on a map-blocks layer (create_layer type map-blocks).');
      let content = normalizeMapBlocksContent(layer.mapBlocksContent);
      if (ref) {
        const user = get(mapBlocksPresets).find((p) => p.id === ref || p.name === ref);
        if (user) content = normalizeMapBlocksContent({ ...user.content, look: `user:${user.id}`, facadeLayerId: content.facadeLayerId, revealLayerId: content.revealLayerId });
        else if (MAP_BLOCKS_LOOKS.some((l) => l.id === ref)) content = applyMapBlocksLook(content, ref, true);
        else return fail(`No Map Blocks look "${ref}". Use list_media_library kind=map-blocks.`);
      }
      const { patch, errors } = checkMapBlocksSettings(content, params);
      if (Object.keys(errors).length) return fail('Nothing was changed.', errors);
      const next = normalizeMapBlocksContent({ ...content, ...patch });
      oneStep(() => project.updateLayer(layer.id, { mapBlocksContent: next }));
      return ok({ layerId: layer.id, look: next.look, changed: Object.keys(patch) });
    }

    case 'threejs':
    case 'p5': {
      if (!SHADER_LAYER_TYPES.has(layer.type)) return fail(`A ${layer.type} layer draws its own content; put sketches on a media layer.`);
      const id = ref.startsWith('library:') ? ref.slice('library:'.length) : ref;
      const saved = shaderLibrary.getById(id);
      const want = kind === 'p5' ? 'p5js' : 'threejs';
      if (!saved || saved.type !== want) return fail(`No ${kind} sketch "${ref}" in the library (list_media_library kind=${kind}).`);
      // An agent's own sketch runs walled wherever it plays.
      const own = saved.tags?.includes('mcp') === true;
      const jsAnimation = own ? { ...jsAnimationFromHtml(saved.code), origin: mcpSketchOrigin(saved.name) } : jsAnimationFromHtml(saved.code);
      const source = { id: `mcp-js-${crypto.randomUUID().slice(0, 13)}`, type: want, src: `library-shader:${saved.id}`, name: saved.name, jsAnimation } as unknown as MediaSource;
      oneStep(() => project.setLayerSource(layer.id, source));
      return ok({ layerId: layer.id, sketch: saved.name, params: jsAnimation.params?.map((p) => p.name) ?? [] });
    }

    case 'color': {
      if (layer.type !== 'color') return fail('Colour goes on a color layer (create_layer type color).');
      const ranges: Record<string, [number, number]> = { hue: [0, 360], saturation: [0, 100], lightness: [0, 100], alpha: [0, 1] };
      const errors: Record<string, string> = {};
      const patch: Record<string, number> = {};
      for (const [key, v] of Object.entries(params)) {
        const r = ranges[key];
        if (!r) { errors[key] = 'color takes hue 0..360, saturation 0..100, lightness 0..100, alpha 0..1'; continue; }
        const e = inRange(key, v, r[0], r[1]);
        if (e) errors[key] = e; else patch[key] = v as number;
      }
      if (Object.keys(errors).length || !Object.keys(patch).length) return fail('Nothing was changed.', Object.keys(errors).length ? errors : ['give params { hue, saturation, lightness, alpha }']);
      oneStep(() => project.updateColorContent(layer.id, patch));
      return ok({ layerId: layer.id, color: { ...layer.colorContent, ...patch } });
    }

    case 'params': {
      if (!Object.keys(params).length) return fail('Give params to change.');
      if (layer.source?.type === 'shader') {
        const inputs = (layer.source.shaderInputs ?? []) as ISFInputDef[];
        const check = checkShaderValues(inputs, params);
        const strict = strictShaderValues(inputs, params);
        if (Object.keys(check.rejected).length || Object.keys(strict).length) {
          return fail('Nothing was changed: some values do not fit this shader.', { ...check.rejected, ...strict, inputs: describeShaderInputs(inputs, layer.source.shaderValues) });
        }
        oneStep(() => project.setLayerSource(layer.id, { ...layer.source!, shaderValues: { ...(layer.source!.shaderValues ?? {}), ...check.applied } }));
        return ok({ layerId: layer.id, applied: check.applied });
      }
      if (layer.gpuLayerContent?.shaderId) {
        const def = getApparitionDef(layer.gpuLayerContent.shaderId) ?? getShaderDef(layer.gpuLayerContent.shaderId);
        const check = checkControls(def?.paramSchema ?? [], params);
        if (Object.keys(check.errors).length) return fail('Nothing was changed: some values do not fit.', check.errors);
        oneStep(() => project.updateGPULayerParams(layer.id, check.applied));
        return ok({ layerId: layer.id, applied: check.applied });
      }
      if (layer.type === 'map-blocks' || layer.type === 'color') {
        // Values only: a ref here would swap the look (structural) under a params call.
        const { ref: _ref, ...values } = input;
        return setLayerSource({ ...values, kind: layer.type });
      }
      return fail(`This ${layer.type} layer has no parameters this tool can set yet.`);
    }

    default:
      return fail('kind must be media, shader, gpu, specter, map-blocks, threejs, p5, color or params.');
  }
}

// ── manage_layer_effects ────────────────────────────────────────────────

const STAGE = 'stage';

function effectChain(layerId: string): Effect[] | null {
  const p = get(project);
  if (layerId === STAGE) return (p.mappingComposition?.effects ?? []) as Effect[];
  return p.layers.find((l) => l.id === layerId)?.effects ?? null;
}

function describeEffect(e: Effect) {
  return {
    id: e.id, type: e.type, enabled: e.enabled, opacity: e.opacity ?? 1,
    label: EFFECT_CATALOG.find((c) => c.type === e.type)?.label ?? e.type,
    params: e.params,
  };
}

function manageEffects(input: Record<string, unknown>): McpToolResult {
  const layerId = String(input.layerId ?? '');
  const chain = effectChain(layerId);
  if (!chain) return fail(`${UNKNOWN_LAYER} Use "stage" for the stage-wide chain.`);
  const action = String(input.action ?? '');
  const stage = layerId === STAGE;
  const params = isObj(input.params) ? input.params : {};

  switch (action) {
    case 'list':
      return ok({ layerId, effects: chain.map(describeEffect) });

    case 'add': {
      const type = String(input.effectType ?? '');
      const entry = EFFECT_CATALOG.find((c) => c.type === type);
      if (!entry) return fail(`No effect "${type}". See get_schema("effects").`);
      if (!isNativeSelectableEffect(type)) return fail(`${entry.label} is not available on the render core in this build.`);
      const check = checkEffectParams(type, params);
      if (Object.keys(check.errors).length) return fail('Nothing was added: some params do not fit.', check.errors);
      const ids = new Set(chain.map((e) => e.id));
      const full = { ...getDefaultEffectParams(type as EffectType), ...check.applied };
      oneStep(() => {
        if (stage) project.addMappingCompositionEffect(type as EffectType, full);
        else project.addEffect(layerId, type as EffectType, full);
      });
      const added = (effectChain(layerId) ?? []).find((e) => !ids.has(e.id));
      if (!added) return fail('The effect was not added (this effect may not be allowed on this layer).');
      return ok({ layerId, added: describeEffect(added) });
    }

    case 'update': {
      const effect = chain.find((e) => e.id === input.effectId);
      if (!effect) return fail('Unknown effectId. Use action list.');
      const check = checkEffectParams(effect.type, params);
      const errors: Record<string, string> = { ...check.errors };
      if (input.opacity !== undefined) { const e = inRange('opacity', input.opacity, 0, 1); if (e) errors.opacity = e; }
      if (input.enabled !== undefined && typeof input.enabled !== 'boolean') errors.enabled = 'enabled must be true or false';
      if (Object.keys(errors).length) return fail('Nothing was changed.', errors);
      const updates: Partial<Effect> = {
        ...(input.enabled !== undefined ? { enabled: input.enabled as boolean } : {}),
        ...(input.opacity !== undefined ? { opacity: input.opacity as number } : {}),
        ...(Object.keys(check.applied).length ? { params: { ...effect.params, ...check.applied } } : {}),
      };
      if (!Object.keys(updates).length) return fail('Give params, enabled or opacity to change.');
      oneStep(() => {
        if (stage) project.updateMappingCompositionEffect(effect.id, updates);
        else project.updateEffect(layerId, effect.id, updates);
      });
      return ok({ layerId, updated: effect.id, applied: check.applied });
    }

    case 'remove': {
      const effect = chain.find((e) => e.id === input.effectId);
      if (!effect) return fail('Unknown effectId. Use action list.');
      oneStep(() => {
        if (stage) project.removeMappingCompositionEffect(effect.id);
        else project.removeEffect(layerId, effect.id);
      });
      return ok({ layerId, removed: effect.id });
    }

    case 'reorder': {
      const order = Array.isArray(input.order) ? input.order.map(String) : null;
      const ids = chain.map((e) => e.id);
      if (!order || order.length !== ids.length || !ids.every((id) => order.includes(id))) {
        return fail('order must name every effect id of the chain exactly once.', { effects: ids });
      }
      const next = order.map((id) => chain.find((e) => e.id === id)!);
      oneStep(() => {
        if (stage) {
          for (let i = 0; i < next.length; i += 1) {
            const from = (effectChain(STAGE) ?? []).findIndex((e) => e.id === next[i].id);
            if (from !== i) project.reorderMappingCompositionEffects(from, i);
          }
        } else {
          project.setEffectChain(layerId, next);
        }
      });
      return ok({ layerId, order });
    }

    default:
      return fail('action must be list, add, update, remove or reorder.');
  }
}

// ── bind_signal ─────────────────────────────────────────────────────────

function describeRoute(r: SignalRoute) {
  return { id: r.id, source: r.source, targetPath: r.targetPath, layerId: r.layerId, mode: r.mode, amount: r.amount, attackMs: r.attackMs, releaseMs: r.releaseMs, curve: r.curve, enabled: r.enabled !== false };
}

function bindSignal(input: Record<string, unknown>): McpToolResult {
  const action = String(input.action ?? '');
  const p = get(project);
  const routes = p.signalRoutes ?? [];

  if (action === 'list') {
    const layerId = typeof input.layerId === 'string' ? input.layerId : null;
    return ok({ routes: routes.filter((r) => !layerId || r.layerId === layerId).map(describeRoute) });
  }

  if (action === 'remove') {
    const route = routes.find((r) => r.id === input.routeId);
    if (!route) return fail('Unknown routeId. Use action list.');
    oneStep(() => project.removeSignalRoute(route.id));
    return ok({ removed: route.id });
  }

  if (action === 'set') {
    const errors: string[] = [];
    const existing = typeof input.routeId === 'string' ? routes.find((r) => r.id === input.routeId) : undefined;
    if (input.routeId !== undefined && !existing) return fail('Unknown routeId. Leave it out to add a route.');
    const source = String(input.source ?? existing?.source ?? '');
    if (!splitSourceId(source)) errors.push('source must be like audio:bass, stem:drums, lfo:sine/4, sensor:…, data:<feed>.<field>, cv:…, pencil:…');
    const targetPath = String(input.targetPath ?? existing?.targetPath ?? '');
    const layerId = typeof input.layerId === 'string' ? input.layerId : existing?.layerId;
    const scope = targetScopeOf(targetPath);
    if (!targetPath) errors.push('targetPath is required (get_schema("signals", layerId) lists them)');
    else if (scope === 'layer' && !layerById(layerId)) errors.push('a layer target needs the layerId of an existing layer');
    else if (!projectTargetResolver(p)(scope, layerId ?? '', targetPath)) errors.push(`"${targetPath}" is not a target of this ${scope}; see get_schema("signals", layerId)`);
    if (input.mode !== undefined && !SIGNAL_ROUTE_MODES.includes(input.mode as never)) errors.push(`mode must be ${SIGNAL_ROUTE_MODES.join(', ')}`);
    if (input.curve !== undefined && !SIGNAL_CURVES.includes(input.curve as never)) errors.push(`curve must be ${SIGNAL_CURVES.join(', ')}`);
    if (input.amount !== undefined) { const e = inRange('amount', input.amount, -1, 1); if (e) errors.push(e); }
    if (input.attackMs !== undefined) { const e = inRange('attackMs', input.attackMs, 0, 10000); if (e) errors.push(e); }
    if (input.releaseMs !== undefined) { const e = inRange('releaseMs', input.releaseMs, 0, 10000); if (e) errors.push(e); }
    if (errors.length) return fail('No route was set.', errors);
    const fields: Partial<SignalRoute> = {
      source: source as SignalRoute['source'], targetPath,
      ...(scope === 'layer' ? { layerId } : {}),
      ...(input.mode !== undefined ? { mode: input.mode as SignalRoute['mode'] } : {}),
      ...(input.curve !== undefined ? { curve: input.curve as SignalRoute['curve'] } : {}),
      ...(input.amount !== undefined ? { amount: input.amount as number } : {}),
      ...(input.attackMs !== undefined ? { attackMs: input.attackMs as number } : {}),
      ...(input.releaseMs !== undefined ? { releaseMs: input.releaseMs as number } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled !== false } : {}),
    };
    let id = existing?.id ?? '';
    oneStep(() => {
      if (existing) project.updateSignalRoute(existing.id, fields);
      else {
        const route = makeSignalRoute(fields as Pick<SignalRoute, 'source' | 'targetPath'> & Partial<SignalRoute>);
        id = route.id;
        project.addSignalRoute(route);
      }
    });
    const saved = (get(project).signalRoutes ?? []).find((r) => r.id === id);
    if (!saved) return fail('The route was not added (the project may already hold the most routes it keeps).');
    return ok({ route: describeRoute(saved) });
  }

  if (action === 'set_auto' || action === 'clear_auto') {
    const layer = layerById(input.layerId);
    if (!layer) return fail(UNKNOWN_LAYER);
    const param = String(input.param ?? '');
    if (!param) return fail('param is required.');
    const clear = action === 'clear_auto';
    let range: [number, number] | null = null;
    let apply: ((auto: typeof DEFAULT_AUTO | null) => void) | null = null;
    if (typeof input.effectId === 'string') {
      const effect = layer.effects.find((e) => e.id === input.effectId);
      if (!effect) return fail('Unknown effectId on this layer.');
      const def = EFFECT_PARAM_DEFS[effect.type]?.find((d) => d.param === param);
      if (!def) return fail(`${effect.type} has no param "${param}".`);
      range = [def.min, def.max];
      apply = (auto) => project.setEffectParamAuto(layer.id, effect.id, param, auto);
    } else if (layer.source?.type === 'shader') {
      const def = (layer.source.shaderInputs ?? []).find((i) => i.NAME === param);
      if (!def || def.TYPE !== 'float') return fail(`"${param}" is not a number input of this shader.`);
      range = [finite(def.MIN) ? def.MIN : 0, finite(def.MAX) ? def.MAX : 1];
      apply = (auto) => project.setShaderValueAuto(layer.id, param, auto);
    } else if (layer.gpuLayerContent) {
      const def = (getApparitionDef(layer.gpuLayerContent.shaderId) ?? getShaderDef(layer.gpuLayerContent.shaderId))?.paramSchema?.find((p) => p.key === param);
      if (!def || def.kind !== 'slider') return fail(`"${param}" is not a slider of this layer.`);
      range = [def.min, def.max];
      apply = (auto) => project.setGPULayerParamAuto(layer.id, param, auto);
    } else {
      return fail('Give effectId, or use a shader / GPU / Apparition layer.');
    }
    if (clear) {
      oneStep(() => apply!(null));
      return ok({ layerId: layer.id, param, auto: null });
    }
    const a = isObj(input.auto) ? input.auto : {};
    const errors: string[] = [];
    for (const k of ['min', 'max'] as const) {
      if (a[k] === undefined) continue;
      const e = inRange(`auto.${k}`, a[k], range![0], range![1]);
      if (e) errors.push(e);
    }
    if (a.speedHz !== undefined) { const e = inRange('auto.speedHz', a.speedHz, 0.001, 20); if (e) errors.push(e); }
    if (a.mode !== undefined && a.mode !== 'loop' && a.mode !== 'pingpong') errors.push('auto.mode must be loop or pingpong');
    if (a.timing !== undefined && a.timing !== 'free' && a.timing !== 'beat') errors.push('auto.timing must be free or beat');
    if (a.cycleBeats !== undefined) { const e = inRange('auto.cycleBeats', a.cycleBeats, 0.25, 256); if (e) errors.push(e); }
    if (errors.length) return fail('No Auto was set.', errors);
    const auto = {
      ...DEFAULT_AUTO,
      min: (a.min as number) ?? range![0],
      max: (a.max as number) ?? range![1],
      ...(a.speedHz !== undefined ? { speedHz: a.speedHz as number } : {}),
      ...(a.mode !== undefined ? { mode: a.mode as 'loop' | 'pingpong' } : {}),
      ...(a.timing !== undefined ? { timing: a.timing as 'free' | 'beat' } : {}),
      ...(a.cycleBeats !== undefined ? { cycleBeats: a.cycleBeats as number } : {}),
    };
    oneStep(() => apply!(auto));
    return ok({ layerId: layer.id, param, auto });
  }

  return fail('action must be list, set, remove, set_auto or clear_auto.');
}

export function isLayersTool(name: string): boolean {
  return (LAYERS_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeLayersTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  switch (name) {
    case 'create_layer': return createLayer(input);
    case 'delete_layer': return deleteLayer(input);
    case 'reorder_layers': return reorderLayers(input);
    case 'update_layer': return updateLayer(input);
    case 'set_layer_source': return setLayerSource(input);
    case 'manage_layer_effects': return manageEffects(input);
    case 'bind_signal': return bindSignal(input);
    default: return fail(`Unknown tool: ${name}`);
  }
}

/** Map Blocks settings an agent sent, checked against their ranges and kinds. */
export function checkMapBlocksSettings(content: MapBlocksContent, params: Record<string, unknown>): { patch: Record<string, unknown>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const patch: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(params)) {
    const def = MAP_BLOCKS_PARAMS.find((p) => p.key === key);
    if (def) {
      const e = inRange(key, v, def.min, def.max);
      if (e) errors[key] = e;
      else if (def.integer && !Number.isInteger(v)) errors[key] = `${key} must be a whole number`;
      else patch[key] = v;
    } else if (key in content && typeof (content as unknown as Record<string, unknown>)[key] === typeof v) {
      patch[key] = v;
    } else {
      errors[key] = 'no such Map Blocks setting (get_schema("map-blocks"))';
    }
  }
  return { patch, errors };
}
