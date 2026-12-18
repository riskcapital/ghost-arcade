import { get } from 'svelte/store';
import { vjClipLauncher, type VJClip } from '../../stores/vjClipLauncher';
import type { VJAutopilot } from '../../stores/vjAutopilot';
import { mediaLibrary } from '../../stores/media';
import { clipFromMappingLayer } from '../../vj/clipFromLayer';
import { createDefaultGPULayerContent } from '../../types';
import { getShaderDef, isArchivedGpuShaderId, isApparition3DShaderId } from '../../renderer/gpuShaderCatalog';
import { apparitionShaderId, apparitionSystems, getApparitionDef } from '../../apparition/registry';
import { journal } from '../mcpJournal';
import type { McpToolResult } from '../mcpTools';
import { checkControls, checkMapBlocksSettings, isfSourceFor } from './layersMcp';
import { mapBlocksPresets } from '../../stores/mapBlocksPresets';
import { mapBlocksClipFromLook, mapBlocksClipFromPreset, portableMapBlocksContent } from '../../vj/mapBlocksClip';
import { apparitionAvailable } from '../../features';
import { fail, finite, inRange, isObj, layerById, ok } from './common';

/**
 * VJ decks for AI clients: fill and clear grid cells, grow or shrink the
 * grid, set autopilot, transitions, launch quantization and the
 * crossfader, and fire clips and columns.
 *
 * The decks are not part of the project's undo history, so every edit here
 * pushes the action that takes it back onto the agent journal
 * (history_action scope "journal"). Clips come from a mapping layer the
 * agent built (any content, through clipFromMappingLayer), an ISF shader,
 * imported media, a GPU shader / Specter, or a Map Blocks look or saved
 * preset, with the same checks as set_layer_source. A Map Blocks clip keeps
 * its own copy of the wall.
 */

export const VJ_TOOL_NAMES = ['edit_vj_deck'] as const;

type Deck = 'A' | 'B';
const TRANSITIONS = ['dissolve', 'wipe', 'rgb-split', 'cube', 'shatter', 'halftone', 'glitch', 'liquid', 'strobe', 'slide'] as const;
const QUANTIZATION = ['off', '1/4', '1/2', '1bar', '2bar', '4bar'] as const;
const AUTOPILOT_TARGETS = ['none', 'next', 'previous', 'random', 'random-other', 'random-bag', 'first', 'last', 'column'] as const;

const grid = (deck: Deck) => {
  const s = get(vjClipLauncher);
  return (deck === 'B' ? s.bankBClipGrid : s.clipGrid) ?? [];
};
const layerStates = (deck: Deck) => {
  const s = get(vjClipLauncher);
  return (deck === 'B' ? s.bankBLayerStates : s.layerStates) ?? [];
};

function deckOf(raw: unknown): Deck | null {
  if (raw === undefined || raw === 'A') return 'A';
  return raw === 'B' ? 'B' : null;
}

function cell(input: Record<string, unknown>): { deck: Deck; layer: number; column: number } | string {
  const deck = deckOf(input.deck);
  if (!deck) return 'deck must be A or B';
  const s = get(vjClipLauncher);
  const layer = Number(input.layer);
  const column = Number(input.column);
  if (!Number.isInteger(layer) || layer < 0 || layer >= s.numLayers) return `layer must be 0..${s.numLayers - 1}`;
  if (!Number.isInteger(column) || column < 0 || column >= s.numColumns) return `column must be 0..${s.numColumns - 1}`;
  return { deck, layer, column };
}

const strip = (c: VJClip | null | undefined): VJClip | null => (c ? JSON.parse(JSON.stringify({ ...c, videoElement: undefined })) : null);

function putClip(deck: Deck, layer: number, column: number, clip: VJClip | null): void {
  if (clip) vjClipLauncher.setClip(layer, column, clip, deck);
  else vjClipLauncher.clearClip(layer, column, deck);
}

