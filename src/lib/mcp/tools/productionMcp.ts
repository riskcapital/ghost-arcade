import { get } from 'svelte/store';
import { offlineRender } from '../../recording/offlineRender';
import { isRunning } from '../../recording/renderFlow';
import { getNativeRendererCapabilities } from '../../api/native-renderer';
import { snapshots } from '../../stores/snapshots';
import { showPads, writeShowPad, deleteShowPad, openShowPad, showPadOpen } from '../../showpad/showPadStore';
import { SHOW_PAD_KINDS, SHOW_PAD_COLORS } from '../../showpad/showPad';
import { journal } from '../mcpJournal';
import { projectInfo, saveProject } from '../mcpProject';
import type { McpToolResult } from '../mcpTools';
import { fail, inRange, isObj, layerById, ok, oneStep } from './common';

/**
 * Production tools for AI clients: offline renders and Perfect Loops with
 * status polling, the project file and its snapshot slots, and Show Pads.
 *
 * Renders write to the app's own render folder (no path from the agent),
 * with no save dialog. A project is saved only where the person already
 * saved it.
 */

export const PRODUCTION_TOOL_NAMES = ['export_video', 'manage_project', 'write_show_pad'] as const;

const CODECS = ['h264', 'prores_hq', 'prores_4444', 'hap', 'hap_alpha'] as const;
const FPS = [24, 25, 30, 50, 60] as const;

function renderStatus() {
  const s = get(offlineRender);
  const f = s.flow;
  return {
    state: f.kind,
    ...(f.kind === 'rendering' ? { frame: f.frame, total: f.total, progress: f.total ? Math.round((f.frame / f.total) * 100) / 100 : 0 } : {}),
    ...(f.kind === 'encoding' ? { progress: f.progress } : {}),
    ...(f.kind === 'error' ? { error: f.message } : {}),
    ...(f.kind === 'done' ? { outputPath: s.lastOutputPath, name: s.lastOutputName, frames: s.lastFrames, seconds: Math.round(s.lastElapsedMs / 100) / 10, audio: s.lastOutputAudioNote } : {}),
  };
}

