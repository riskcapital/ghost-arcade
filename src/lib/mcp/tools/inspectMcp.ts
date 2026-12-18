import { get } from 'svelte/store';
import {
  getNativeRendererApparitionSimFrame, getNativeRendererFrameSnapshot, getNativeRendererOutputSharedTextureSnapshot,
} from '../../api/native-renderer';
import { mediaLibrary } from '../../stores/media';
import { mapBlocksPresets } from '../../stores/mapBlocksPresets';
import { apparitionSystems } from '../../apparition/registry';
import { MAP_BLOCKS_LOOKS } from '../../forge/mapBlocks';
import { PICKER_GPU_SHADER_CATALOG } from '../../renderer/gpuShaderCatalog';
import { frameDelta, renderAndJudge } from '../../apparition/studio/judgeRender';
import { heldCoreAudio, heldSignals, normalizeAudio, type SyntheticAudio } from '../../apparition/studio/syntheticAudio';
import { agentMayCast } from '../agentSurface';
import { runHistory, historyStatus } from '../mcpHistory';
import { lastAgentBatchSteps, undoLastAgentBatch } from '../mcpAudit';
import type { McpToolResult } from '../mcpTools';
import { draftScene } from './apparitionMcp';
import { libraryItems } from './codeMcp';
import { audioLabHistoryAction } from './audioLabMcp';
import { journalStatus, journalStep } from '../mcpJournal';
import { isfManifest } from './layersMcp';
import { UNKNOWN_LAYER, fail, layerById, ok } from './common';

/**
 * Seeing and stepping back: frames of any target, the undo history, and the
 * library of everything that can go on a layer.
 */

export const INSPECT_TOOL_NAMES = ['get_preview_frame', 'history_action', 'list_media_library'] as const;

// ── Frames ──────────────────────────────────────────────────────────────

const frame = (caption: string, imageBase64: string): McpToolResult => ({ imageBase64, text: caption });

function clampWidth(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(1920, Math.max(64, Math.round(n))) : 1024;
}

/** Raw core pixels (BGRA unless the snapshot says otherwise) as a PNG no wider than maxWidth. */
export function pixelsToPng(snapshot: { width: number; height: number; rgba_b64: string; bytes_per_row?: number; format?: string; storage_format?: string }, maxWidth: number): string | null {
  if (typeof document === 'undefined') return null;
  const { width, height } = snapshot;
  const raw = atob(snapshot.rgba_b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  const stride = snapshot.bytes_per_row || width * 4;
  const fmt = String(snapshot.storage_format ?? snapshot.format ?? 'bgra').toLowerCase();
  const bgra = !fmt || fmt.includes('bgra');
  const full = document.createElement('canvas');
  full.width = width;
  full.height = height;
  const g = full.getContext('2d');
  if (!g) return null;
  const img = g.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const s = y * stride + x * 4;
      const d = (y * width + x) * 4;
      img.data[d] = bytes[bgra ? s + 2 : s];
      img.data[d + 1] = bytes[s + 1];
      img.data[d + 2] = bytes[bgra ? s : s + 2];
      img.data[d + 3] = bytes[s + 3];
    }
  }
  g.putImageData(img, 0, 0);
  return scaled(full, maxWidth);
}

function scaled(source: HTMLCanvasElement | HTMLImageElement, maxWidth: number): string {
  const w = source.width;
  const h = source.height;
  const k = w > maxWidth ? maxWidth / w : 1;
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(w * k));
  out.height = Math.max(1, Math.round(h * k));
  out.getContext('2d')!.drawImage(source, 0, 0, out.width, out.height);
  return out.toDataURL('image/png').split(',')[1];
}

async function jpegToPng(b64: string, maxWidth: number): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const img = new Image();
  img.src = 'data:image/jpeg;base64,' + b64;
  await img.decode();
  return scaled(img, maxWidth);
}

/** Two preview frames side by side, as one PNG. */
async function sideBySide(a: string, b: string, maxWidth: number): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const load = async (x: string) => {
    const img = new Image();
    img.src = 'data:image/jpeg;base64,' + x;
    await img.decode();
    return img;
  };
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const c = document.createElement('canvas');
  c.width = ia.width + ib.width + 8;
  c.height = Math.max(ia.height, ib.height);
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(ia, 0, 0);
  g.drawImage(ib, ia.width + 8, 0);
  return scaled(c, maxWidth);
}

/** The core may answer a readback on a later frame: ask a few times within a budget. */
async function snapshotWithRetry(options: { layer_id?: string; max_dim: number }, budgetMs = 4000) {
  const deadline = performance.now() + budgetMs;
  while (performance.now() < deadline) {
    const left = deadline - performance.now();
    const s = await Promise.race([
      getNativeRendererFrameSnapshot(true, options).catch(() => null) as Promise<any>,
      new Promise<null>((r) => setTimeout(() => r(null), left)),
    ]);
    if (s?.rgba_b64 && s.width > 0 && s.height > 0) return s;
    await new Promise((r) => setTimeout(r, 120));
  }
  return null;
}