async function clipFrom(input: Record<string, unknown>): Promise<VJClip | string> {
  const src = isObj(input.source) ? input.source : null;
  if (!src) return 'source is { kind: layer, layerId } | { kind: shader, ref, params? } | { kind: media, ref } | { kind: gpu|specter, ref, params? } | { kind: map-blocks, look, params? }';
  const id = crypto.randomUUID();
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 60) : undefined;
  const params = isObj(src.params) ? src.params : {};
  switch (src.kind) {
    case 'layer': {
      const layer = layerById(src.layerId);
      if (!layer) return 'source.layerId is not a mapping layer (list_surfaces).';
      const clip = clipFromMappingLayer(layer);
      if (!clip) return `A ${layer.type} layer cannot become a clip (or it has no content yet).`;
      return { ...clip, id, ...(name ? { name } : {}) };
    }
    case 'shader': {
      const made = await isfSourceFor(String(src.ref ?? ''), params);
      if (!made.source) return made.error ?? 'Could not load the shader.';
      if (made.rejected) return `Some values do not fit this shader: ${JSON.stringify(made.rejected)}`;
      return { id, type: 'shader', name: name ?? made.source.name, src: made.source.src, shaderCode: made.source.shaderCode, shaderValues: made.source.shaderValues };
    }
    case 'media': {
      const ref = String(src.ref ?? '');
      const item = get(mediaLibrary).find((m) => m.id === ref || m.name === ref);
      if (!item) return `No media "${ref}" in the library. Use list_media_library; the person imports files themselves.`;
      return { id, type: item.type, name: name ?? item.name, src: item.src, ...(item._assetRef ? { _assetRef: item._assetRef } : {}) } as VJClip;
    }
    case 'gpu':
    case 'specter': {
      const ref = String(src.ref ?? '');
      let shaderId = ref;
      if (src.kind === 'specter') {
        const system = get(apparitionSystems).find((x) => x.id === ref || apparitionShaderId(x.id) === ref);
        if (system) shaderId = apparitionShaderId(system.id);
        else if (!isApparition3DShaderId(ref)) return `No Specter "${ref}". Use list_media_library kind=specter.`;
      } else if (!getShaderDef(ref) || isArchivedGpuShaderId(ref)) {
        return `No GPU shader "${ref}". Use list_media_library kind=gpu.`;
      }
      const def = getApparitionDef(shaderId) ?? getShaderDef(shaderId);
      if (!def) return `"${ref}" has no controls loaded yet; try again in a moment.`;
      const check = checkControls(def.paramSchema ?? [], params);
      if (Object.keys(check.errors).length) return `Some values do not fit: ${JSON.stringify(check.errors)}`;
      const gpuLayerContent = { ...createDefaultGPULayerContent(), shaderId, params: { ...(def.defaultParams ?? {}), ...check.applied } };
      return { id, type: 'gpu', name: name ?? def.label ?? shaderId, src: '', gpuLayerContent } as VJClip;
    }
    case 'map-blocks': {
      const ref = String(src.look ?? src.ref ?? '');
      const preset = get(mapBlocksPresets).find((p) => p.id === ref || p.name === ref);
      const clip = preset ? mapBlocksClipFromPreset(preset) : mapBlocksClipFromLook(ref);
      if (!clip?.mapBlocksContent) return `No Map Blocks look "${ref}". Use list_media_library kind=map-blocks.`;
      const { patch, errors } = checkMapBlocksSettings(clip.mapBlocksContent, params);
      if (Object.keys(errors).length) return `Some values do not fit: ${JSON.stringify(errors)}`;
      return { ...clip, id, ...(name ? { name } : {}), mapBlocksContent: portableMapBlocksContent({ ...clip.mapBlocksContent, ...patch }) };
    }
    default:
      return 'source.kind must be layer, shader, media, gpu, specter or map-blocks.';
  }
}

