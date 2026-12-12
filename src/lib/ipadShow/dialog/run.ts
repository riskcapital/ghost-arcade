/**
 * Export for iPad, the dialog's two jobs:
 *
 * - `planExport`: the exporter core's plan (D1/D2) for the options, the "Before you export"
 *   model (D7) and the footer estimate. Pure apart from painting masks; run on every option
 *   change.
 * - `runExport`: the steps between the plan and the file. Pre-renders (D4, when the build has
 *   them), the music mixed in main, painted masks written to main's temp folder, then the
 *   package writer (D5, `ipad_export_start`), which converts the media (D3) and packs. Files
 *   made for the export are removed from the temp folder afterwards; a cancelled export leaves
 *   no package.
 */
import { invoke, onElectronEvent } from '../../bridge';
import type { IpadReportItem, IpadShow } from '../ipadShowSchema';
import { applyConvertedMedia, applyPrerenderResults, buildIpadExportPlan, type ConvertedMedia, type PrerenderedMedia } from '../export/plan';
import { toPackagePlan, type PackagePlan } from '../export/packagePlan';
import { readShowDoc } from '../export/doc';
import { canonical } from '../export/ids';
import { buildPreflight, webgl1ShaderCompiler, type PreflightModel } from '../export/preflight';
import { addShaderFallbacks } from '../export/fallbacks';
import type { IpadExportMediaItem, IpadExportOptions, IpadExportPlan, IpadExportTier } from '../export/types';
import { showMuxTracks } from '../../show/showAudioExport';
import { estimateExport, type ExportEstimate } from './estimate';
import type { IpadExportSource } from './inputs';
import type { PreflightInput } from '../export/preflight';
import { createPaintMaskCollector, type PaintMaskCollector } from './paintMask';
import { prerenderer } from './prerender';

export interface DialogOptions {
  tier: IpadExportTier;
  /** undefined = the default Screen; null = the whole canvas. */
  sliceId: string | null | undefined;
  include: { show: boolean; timeline: boolean; presets: boolean; cues: boolean };
  prerender: 'video' | 'leave';
  fps: 30 | 60;
}

export interface PlannedExport {
  plan: IpadExportPlan;
  preflight: PreflightModel;
  estimate: ExportEstimate;
  masks: PaintMaskCollector;
  options: DialogOptions;
}

export function coreOptions(o: DialogOptions): IpadExportOptions {
  return { tier: o.tier, sliceId: o.sliceId, include: { ...o.include }, prerender: o.prerender, fps: o.fps };
}

/** What the report reads from the app (effect defaults and names, the shader compiler). */
export type PreflightHelpers = Pick<PreflightInput, 'compiler' | 'effectDefaults' | 'effectLabel'>;

export function planExport(source: IpadExportSource, options: DialogOptions, screens: number, masks = createPaintMaskCollector(), helpers: PreflightHelpers = {}): PlannedExport {
  const core = buildIpadExportPlan({ ...source.input, rasterizePaintMask: masks.rasterize }, coreOptions(options));
  const preflight = buildPreflight({
    plan: core,
    project: source.input.exported.project,
    options: { tier: options.tier, prerender: options.prerender, screens },
    compiler: helpers.compiler === undefined ? webgl1ShaderCompiler() : helpers.compiler,
    ...(helpers.effectDefaults ? { effectDefaults: helpers.effectDefaults } : {}),
    ...(helpers.effectLabel ? { effectLabel: helpers.effectLabel } : {}),
  });
  // Shaders the iPad may not draw get a pre-rendered fallback video (when pre-rendering is on).
  const canPrerender = options.prerender === 'video' && !!prerenderer();
  const plan = canPrerender && preflight.fallbacks.length ? addShaderFallbacks(core, preflight.fallbacks) : core;
  const estimate = estimateExport(plan, { tier: options.tier, fps: options.fps, prerender: canPrerender });
  return { plan, preflight, estimate, masks, options };
}

// ── Exporting ──────────────────────────────────────────────────────────────

export type ExportStep =
  | { phase: 'prerendering'; item: string; done: number; total: number }
  | { phase: 'music'; item: string }
  | { phase: 'converting'; item: string | null; done: number; total: number }
  | { phase: 'packing'; done: number; total: number };

export interface ExportResult {
  outputPath: string;
  bytes: number;
  files: number;
  report: IpadReportItem[];
  seconds: number;
}

/** The media conversion spec for one item the package converts (ipad-export-media.cjs). */
export function conversionJob(item: IpadExportMediaItem, target: { tier: IpadExportTier; fps: 30 | 60 }): Record<string, unknown> | undefined {
  if (item.action !== 'convert-video' && item.action !== 'convert-image') return undefined;
  const longEdge = Math.round(Math.max(item.need.width, item.need.height));
  const video = /\.mp4$/i.test(item.file ?? '');
  const playback = video && (item.trim || item.playbackMode || item.rate !== undefined)
    ? { trimStart: item.trim?.start ?? 0, trimEnd: item.trim?.end ?? 1, mode: item.playbackMode ?? 'loop', rate: item.rate ?? 1 }
    : undefined;
  return { kind: video ? 'video' : 'image', ...(longEdge > 0 ? { need: { longEdge } } : {}), target, ...(playback ? { playback } : {}) };
}

/**
 * Where a project file is, as main's package writer finds it (`mediaEntries()`: a location the
 * project data holds). The core names a library item by its id, which main does not know, so the
 * file's own location goes first.
 */
export function projectLocation(item: IpadExportMediaItem | undefined, fallback: string): string {
  const s = item?.source;
  return s?.assetRef?.originalPath || (s?.src && !s.src.startsWith('blob:') ? s.src : '') || s?.assetRef?.projectPath || fallback;
}