async function exportVideo(input: Record<string, unknown>): Promise<McpToolResult> {
  const action = String(input.action ?? '');
  if (action === 'status') return ok(renderStatus());
  if (action === 'cancel') {
    if (!isRunning(get(offlineRender).flow)) return fail('No render is running.');
    offlineRender.cancel();
    return ok({ cancelling: true });
  }
  if (action !== 'start') return fail('action must be start, status or cancel.');
  if (isRunning(get(offlineRender).flow)) return fail('A render is already running: poll status, or cancel it.');

  const errors: string[] = [];
  const duration = input.durationSeconds ?? 8;
  { const e = inRange('durationSeconds', duration, 0.5, 600); if (e) errors.push(e); }
  const fps = input.fps ?? 30;
  if (!FPS.includes(fps as never)) errors.push(`fps must be one of ${FPS.join(', ')}`);
  const width = input.width ?? 1920;
  const height = input.height ?? 1080;
  for (const [k, v, max] of [['width', width, 7680], ['height', height, 4320]] as const) {
    if (!Number.isInteger(v) || (v as number) < 64 || (v as number) > max || (v as number) % 2) errors.push(`${k} must be an even whole number 64..${max}`);
  }
  const codec = input.codec ?? 'h264';
  if (!CODECS.includes(codec as never)) errors.push(`codec must be one of ${CODECS.join(', ')}`);
  const loop = input.loop ?? null;
  if (loop !== null && loop !== 'exact' && loop !== 'blended') errors.push('loop must be exact, blended or null');
  if (input.soloLayerId !== undefined && !layerById(input.soloLayerId)) errors.push('soloLayerId is not a layer');
  if (input.startSeconds !== undefined) { const e = inRange('startSeconds', input.startSeconds, 0, 6 * 3600); if (e) errors.push(e); }
  const filename = typeof input.filename === 'string' && /^[\w .-]{1,60}$/.test(input.filename) ? input.filename : `agent-render-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
  if (errors.length) return fail('The render did not start.', errors);

  const caps = await getNativeRendererCapabilities().catch(() => null) as { features?: Record<string, boolean>; implemented_methods?: string[] } | null;
  const native = !!caps?.features?.frame_snapshot_export && !!caps?.features?.native_frame_sequence_export && !!caps?.implemented_methods?.includes('export_frame_snapshot');
  const started = offlineRender.start({
    durationSeconds: duration as number, fps: fps as number, width: width as number, height: height as number,
    filename, outputMode: 'mp4', quality: 'high', captureBackend: native ? 'native' : 'webgl',
    codec: codec as never,
    ...(loop ? { loop: { mode: loop as 'exact' | 'blended' } } : {}),
    ...(typeof input.soloLayerId === 'string' ? { soloLayerId: input.soloLayerId } : {}),
    ...(typeof input.startSeconds === 'number' ? { startSeconds: input.startSeconds } : {}),
  }, { promptSave: false });
  // start() resolves when the render ends; answer at once and let the agent poll.
  void started.catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  const st = renderStatus();
  if (st.state === 'error') return fail(`The render did not start: ${st.error}`);
  return ok({ started: true, ...st, poll: 'export_video action status until state is done, then outputPath is the file.' });
}

async function manageProject(input: Record<string, unknown>): Promise<McpToolResult> {
  const action = String(input.action ?? '');
  const slots = () => get(snapshots).snapshots;
  const index = Number(input.slot) - 1;
  const validSlot = Number.isInteger(index) && index >= 0 && index < slots().length;
  switch (action) {
    case 'info': {
      const info = projectInfo();
      return info ? ok(info) : fail('Project info is not available right now.');
    }
    case 'save': {
      const res = await saveProject();
      return res.ok ? ok({ saved: res.path }) : fail(res.reason ?? 'The project was not saved.');
    }
    case 'list_snapshots':
      return ok({ snapshots: slots().map((s) => ({ slot: s.slot, name: s.name, saved: !!s.capturedAt })) });
    case 'save_snapshot': {
      if (!validSlot) return fail(`slot must be 1..${slots().length}`);
      const before = slots()[index];
      if (before.capturedAt && input.overwrite !== true) return fail(`Snapshot ${index + 1} is in use. Pass overwrite: true to replace it (that cannot be undone).`);
      const name = typeof input.name === 'string' ? input.name.slice(0, 40) : undefined;
      snapshots.save(index, name);
      if (!before.capturedAt) journal(`snapshot ${index + 1}`, () => snapshots.clear(index), () => snapshots.save(index, name));
      return ok({ slot: index + 1, saved: true });
    }
    case 'recall_snapshot':
      if (!validSlot || !slots()[index].capturedAt) return fail('slot must be a saved snapshot (list_snapshots).');
      snapshots.recall(index);
      return ok({ recalled: index + 1 });
    default:
      return fail('action must be info, save, list_snapshots, save_snapshot or recall_snapshot.');
  }
}

function showPad(input: Record<string, unknown>): McpToolResult {
  const action = String(input.action ?? '');
  switch (action) {
    case 'list':
      return ok({ pads: get(showPads).map((p) => ({ id: p.id, name: p.name, columns: p.columns, rows: p.rows, items: p.items.length, songId: p.songId })), open: get(showPadOpen) });
    case 'write': {
      if (!isObj(input.pad)) return fail('pad is the layout: { id?, name, columns ≤16, rows ≤12, songId?, items: [{ kind, x, y, w, h, label, color, path | pathX/pathY | source | signal }] }. See get_schema("show-pad").');
      let res: { id: string; problems: string[] } = { id: '', problems: [] };
      oneStep(() => { res = writeShowPad(input.pad); });
      return ok({ padId: res.id, ...(res.problems.length ? { fixed: res.problems } : {}) });
    }
    case 'delete': {
      if (!get(showPads).some((p) => p.id === input.padId)) return fail('Unknown padId (action list).');
      oneStep(() => deleteShowPad(String(input.padId)));
      return ok({ deleted: input.padId });
    }
    case 'open': {
      const id = openShowPad(typeof input.songId === 'string' ? input.songId : null);
      return ok({ open: id });
    }
    default:
      return fail('action must be list, write, delete or open.');
  }
}

export function isProductionTool(name: string): boolean {
  return (PRODUCTION_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeProductionTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  switch (name) {
    case 'export_video': return exportVideo(input);
    case 'manage_project': return manageProject(input);
    case 'write_show_pad': return showPad(input);
    default: return fail(`Unknown tool: ${name}`);
  }
}

export function showPadSchema(): Record<string, unknown> {
  return {
    layout: '{ id?, name, columns 1..16, rows 1..12, songId: string|null, items }',
    kinds: SHOW_PAD_KINDS,
    colors: SHOW_PAD_COLORS,
    item: '{ kind, x, y, w, h (grid cells), label, color }; button/pad/fader/knob: path (a control path, list_controls); xy: pathX, pathY; section-bar: source song|live-scenes; meter: signal (audio:, onset:, stem:, cv:, sensor:, data:, lfo:, pencil:)',
    fixes: 'Out-of-range items are fixed or dropped and listed under fixed.',
  };
}
