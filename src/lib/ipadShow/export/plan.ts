/**
 * Export for iPad, the core's one entry point: the open project in, the plan out (types.ts
 * documents the plan's shape). Pure and deterministic: the same project and options give the
 * same plan, with stable ids and the package's sorted-key JSON (`canonical`).
 */
import { IPAD_SHOW_MINOR, IPAD_SHOW_VERSION, type IpadMedia, type IpadSurfaceState, type IpadProgram, type IpadReportItem, type IpadShow } from '../ipadShowSchema';
import { MediaRegistry } from './content';
import { bakeProgram } from './bake';
import { buildCues, readCueSnapshot } from './cues';
import { readShowDoc } from './doc';
import { chooseScreen, outputFor } from './geometryPort';
import { canonical, pathSegment, safeId } from './ids';
import { buildProjectModel, groupNames } from './model';
import { peakLoad } from './peakLoad';
import { buildPresets } from './presets';
import type { IpadExportInput, IpadExportMediaItem, IpadExportOptions, IpadExportPlan, IpadExportThumb } from './types';

export type { IpadExportPlan, IpadExportInput, IpadExportOptions } from './types';

const CATEGORY_ORDER = ['wont-show', 'limit', 'looks-different', 'prerendered', 'not-on-ipad', 'missing'];

/** Report items in screen order, repeats folded (same code, subject, place and values). */
export function tidyReport(items: readonly IpadReportItem[]): IpadReportItem[] {
  const seen = new Set<string>();
  const out: IpadReportItem[] = [];
  for (const item of items) {
    const key = JSON.stringify(canonical(item));
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) || (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0)
    || ((a.where?.time?.[0] ?? 0) - (b.where?.time?.[0] ?? 0)));
}

/** Features the package uses (manifest.requires). */
function requiresOf(show: IpadShow): string[] {
  const req = new Set<string>(['core']);
  if (show.programs.length) req.add('program');
  if (show.cues?.length) req.add('cues');
  if (show.programs.some((p) => p.sections.length)) req.add('sections');
  const states = [...show.presets.flatMap((p) => p.states), ...show.programs.flatMap((p) => p.tracks.flatMap((t) => t.segments.map((g) => g.state)))];
  if (states.some((s) => s.blend !== 'normal' || s.opacity < 1)) req.add('surface-blend');
  if (show.media.some((m) => m.kind === 'video' && m.alpha === 'stacked')) req.add('stacked-alpha');
  if (show.output.warp) req.add('output-warp');
  return [...req].sort();
}

/** What every step of an export shares: the project model, the Screen, the media registry. */
export interface ExportContext {
  opts: IpadExportOptions;
  model: ReturnType<typeof buildProjectModel>;
  screen: ReturnType<typeof chooseScreen>;
  registry: MediaRegistry;
  /** A surface's box on the program, px. */
  boxPx: (surface: string) => { w: number; h: number };
}

export function prepareExport(input: IpadExportInput, options: IpadExportOptions = {}): ExportContext {
  const opts: IpadExportOptions = { tier: 'all', prerender: 'video', fps: 30, sampleHz: 20, ...options };
  const exported = input.exported;
  const model = buildProjectModel(exported);
  const screen = chooseScreen(exported.project ?? {}, opts.sliceId);
  const registry = new MediaRegistry(input.mediaLibrary ?? exported.mediaLibrary, opts);
  const boxCache = new Map<string, { w: number; h: number }>();
  const boxPx = (surface: string) => {
    let box = boxCache.get(surface);
    if (!box) {
      const g = model.surfaces.geometry(surface, screen, input.rasterizePaintMask)?.box ?? { w: 1, h: 1 };
      box = { w: g.w * screen.width, h: g.h * screen.height };
      boxCache.set(surface, box);
    }
    return box;
  };
  return { opts, model, screen, registry, boxPx };
}