async function previewFrame(input: Record<string, unknown>): Promise<McpToolResult> {
  const target = String(input.target ?? 'program');
  const maxWidth = clampWidth(input.maxWidth);

  if (target === 'layer') {
    const layer = layerById(input.layerId);
    if (!layer) return fail(UNKNOWN_LAYER);
    const s = await snapshotWithRetry({ layer_id: layer.id, max_dim: maxWidth });
    if (!s) return fail('The render core gave no frame for this layer (is the native output running, and does the layer have content?).');
    const png = pixelsToPng(s, maxWidth);
    return png ? frame(`Layer "${layer.name}", ${s.width}x${s.height} as the core draws it on its own.`, png) : fail('Could not encode the frame.');
  }

  if (target === 'studio') {
    // A held moment of music: the draft's signals and the preview's bands follow it.
    const audioIn = input.audio && typeof input.audio === 'object' ? (input.audio as Record<string, unknown>) : null;
    const held = audioIn ? normalizeAudio(audioIn) : null;
    const render = async (a: SyntheticAudio | null) => {
      const draft = draftScene(a ? (b) => (b.manifest.signals?.length ? heldSignals(b.manifest.signals, a) : null) : undefined);
      if (draft.error) return { error: draft.error } as const;
      const verdict = await renderAndJudge(draft.scene, () => false, { settle: 1200, gap: 250, limit: 15000, ...(a ? { audio: heldCoreAudio(a) } : {}) }).catch(() => null);
      const slots = draft.bundle?.manifest.signals;
      const readouts = a && slots?.length ? Array.from(heldSignals(slots, a).slice(0, Math.min(32, slots.length)), (v) => Math.round(v * 1000) / 1000) : undefined;
      return { verdict, readouts } as const;
    };
    if (held && audioIn?.compareQuiet === true) {
      const quiet = await render(normalizeAudio({ t: held.t, beatPhase: held.beatPhase }));
      if ('error' in quiet) return fail(quiet.error!);
      const hit = await render(held);
      if ('error' in hit) return fail(hit.error!);
      if (!quiet.verdict || !hit.verdict) return fail('The render core gave no preview of the draft (is the native output running?).');
      const delta = await frameDelta(quiet.verdict.jpeg, hit.verdict.jpeg);
      const png = await sideBySide(quiet.verdict.jpeg, hit.verdict.jpeg, maxWidth);
      if (!png) return fail('Could not encode the frames.');
      const strip = (v: Record<string, unknown>) => {
        const { jpeg: _j, ...rest } = v;
        return rest;
      };
      return frame(JSON.stringify({
        frame: 'Left: quiet. Right: the given moment of music. Studio draft, private preview session (not on program).',
        audio: held, motion: delta, quiet: strip(quiet.verdict as unknown as Record<string, unknown>), hit: strip(hit.verdict as unknown as Record<string, unknown>),
        signals: { quiet: quiet.readouts, hit: hit.readouts },
        reacts: delta.meanDelta >= 2 || delta.changed >= 0.02,
      }), png);
    }
    const r = await render(held);
    if ('error' in r) return fail(r.error!);
    const verdict = r.verdict;
    if (!verdict) return fail('The render core gave no preview of the draft (is the native output running?).');
    const png = await jpegToPng(verdict.jpeg, maxWidth);
    if (!png) return fail('Could not encode the frame.');
    const { jpeg: _j, ...judged } = verdict as unknown as Record<string, unknown>;
    return frame(JSON.stringify({ frame: 'Studio draft, private preview session (not on program).', judged, ...(held ? { audio: held, signals: r.readouts } : {}) }), png);
  }

  if (target === 'sim') {
    const kind = input.sim === 'stage' ? 'stage' : 'map';
    const width = Math.min(maxWidth, 1280);
    const s = await getNativeRendererApparitionSimFrame({ kind, width, height: Math.round(width * 9 / 16), jpeg_quality: 85 }).catch(() => null);
    if (!s?.jpeg_b64) return fail(`The ${kind === 'map' ? 'Map' : 'Stage'} Sim gave no frame (is the native output running?).`);
    const png = await jpegToPng(s.jpeg_b64, maxWidth);
    return png ? frame(`${kind === 'map' ? 'Map' : 'Stage'} Sim view.`, png) : fail('Could not encode the frame.');
  }

  if (target !== 'program') return fail('target must be program, layer, studio or sim.');
  const s = await snapshotWithRetry({ max_dim: maxWidth }, 3000);
  if (s) {
    const png = pixelsToPng(s, maxWidth);
    if (png) return frame(`Program, ${s.width}x${s.height}.`, png);
  }
  const out = await getNativeRendererOutputSharedTextureSnapshot({ include_pixels: true }).catch(() => null) as any;
  if (out?.rgba_b64) {
    const png = pixelsToPng(out, maxWidth);
    if (png) return frame(`Output, ${out.width}x${out.height}.`, png);
  }
  return fail('The render core gave no program frame (is the native output running?).');
}