function describe(deck: Deck) {
  const s = get(vjClipLauncher);
  return {
    deck,
    layers: s.numLayers,
    columns: s.numColumns,
    quantization: s.quantization,
    crossfader: { enabled: s.crossfaderEnabled, value: s.crossfaderValue, transition: s.crossfaderTransition },
    grid: grid(deck).map((row, layer) => ({
      layer,
      autopilot: layerStates(deck)[layer]?.autopilot ?? null,
      transition: { duration: layerStates(deck)[layer]?.transitionDuration ?? null, style: layerStates(deck)[layer]?.transitionStyle ?? null },
      active: layerStates(deck)[layer]?.activeColumn ?? null,
      clips: row.map((c, column) => (c ? { column, name: c.name, type: c.type } : null)).filter(Boolean),
    })),
  };
}

async function editDeck(input: Record<string, unknown>): Promise<McpToolResult> {
  const action = String(input.action ?? '');
  const s = get(vjClipLauncher);
  switch (action) {
    case 'list': {
      const deck = deckOf(input.deck);
      return deck ? ok(describe(deck)) : fail('deck must be A or B');
    }

    case 'set_clip': {
      const at = cell(input);
      if (typeof at === 'string') return fail(at);
      const clip = await clipFrom(input);
      if (typeof clip === 'string') return fail(clip);
      if (input.transition !== undefined) {
        const t = isObj(input.transition) ? input.transition : {};
        if (t.style !== undefined && !TRANSITIONS.includes(t.style as never)) return fail(`transition.style must be one of ${TRANSITIONS.join(', ')}`);
        if (t.duration !== undefined) { const e = inRange('transition.duration', t.duration, 0, 30); if (e) return fail(e); }
        if (t.style !== undefined) clip.transitionStyle = t.style as VJClip['transitionStyle'];
        if (t.duration !== undefined) clip.transitionDuration = t.duration as number;
      }
      const before = strip(grid(at.deck)[at.layer]?.[at.column]);
      putClip(at.deck, at.layer, at.column, clip);
      const placed = grid(at.deck)[at.layer]?.[at.column];
      if (placed?.id !== clip.id) return fail('The deck did not take the clip (that layer may be locked while it plays this cell).');
      const after = strip(placed);
      journal(`clip ${at.deck}${at.layer + 1}/${at.column + 1}`, () => putClip(at.deck, at.layer, at.column, before), () => putClip(at.deck, at.layer, at.column, after));
      return ok({
        ...at,
        clip: { name: clip.name, type: clip.type },
        ...(clip.type === 'map-blocks' && !apparitionAvailable() ? { note: 'This build has no Apparition engine: the Map Blocks clip is kept but shows as unavailable and draws nothing.' } : {}),
      });
    }

    case 'clear_clip': {
      const at = cell(input);
      if (typeof at === 'string') return fail(at);
      const before = strip(grid(at.deck)[at.layer]?.[at.column]);
      if (!before) return fail('That cell is empty.');
      putClip(at.deck, at.layer, at.column, null);
      journal(`clear ${at.deck}${at.layer + 1}/${at.column + 1}`, () => putClip(at.deck, at.layer, at.column, before), () => putClip(at.deck, at.layer, at.column, null));
      return ok({ ...at, cleared: true });
    }

    case 'add_column':
    case 'add_layer': {
      const column = action === 'add_column';
      const n = column ? s.numColumns : s.numLayers;
      if (column) vjClipLauncher.addColumn(); else vjClipLauncher.addLayer();
      const after = column ? get(vjClipLauncher).numColumns : get(vjClipLauncher).numLayers;
      if (after === n) return fail(`The deck is at its most ${column ? 'columns' : 'layers'}.`);
      const undo = () => (column ? vjClipLauncher.removeColumn() : vjClipLauncher.removeLayer());
      const redo = () => (column ? vjClipLauncher.addColumn() : vjClipLauncher.addLayer());
      journal(action, undo, redo);
      return ok({ layers: get(vjClipLauncher).numLayers, columns: get(vjClipLauncher).numColumns });
    }

    case 'remove_column':
    case 'remove_layer': {
      const column = action === 'remove_column';
      const n = column ? s.numColumns : s.numLayers;
      if (n <= 1) return fail(`The deck needs at least one ${column ? 'column' : 'layer'}.`);
      // The last one only, and its clips come back on undo.
      const saved = (['A', 'B'] as Deck[]).flatMap((deck) => (column
        ? grid(deck).map((row, layer) => ({ deck, layer, column: n - 1, clip: strip(row[n - 1]) }))
        : (grid(deck)[n - 1] ?? []).map((c, col) => ({ deck, layer: n - 1, column: col, clip: strip(c) }))).filter((x) => x.clip));
      if (column) vjClipLauncher.removeColumn(); else vjClipLauncher.removeLayer();
      journal(action, () => {
        if (column) vjClipLauncher.addColumn(); else vjClipLauncher.addLayer();
        for (const x of saved) putClip(x.deck, x.layer, x.column, x.clip);
      }, () => (column ? vjClipLauncher.removeColumn() : vjClipLauncher.removeLayer()));
      return ok({ layers: get(vjClipLauncher).numLayers, columns: get(vjClipLauncher).numColumns, removedClips: saved.length });
    }

    case 'set_autopilot': {
      const deck = deckOf(input.deck);
      const layer = Number(input.layer);
      if (!deck) return fail('deck must be A or B');
      if (!Number.isInteger(layer) || layer < 0 || layer >= s.numLayers) return fail(`layer must be 0..${s.numLayers - 1}`);
      let value: VJAutopilot | undefined;
      if (input.autopilot !== null && input.autopilot !== undefined) {
        const a = isObj(input.autopilot) ? input.autopilot : {};
        if (!AUTOPILOT_TARGETS.includes(a.target as never)) return fail(`autopilot.target must be one of ${AUTOPILOT_TARGETS.join(', ')}`);
        if (a.unit !== 'loops' && a.unit !== 'beats') return fail('autopilot.unit must be loops or beats');
        const e = inRange('autopilot.count', a.count, 1, 256);
        if (e) return fail(e);
        value = { target: a.target as VJAutopilot['target'], unit: a.unit, count: a.count as number, ...(finite(a.column) ? { column: a.column } : {}) };
      }
      const before = layerStates(deck)[layer]?.autopilot;
      vjClipLauncher.setLayerAutopilot(layer, value, deck);
      journal(`autopilot ${deck}${layer + 1}`, () => vjClipLauncher.setLayerAutopilot(layer, before, deck), () => vjClipLauncher.setLayerAutopilot(layer, value, deck));
      return ok({ deck, layer, autopilot: value ?? null });
    }

    case 'set_transition': {
      const deck = deckOf(input.deck);
      const layer = Number(input.layer);
      if (!deck) return fail('deck must be A or B');
      if (!Number.isInteger(layer) || layer < 0 || layer >= s.numLayers) return fail(`layer must be 0..${s.numLayers - 1}`);
      if (input.style !== undefined && input.style !== null && !TRANSITIONS.includes(input.style as never)) return fail(`style must be one of ${TRANSITIONS.join(', ')}`);
      if (input.duration !== undefined && input.duration !== null) { const e = inRange('duration', input.duration, 0, 30); if (e) return fail(e); }
      const st = layerStates(deck)[layer];
      const before = { duration: st?.transitionDuration ?? null, style: st?.transitionStyle ?? null };
      const next = { ...(input.duration !== undefined ? { duration: input.duration as number | null } : {}), ...(input.style !== undefined ? { style: input.style as never } : {}) };
      vjClipLauncher.setLayerTransition(layer, next, deck);
      journal(`transition ${deck}${layer + 1}`, () => vjClipLauncher.setLayerTransition(layer, before as never, deck), () => vjClipLauncher.setLayerTransition(layer, next, deck));
      return ok({ deck, layer, ...next });
    }

    case 'set_quantization': {
      if (!QUANTIZATION.includes(input.grid as never)) return fail(`grid must be one of ${QUANTIZATION.join(', ')}`);
      const before = s.quantization;
      vjClipLauncher.setQuantization(input.grid as never);
      journal('quantization', () => vjClipLauncher.setQuantization(before), () => vjClipLauncher.setQuantization(input.grid as never));
      return ok({ quantization: input.grid });
    }

    case 'set_crossfader': {
      if (input.value !== undefined) { const e = inRange('value', input.value, 0, 1); if (e) return fail(e); }
      if (input.transition !== undefined && !TRANSITIONS.includes(input.transition as never)) return fail(`transition must be one of ${TRANSITIONS.join(', ')}`);
      const before = { enabled: s.crossfaderEnabled, value: s.crossfaderValue, transition: s.crossfaderTransition };
      const apply = (v: { enabled?: unknown; value?: unknown; transition?: unknown }) => {
        if (typeof v.enabled === 'boolean') vjClipLauncher.setCrossfaderEnabled(v.enabled);
        if (finite(v.value)) vjClipLauncher.setCrossfaderValue(v.value);
        if (typeof v.transition === 'string') vjClipLauncher.setCrossfaderTransition(v.transition as never);
      };
      const next = { enabled: input.enabled, value: input.value, transition: input.transition };
      apply(next);
      journal('crossfader', () => apply(before), () => apply(next));
      const after = get(vjClipLauncher);
      return ok({ enabled: after.crossfaderEnabled, value: after.crossfaderValue, transition: after.crossfaderTransition });
    }

    case 'trigger_clip': {
      const at = cell(input);
      if (typeof at === 'string') return fail(at);
      if (!grid(at.deck)[at.layer]?.[at.column]) return fail('That cell is empty.');
      vjClipLauncher.triggerClip(at.layer, at.column, at.deck);
      return ok({ ...at, triggered: true, quantization: s.quantization });
    }

    case 'trigger_column': {
      const deck = deckOf(input.deck);
      const column = Number(input.column);
      if (!deck) return fail('deck must be A or B');
      if (!Number.isInteger(column) || column < 0 || column >= s.numColumns) return fail(`column must be 0..${s.numColumns - 1}`);
      vjClipLauncher.triggerColumn(column, deck);
      return ok({ deck, column, triggered: true });
    }

    case 'stop_all':
      vjClipLauncher.stopAll();
      return ok({ stopped: true });

    default:
      return fail('action must be list, set_clip, clear_clip, add_column, remove_column, add_layer, remove_layer, set_autopilot, set_transition, set_quantization, set_crossfader, trigger_clip, trigger_column or stop_all.');
  }
}