export function buildIpadExportPlan(input: IpadExportInput, options: IpadExportOptions = {}): IpadExportPlan {
  const began = Date.now();
  const { opts, model, screen, registry, boxPx } = prepareExport(input, options);
  const include = { show: true, timeline: true, presets: true, cues: true, ...(options.include ?? {}) };
  const report: IpadReportItem[] = [];
  const note = (item: IpadReportItem) => report.push(item);
  const exported = input.exported;
  const project = exported.project ?? {};

  // Programs first: their rows can bring surfaces (added layers, pieces in no preset).
  const snapshot = input.showTimeline ?? project.showTimeline;
  const programs: IpadProgram[] = [];
  const programPresets = new Set<string>();
  for (const kind of ['show', 'timeline'] as const) {
    if (!include[kind]) continue;
    const doc = readShowDoc(snapshot, kind);
    if (!doc || doc.duration <= 0) continue;
    const baked = bakeProgram(model, doc, registry, input.songs, { sampleHz: opts.sampleHz, boxPx, screen, report: note });
    programs.push(baked.program);
    for (const id of baked.presetIds) programPresets.add(id);
  }

  // Cues.
  const surfaceOfLayer = (layerId: string): string | null => {
    for (const l of model.editor) if (l.id === layerId) return l._ipadSurface ?? null;
    for (const c of model.compositions) for (const l of model.stack(c.id) ?? []) if (l.id === layerId) return l._ipadSurface ?? null;
    return null;
  };
  const cueBuild = include.cues ? buildCues(readCueSnapshot(input.showControl ?? project.showControl), (id) => model.compositions.some((c) => c.id === id), surfaceOfLayer, note) : null;
  for (const p of programs) p.markers = cueBuild ? (p.id === 'timeline' ? cueBuild.markers.timeline : cueBuild.markers.show) : [];

  // Presets: all of them for recall, else only those a program or a cue names.
  const built = buildPresets(model, registry, boxPx, note, screen, opts.presetTransition);
  const needed = new Set<string>([...programPresets, ...(cueBuild?.presets ?? [])]);
  const presets = include.presets ? built.presets : built.presets.filter((p) => needed.has(p.id));
  const thumbs: IpadExportThumb[] = built.thumbs.filter((t) => 'preset' in t.of && presets.some((p) => p.id === (t.of as { preset: string }).preset));

  const { surfaces, outside } = model.surfaces.build(screen, note, input.rasterizePaintMask);
  // Surfaces with nothing on this Screen are left out, and so are their states and tracks.
  if (outside.size) {
    for (const p of presets) p.states = p.states.filter((s) => !outside.has(s.surface));
    for (const p of programs) {
      p.tracks = p.tracks.filter((t) => !outside.has(t.surface));
      p.envelopes = p.envelopes.filter((e) => ![...outside].some((id) => e.target.startsWith(`surface/${id}/`)));
    }
  }
  // Media only surfaces off this Screen show is not made (no conversion, no pre-render).
  const shown = new Set<string>();
  const mark = (c: IpadSurfaceState['content']) => { if (c && 'media' in c) shown.add(c.media); };
  for (const p of presets) for (const s of p.states) mark(s.content);
  for (const p of programs) for (const t of p.tracks) for (const g of t.segments) mark(g.state.content);
  const media: IpadMedia[] = registry.mediaList().filter((m) => shown.has(m.id));
  const work: IpadExportMediaItem[] = registry.workList().filter((w) => w.action === 'soundtrack' || shown.has(w.id));
  for (const item of registry.report) note(item);

  // Library thumbnails for the media that has one.
  const library = new Map((input.mediaLibrary ?? exported.mediaLibrary ?? []).map((m) => [m.id, m]));
  for (const m of media) {
    if (m.kind !== 'video' && m.kind !== 'image') continue;
    const lib = library.get(m.id);
    if (lib?.thumbnail?.startsWith('data:image/')) {
      const file = `thumbs/media-${pathSegment(m.id)}.jpg`;
      (m as { thumb?: string }).thumb = file;
      thumbs.push({ file, of: { media: m.id }, dataUrl: lib.thumbnail });
    }
  }

  const names = new Map(surfaces.map((s) => [s.id, s.name]));
  const show: IpadShow = {
    format: 'ghost-arcade-show', version: IPAD_SHOW_VERSION as 1, minor: IPAD_SHOW_MINOR,
    name: model.name,
    canvas: { width: screen.width, height: screen.height },
    output: outputFor(screen, project, note),
    media, surfaces,
    groups: model.surfaces.groups(groupNames(model)).map((g) => ({ ...g, surfaces: g.surfaces.filter((id) => !outside.has(id)) })).filter((g) => g.surfaces.length),
    presets, programs,
    ...(cueBuild?.cues.length ? { cues: cueBuild.cues } : {}),
  };
  peakLoad(programs, presets, media, names, surfaces.length, opts.tier ?? 'all', note);

  const plan: IpadExportPlan = {
    version: 1,
    name: model.name,
    projectId: model.projectId,
    target: { tier: opts.tier ?? 'all', output: { sliceId: screen.sliceId, name: screen.name, width: screen.width, height: screen.height }, fps: opts.fps === 60 ? 60 : 30 },
    requires: requiresOf(show),
    show: canonical(show),
    report: canonical(tidyReport(report)),
    media: work,
    thumbs: thumbs.sort((a, b) => (a.file < b.file ? -1 : 1)),
    stats: {
      surfaces: surfaces.length, presets: presets.length,
      programs: programs.map((p) => ({ label: p.label, duration: p.duration, segments: p.tracks.reduce((n, t) => n + t.segments.length, 0), envelopes: p.envelopes.length })),
      cues: cueBuild?.cues.length ?? 0, media: media.length, bakeMs: Date.now() - began,
    },
  };
  return plan;
}