// ── history_action ──────────────────────────────────────────────────────

async function historyAction(input: Record<string, unknown>): Promise<McpToolResult> {
  const action = String(input.action ?? '');
  if (input.scope === 'journal') {
    if (action === 'status') return ok({ scope: 'journal', ...journalStatus() });
    if (action !== 'undo' && action !== 'redo') return fail('The agent journal takes undo, redo or status.');
    const res = journalStep(action);
    return res.ok ? ok({ scope: 'journal', [action === 'undo' ? 'undone' : 'redone']: res.label, ...journalStatus() }) : fail(res.reason ?? `Could not ${action}.`);
  }
  if (input.scope === 'audio-lab') {
    if (action !== 'undo' && action !== 'redo' && action !== 'status') return fail('Audio Lab history takes undo, redo or status.');
    return audioLabHistoryAction(action);
  }
  if (action === 'status') return ok({ ...historyStatus(), lastAgentBatchSteps: lastAgentBatchSteps().length });
  if (action === 'undo' || action === 'redo') {
    const res = runHistory(action);
    return res.ok ? ok({ [action === 'undo' ? 'undone' : 'redone']: 1, ...historyStatus() }) : fail(res.reason ?? `Could not ${action}.`);
  }
  if (action === 'undo_agent_batch') {
    const res = undoLastAgentBatch();
    return res.undone > 0 ? ok({ undone: res.undone, ...historyStatus() }) : fail(res.reason ?? 'Nothing was undone.');
  }
  return fail('action must be undo, redo, status or undo_agent_batch.');
}

// ── list_media_library ──────────────────────────────────────────────────

interface Item { kind: string; ref: string; name: string; category?: string; tags?: string[]; description?: string }

async function listMedia(input: Record<string, unknown>): Promise<McpToolResult> {
  const kind = String(input.kind ?? 'all');
  const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
  const limit = Math.min(500, Math.max(1, Number(input.limit) || 100));
  const want = (k: string) => kind === 'all' || kind === k;
  const items: Item[] = [];

  if (want('video') || want('image')) {
    for (const m of get(mediaLibrary)) if (want(m.type)) items.push({ kind: m.type, ref: m.id, name: m.name });
  }
  if (want('shader')) {
    for (const s of libraryItems('shader-isf')) items.push({ kind: 'shader', ref: `library:${s.id}`, name: s.name, category: 'My library', tags: s.tags, description: s.description });
    for (const s of await isfManifest()) if (agentMayCast(s.file)) items.push({ kind: 'shader', ref: s.file, name: s.file.replace(/\.fs$/i, ''), category: s.category, tags: s.tags });
  }
  if (want('threejs')) for (const s of libraryItems('threejs')) items.push({ kind: 'threejs', ref: `library:${s.id}`, name: s.name, description: s.description });
  if (want('p5')) for (const s of libraryItems('p5js')) items.push({ kind: 'p5', ref: `library:${s.id}`, name: s.name, description: s.description });
  if (want('specter')) {
    for (const s of get(apparitionSystems)) {
      const m = s.bundle?.manifest;
      items.push({ kind: 'specter', ref: s.id, name: m?.label ?? s.id, category: m?.category, tags: m?.tags, description: m?.description, ...(s.graph ? {} : {}) });
    }
  }
  if (want('map-blocks')) {
    for (const l of MAP_BLOCKS_LOOKS) items.push({ kind: 'map-blocks', ref: l.id, name: l.label, category: l.category, tags: [l.tag] });
    for (const p of get(mapBlocksPresets)) items.push({ kind: 'map-blocks', ref: p.id, name: p.name, category: 'My presets', tags: [p.tag] });
  }
  if (want('gpu')) for (const d of PICKER_GPU_SHADER_CATALOG) items.push({ kind: 'gpu', ref: d.id, name: d.label, category: d.category, description: d.description });

  const hits = query
    ? items.filter((i) => [i.name, i.category, i.ref, ...(i.tags ?? [])].some((t) => typeof t === 'string' && t.toLowerCase().includes(query)))
    : items;
  return ok({
    total: hits.length,
    items: hits.slice(0, limit).map((i) => ({ ...i, description: i.description?.slice(0, 160) })),
    ...(hits.length > limit ? { more: hits.length - limit } : {}),
    note: 'Pass ref to set_layer_source with the matching kind. Media is placed by its library id; the person imports files.',
  });
}

export function isInspectTool(name: string): boolean {
  return (INSPECT_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeInspectTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  switch (name) {
    case 'get_preview_frame': return previewFrame(input);
    case 'history_action': return historyAction(input);
    case 'list_media_library': return listMedia(input);
    default: return fail(`Unknown tool: ${name}`);
  }
}