/** The show without the files that were not made: media dropped, music lines removed. */
export function withoutMissing(show: IpadShow, packaged: ReadonlySet<string>, converted: readonly ConvertedMedia[], failedMedia: readonly string[]): IpadShow {
  const patched = applyConvertedMedia(show, converted, failedMedia);
  return canonical({
    ...patched,
    programs: patched.programs.map((p) => ({ ...p, audio: (p.audio ?? []).filter((a) => packaged.has(a.file)) })),
  });
}

export interface RunCallbacks {
  onStep: (step: ExportStep) => void;
  signal: AbortSignal;
}

class Cancelled extends Error {
  constructor() { super('Export cancelled'); }
}

/** Export the planned show. Resolves null when it was cancelled (or the save dialog was). */
export async function runExport(
  planned: PlannedExport,
  source: IpadExportSource,
  ctx: { projectPath: string | null; name: string },
  cb: RunCallbacks,
): Promise<ExportResult | null> {
  const began = Date.now();
  const { plan, preflight, options } = planned;
  const target = { tier: options.tier, fps: options.fps };
  const temps: string[] = [];
  const temp: Record<string, string> = {};
  const jobs: Record<string, Record<string, unknown>> = {};
  const converted: ConvertedMedia[] = [];
  const rendered: PrerenderedMedia[] = [];
  const failed: string[] = [];
  const check = () => { if (cb.signal.aborted) throw new Cancelled(); };
  const stopProgress = onElectronEvent('ipad-export-progress', (p: { phase: 'converting' | 'packing'; done: number; total: number; item: string | null }) => {
    if (p.phase === 'packing') cb.onStep({ phase: 'packing', done: p.done, total: p.total });
    else cb.onStep({ phase: 'converting', item: p.item, done: p.done, total: p.total });
  });
  try {
    // 1. Pre-renders, one at a time.
    const pre = prerenderer();
    for (const item of plan.media.filter((m) => m.action === 'prerender')) {
      check();
      if (!pre || options.prerender !== 'video') { failed.push(item.id); continue; }
      try {
        const made = await pre.layer(item, target, {
          signal: cb.signal,
          onProgress: (s) => cb.onStep({ phase: 'prerendering', item: s.item || item.name, done: s.done, total: s.total }),
        });
        temps.push(made.tempName);
        temp[item.id] = made.tempName;
        jobs[item.id] = made.job;
        rendered.push({ id: item.id, ...made.rendered });
      } catch (error) {
        if (cb.signal.aborted) throw new Cancelled();
        console.warn(`[iPad export] ${item.name} could not be pre-rendered:`, error);
        failed.push(item.id);
      }
    }

    // 2. The music of each program, mixed in main.
    for (const item of plan.media.filter((m) => m.action === 'soundtrack' && m.soundtrack)) {
      check();
      cb.onStep({ phase: 'music', item: item.name });
      const doc = readShowDoc(source.input.showTimeline, item.soundtrack!.doc);
      const tracks = doc ? showMuxTracks(doc.audioTracks) : [];
      if (!tracks.length) continue;
      try {
        const made = await invoke<{ tempName: string | null }>('ipad_export_soundtrack', { json: source.json, projectPath: ctx.projectPath, tracks, duration: item.soundtrack!.duration });
        if (made?.tempName) { temps.push(made.tempName); temp[item.id] = made.tempName; }
      } catch (error) {
        console.warn('[iPad export] the music could not be mixed:', error);
      }
    }

    // 3. Painted masks, into main's temp folder.
    const maskMedia: PackagePlan['media'] = [];
    for (const [path, png] of planned.masks.files) {
      check();
      if (!JSON.stringify(plan.show).includes(`"${path}"`)) continue;
      const made = await invoke<{ tempName: string }>('ipad_export_temp_write', { kind: 'mask', data: png });
      temps.push(made.tempName);
      maskMedia.push({ path, name: 'Painted mask', source: { temp: made.tempName } });
    }
    check();

    // 4. The package: main converts, hashes and packs.
    const pkg = toPackagePlan({ ...plan, report: preflight.report }, {
      temp,
      jobFor: (item) => jobs[item.id] ?? conversionJob(item, target),
    });
    pkg.media = pkg.media.map((m) => ('project' in m.source ? { ...m, source: { project: projectLocation(plan.media.find((w) => w.file === m.path), m.source.project) } } : m));
    pkg.media.push(...maskMedia);
    const packaged = new Set(pkg.media.map((m) => m.path));
    pkg.show = withoutMissing(rendered.length ? applyPrerenderResults(plan.show, rendered) : plan.show, packaged, converted, failed);
    const answer = await invoke<{ canceled?: boolean; outputPath: string; bytes: number; files: number; report: IpadReportItem[] }>('ipad_export_start', {
      plan: pkg, json: source.json, projectPath: ctx.projectPath, name: ctx.name,
    });
    if (!answer || answer.canceled) return null;
    return { outputPath: answer.outputPath, bytes: answer.bytes, files: answer.files, report: answer.report ?? [], seconds: (Date.now() - began) / 1000 };
  } catch (error) {
    if (error instanceof Cancelled || cb.signal.aborted) return null;
    throw error;
  } finally {
    stopProgress?.();
    const pre = prerenderer();
    const prerenders = temps.filter((n) => n.startsWith('prerender-'));
    const own = temps.filter((n) => !n.startsWith('prerender-'));
    if (own.length) await invoke('ipad_export_temp_discard', { names: own }).catch(() => {});
    for (const name of prerenders) await pre?.discard(name).catch(() => {});
  }
}

/** Ask main to stop an export that is converting or packing. */
export function cancelPackage(): Promise<unknown> {
  return invoke('ipad_export_cancel').catch(() => null);
}