export function isVjTool(name: string): boolean {
  return (VJ_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeVjTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  return name === 'edit_vj_deck' ? editDeck(input) : fail(`Unknown tool: ${name}`);
}

export function vjSchema(): Record<string, unknown> {
  return {
    note: 'Decks A and B share the grid size. Cells are [layer][column], 0-based. Edits undo with history_action scope "journal".',
    sources: {
      layer: '{ kind: layer, layerId } copies a mapping layer you built (any content: Specter, Interactive, Lines, Text …)',
      shader: '{ kind: shader, ref (ISF file or library:<id>), params? }',
      media: '{ kind: media, ref (list_media_library id) }',
      gpu: '{ kind: gpu | specter, ref, params? }',
      'map-blocks': '{ kind: map-blocks, look (a look id or a saved preset id or name: list_media_library kind=map-blocks), params? (Map Blocks settings: get_schema("map-blocks")) }. The clip keeps its own copy of the wall; a map-blocks layer as { kind: layer } snapshots that layer.',
    },
    transitions: TRANSITIONS,
    quantization: QUANTIZATION,
    autopilot: { target: AUTOPILOT_TARGETS, unit: ['loops', 'beats'], count: '1..256', column: 'for target column' },
    structural: 'set_clip, clear_clip and adding or removing columns and layers are refused while live with the lock on; triggers, autopilot, transitions, quantization and the crossfader are live operation.',
  };
}