/** What D3/D4 report back for one media item once its file is made. */
export interface ConvertedMedia {
  id: string;
  file?: string;
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
  codec?: 'hevc' | 'h264';
  alpha?: 'none' | 'stacked' | boolean;
}

/** The show with the converted files' real sizes, codecs and paths (and a media item whose
 *  conversion failed dropped, with its surfaces left dark). Returns a new show. */
export function applyConvertedMedia(show: IpadShow, results: readonly ConvertedMedia[], failed: readonly string[] = []): IpadShow {
  const byId = new Map(results.map((r) => [r.id, r]));
  const gone = new Set(failed.map((id) => safeId(id)));
  const media = show.media.filter((m) => !gone.has(m.id)).map((m) => {
    const r = byId.get(m.id);
    if (!r) return m;
    if (m.kind === 'video') return { ...m, ...(r.file ? { file: r.file } : {}), ...(r.width ? { width: r.width } : {}), ...(r.height ? { height: r.height } : {}), ...(r.fps ? { fps: r.fps } : {}), ...(r.duration !== undefined ? { duration: r.duration } : {}), ...(r.codec ? { codec: r.codec } : {}), ...(r.alpha === 'stacked' || r.alpha === 'none' ? { alpha: r.alpha } : {}) };
    if (m.kind === 'image') return { ...m, ...(r.file ? { file: r.file } : {}), ...(r.width ? { width: r.width } : {}), ...(r.height ? { height: r.height } : {}), ...(typeof r.alpha === 'boolean' ? { alpha: r.alpha } : {}) };
    return m;
  });
  return canonical({ ...show, media });
}

/** What a pre-render gives back (`PrerenderResult` in prerender/prerender.ts), as far as show.json needs it. */
export interface PrerenderedMedia {
  /** The media id of the pre-render work item. */
  id: string;
  durationSec: number;
  /** Show time the render started at. */
  start: number;
  width: number;
  height: number;
  fps: number;
  /** Where rendered time sits in the seamless loop; null for a render that is not a loop. */
  loop: { startsAt: number; renderedZeroAt: number; crossfade: number } | null;
}

/**
 * The show with each pre-rendered loop's real size and length, and every state showing it drawn
 * as the render made it: stretched, no crop or flips (they are baked into the picture). A
 * segment's media time follows the render: show time t is rendered time s = t − start, which the
 * loop shows at (s + renderedZeroAt) mod length; a render that is not a loop holds its last frame.
 * Returns a new show.
 */
export function applyPrerenderResults(show: IpadShow, results: readonly PrerenderedMedia[]): IpadShow {
  const byId = new Map(results.map((r) => [r.id, r]));
  const shows = (s: IpadShow['presets'][number]['states'][number]) => (s.content && 'media' in s.content ? byId.get(s.content.media) : undefined);
  const baked = <T extends IpadShow['presets'][number]['states'][number]>(s: T): T => {
    if (!shows(s)) return s;
    const { placement: _placement, rate: _rate, ...rest } = s;
    void _placement; void _rate;
    return { ...rest, fit: 'stretch' } as T;
  };
  const media = show.media.map((m) => {
    const r = byId.get(m.id);
    if (!r || m.kind !== 'video') return m;
    return { ...m, width: r.width, height: r.height, fps: r.fps, duration: r.durationSec };
  });
  const presets = show.presets.map((p) => ({ ...p, states: p.states.map(baked) }));
  const programs = show.programs.map((p) => ({
    ...p,
    tracks: p.tracks.map((t) => ({
      ...t,
      segments: t.segments.map((g) => {
        const r = shows(g.state);
        if (!r) return g;
        const s = g.start - r.start;
        const length = Math.max(1e-3, r.durationSec);
        const { loopStart: _loopStart, ...rest } = g;
        void _loopStart;
        return r.loop
          ? { ...rest, state: baked(g.state), rate: 1, endBehaviour: 'loop' as const, loopStart: 0, mediaIn: (((s + r.loop.renderedZeroAt) % length) + length) % length }
          : { ...rest, state: baked(g.state), rate: 1, endBehaviour: 'hold' as const, mediaIn: Math.max(0, Math.min(length, s)) };
      }),
    })),
  }));
  return canonical({ ...show, media, presets, programs });
}

