/**
 * What a layer shows, as the package says it (spec 3.1): the media list, each item's largest
 * size on the output, and a layer's surface state (content, opacity, blend, fit, placement,
 * effects, look, rate).
 *
 * Every distinct source becomes one media item with a stable id: the media library id when the
 * source is in the library, else a hash of what identifies the source. Content the iPad can't
 * run becomes a pre-render item (D4) or nothing, with a report item either way.
 */
import { IPAD_BLEND_MODES, type IpadAuto, type IpadContent, type IpadEffect, type IpadLook, type IpadMedia, type IpadReportItem, type IpadSurfaceState } from '../ipadShowSchema';
import type { AutoConfig, EdgeEffect, Effect, Layer, MediaSource, ShowClipMedia } from '../../types';
import { EFFECT_CATALOG } from '../../effects/effectCatalog';
import capabilities from '../ipadCapabilities.json';
import { hashId, pathSegment, safeId } from './ids';
import { statePlacement, type ExportScreen } from './geometryPort';
import { deckFeedFor } from './geometry';
import type { IpadExportMediaItem, IpadExportOptions } from './types';

type LibraryItem = NonNullable<import('./types').ExportedProject['mediaLibrary']>[number];

const EFFECTS = capabilities.effects as Record<string, { label: string; params: string[] }>;
const VOICES = new Set<string>(capabilities.shaders.voices);
const LOOKS = new Set<string>(capabilities.looks as string[]);
const STROKES = new Set<string>(capabilities.strokes as string[]);
const FILLS = new Set<string>(capabilities.fills as string[]);
const DESKTOP_EFFECT_LABELS = new Map<string, string>(EFFECT_CATALOG.map((e) => [e.type, e.label]));

/** The name people know an effect by: the iPad's label, else the desktop's, else its type. */
export function effectLabelOf(type: string): string {
  return EFFECTS[type]?.label ?? DESKTOP_EFFECT_LABELS.get(type) ?? type;
}

/** Layer types the iPad draws itself. Everything else is pre-rendered or left out. */
const LIVE_LAYER_TYPES = new Set(['media', 'color', 'screen']);
/** Source types the iPad plays. */
const LIVE_SOURCE_TYPES = new Set(['image', 'video', 'shader', 'color']);

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Layer fields that say where and how a picture is drawn, not what it is. */
const NOT_CONTENT = new Set(['id', 'name', 'visible', 'locked', 'opacity', 'blendMode', 'position', 'scale', 'rotation', 'flipH', 'flipV', 'warpMode', 'corners', 'cornerPerspective', 'meshGrid', 'mask', 'paintMask', 'cropRegion', 'layerShape', 'effects', 'edgeEffects', 'contentFit', 'surfaceId', 'surfaceLinkFor', 'surfaceDetached', 'parentGroupId', 'autoMap', 'renderQuality', 'lightBounce', 'domePlacement']);

/** Desktop colour content (HSL) → RGBA 0..1. */
export function hslToRgba(c: { hue?: number; saturation?: number; lightness?: number; alpha?: number }): [number, number, number, number] {
  const h = (((Number(c.hue) || 0) % 360) + 360) % 360 / 360;
  const s = clamp01((Number(c.saturation) || 0) / 100), l = clamp01((Number(c.lightness) || 0) / 100);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const hue = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    return x < 1 / 6 ? p + (q - p) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p;
  };
  const rgb = s === 0 ? [l, l, l] : [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)];
  return [rgb[0], rgb[1], rgb[2], clamp01(c.alpha ?? 1)];
}

/** 'ISF/Foo.fs' when the shader comes from the app's library, else undefined. */
export function libraryShaderPath(src: string | undefined): string | undefined {
  if (!src) return undefined;
  let s = src;
  try { s = decodeURI(s); } catch { /* keep */ }
  const m = /(?:^|[/\\])((?:ISF|CuratedISF)\/[^?#\\]+\.fs)(?:[?#].*)?$/.exec(s.replace(/\\/g, '/'));
  return m ? m[1] : undefined;
}

function autoOf(a: AutoConfig | undefined): IpadAuto | null {
  if (!a || a.playing === false) return null;
  return {
    mode: a.mode === 'pingpong' ? 'pingpong' : 'loop', timing: a.timing === 'beat' ? 'beat' : 'free', speedHz: Number(a.speedHz) || 0,
    ...(a.timing === 'beat' && a.cycleBeats ? { cycleBeats: a.cycleBeats } : {}), min: Number(a.min) || 0, max: Number.isFinite(Number(a.max)) ? Number(a.max) : 1, phase: clamp01(Number(a.phase) || 0),
  };
}

function autoRecord(rec: Record<string, AutoConfig> | undefined): Record<string, IpadAuto> | undefined {
  if (!rec) return undefined;
  const out: Record<string, IpadAuto> = {};
  for (const [k, a] of Object.entries(rec)) { const x = autoOf(a); if (x) out[k] = x; }
  return Object.keys(out).length ? out : undefined;
}

/** Shader values as the package stores them (numbers, booleans, short number arrays). */
export function paramValues(values: Record<string, unknown> | undefined): Record<string, number | boolean | number[]> | undefined {
  if (!values) return undefined;
  const out: Record<string, number | boolean | number[]> = {};
  for (const [k, v] of Object.entries(values)) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(k)) continue;
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    else if (Array.isArray(v) && v.length <= 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) out[k] = v as number[];
  }
  return Object.keys(out).length ? out : undefined;
}

export interface ContentContext {
  /** The surface it is shown on, and its box on the program in px (for the media's need). */
  surface: string;
  boxPx: { w: number; h: number };
  /** The preset it belongs to (null: the editor or a show copy). */
  presetId: string | null;
  /** Show seconds the content spans on a program (pre-render length). */
  span?: [number, number];
}

export class MediaRegistry {
  private readonly media = new Map<string, IpadMedia>();
  private readonly work = new Map<string, IpadExportMediaItem>();
  private readonly byKey = new Map<string, string>();
  private readonly library: Map<string, LibraryItem>;
  private readonly reported = new Set<string>();
  readonly report: IpadReportItem[] = [];

  constructor(library: readonly LibraryItem[] | undefined, private readonly options: IpadExportOptions) {
    this.library = new Map((library ?? []).filter((m) => m && typeof m.id === 'string').map((m) => [m.id, m]));
  }

  private note(item: IpadReportItem): void {
    const key = `${item.code}|${item.subject}|${item.where?.surface ?? ''}|${JSON.stringify(item.values ?? {})}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.report.push(item);
  }

  /** Register a media item under `key` (what identifies the source); returns its id. */
  private add(key: string, preferredId: string, make: (id: string) => { media: IpadMedia; work: Omit<IpadExportMediaItem, 'id' | 'need' | 'usedBy'> }): string {
    const known = this.byKey.get(key);
    if (known) return known;
    let id = safeId(preferredId);
    if (this.media.has(id)) id = safeId(`${preferredId}-${hashId(key)}`);
    const made = make(id);
    this.byKey.set(key, id);
    this.media.set(id, made.media);
    this.work.set(id, { id, ...made.work, need: { width: 0, height: 0 }, usedBy: [] });
    return id;
  }

  /** Record that `id` is shown at this size on this surface. */
  need(id: string, ctx: ContentContext, zoom = { x: 1, y: 1 }): void {
    const w = this.work.get(id);
    if (!w) return;
    w.need.width = Math.max(w.need.width, Math.round(ctx.boxPx.w * zoom.x));
    w.need.height = Math.max(w.need.height, Math.round(ctx.boxPx.h * zoom.y));
    if (!w.usedBy.includes(ctx.surface)) w.usedBy.push(ctx.surface);
    if (ctx.span && w.prerender) {
      const [s, e] = ctx.span;
      w.prerender.span = w.prerender.span ? [Math.min(w.prerender.span[0], s), Math.max(w.prerender.span[1], e)] : [s, e];
    }
  }

  private libraryIdOf(source: Pick<MediaSource, 'id'> | { libraryId?: string }): string | undefined {
    const id = 'libraryId' in source ? source.libraryId : (source as MediaSource).id;
    return id && this.library.has(id) ? id : undefined;
  }

  private fileSource(source: { src?: string; _assetRef?: LibraryItem['_assetRef'] }, libraryId: string | undefined, type: string): IpadExportMediaItem['source'] {
    const lib = libraryId ? this.library.get(libraryId) : undefined;
    const assetRef = source._assetRef ?? lib?._assetRef;
    const src = source.src || lib?.src;
    return { ...(libraryId ? { libraryId } : {}), ...(src && !src.startsWith('blob:') ? { src } : {}), ...(assetRef ? { assetRef } : {}), type };
  }

  /** A video or image file. */
  private fileMedia(kind: 'video' | 'image', name: string, source: { src?: string; _assetRef?: LibraryItem['_assetRef']; libraryId?: string; id?: string }, extra: { trim?: { start: number; end: number }; playbackMode?: IpadExportMediaItem['playbackMode']; duration?: number; width?: number; height?: number }): string {
    const libraryId = this.libraryIdOf(source.libraryId !== undefined ? { libraryId: source.libraryId } : { id: source.id ?? '' });
    const path = source._assetRef?.originalPath ?? source._assetRef?.projectPath ?? source.src ?? libraryId ?? name;
    const trimKey = extra.trim ? `|${extra.trim.start}-${extra.trim.end}` : '';
    const modeKey = extra.playbackMode && extra.playbackMode !== 'loop' ? `|${extra.playbackMode}` : '';
    const key = `${kind}|${libraryId ?? path}${trimKey}${modeKey}`;
    const preferred = libraryId && !trimKey && !modeKey ? libraryId : `${kind === 'video' ? 'v' : 'i'}-${hashId(key)}`;
    return this.add(key, preferred, (id) => {
      const lower = (source.src ?? path ?? '').toLowerCase();
      const alpha = kind === 'image' && /\.(png|webp|gif|tiff?)(\?|$)/.test(lower);
      const file = kind === 'video' ? `media/video/${pathSegment(id)}.mp4` : `media/image/${pathSegment(id)}.${alpha ? 'png' : 'jpg'}`;
      const lib = libraryId ? this.library.get(libraryId) : undefined;
      const width = extra.width ?? lib?.videoWidth ?? 1920, height = extra.height ?? lib?.videoHeight ?? 1080;
      const media: IpadMedia = kind === 'video'
        ? { id, kind, name, file, width, height, fps: this.options.fps ?? 30, duration: extra.duration ?? lib?.durationSeconds ?? 0, codec: 'hevc', alpha: 'none' }
        : { id, kind, name, file, width, height, alpha };
      return { media, work: { kind, name, action: kind === 'video' ? 'convert-video' : 'convert-image', file, source: this.fileSource(source, libraryId, kind), ...(extra.trim ? { trim: extra.trim } : {}), ...(extra.playbackMode ? { playbackMode: extra.playbackMode } : {}), ...(extra.duration !== undefined ? { duration: extra.duration } : lib?.durationSeconds ? { duration: lib.durationSeconds } : {}), ...(extra.width ? { width: extra.width, height: extra.height } : {}) } };
    });
  }

  private shaderMedia(name: string, code: string | undefined, src: string | undefined, sourceId: string | undefined, inputs: MediaSource['shaderInputs']): string | null {
    const libraryPath = libraryShaderPath(src);
    if (!code && !libraryPath) return null;
    if (libraryPath && VOICES.has(libraryPath)) {
      return this.add(`voice|${libraryPath}`, `vx-${pathSegment(libraryPath.replace(/^ISF\//, '').replace(/\.fs$/, ''))}`, (id) => ({
        media: { id, kind: 'voice', name, libraryPath },
        work: { kind: 'voice', name, action: 'none' },
      }));
    }
    const key = `shader|${libraryPath ?? ''}|${hashId(code ?? '')}`;
    const preferred = sourceId && this.library.has(sourceId) ? sourceId : `s-${hashId(key)}`;
    return this.add(key, preferred, (id) => {
      const file = `shaders/${pathSegment(id)}.fs`;
      const defaults = paramValues(Object.fromEntries((inputs ?? []).filter((i) => i.DEFAULT !== undefined && typeof i.DEFAULT !== 'string').map((i) => [i.NAME, i.DEFAULT])));
      return {
        media: { id, kind: 'shader', name, file, ...(libraryPath ? { libraryPath } : {}), ...(defaults ? { defaults } : {}) },
        work: { kind: 'shader', name, action: 'write-shader', file, ...(code ? { text: code } : {}), ...(libraryPath ? { source: { src: libraryPath, type: 'shader' } } : {}) },
      };
    });
  }

  private colorMedia(name: string, rgba: [number, number, number, number]): string {
    const key = `color|${rgba.map((v) => v.toFixed(4)).join(',')}`;
    return this.add(key, `c-${hashId(key)}`, (id) => ({ media: { id, kind: 'color', name, rgba }, work: { kind: 'color', name, action: 'none' } }));
  }

  private cameraMedia(name: string, facing: 'environment' | 'user'): string {
    return this.add(`camera|${facing}`, `camera-${facing}`, (id) => ({ media: { id, kind: 'camera', name, facing }, work: { kind: 'camera', name, action: 'none' } }));
  }

  /** Content the iPad can't run: a pre-render item, or nothing (both reported). */
  private prerendered(layer: Layer, ctx: ContentContext, reason: string): string | null {
    if (this.options.prerender === 'leave') {
      this.note({ code: 'show.left-out', category: 'wont-show', subject: layer.name || 'Layer', where: { surface: ctx.surface }, values: { count: 1 }, fix: 'pre-render' });
      return null;
    }
    const contentKey = hashId(JSON.stringify(Object.fromEntries(Object.entries(layer).filter(([k]) => !k.startsWith('_') && !NOT_CONTENT.has(k)).sort((a, b) => (a[0] < b[0] ? -1 : 1)))));
    const seconds = this.options.prerenderOverrides?.[layer.id] ?? this.options.prerenderSeconds ?? 20;
    const id = this.add(`pre|${contentKey}`, `pre-${layer.id}`, (mid) => {
      const file = `media/video/${pathSegment(mid)}.mp4`;
      return {
        media: { id: mid, kind: 'video', name: layer.name || 'Layer', file, width: 1920, height: 1080, fps: this.options.fps ?? 30, duration: seconds, codec: 'hevc', alpha: 'none', origin: { prerendered: true, from: layer.name || layer.type } },
        work: { kind: 'video', name: layer.name || 'Layer', action: 'prerender', file, prerender: { layerId: layer.id, presetId: ctx.presetId, surface: ctx.surface, seconds, reason } },
      };
    });
    this.note({ code: 'content.prerendered', category: 'prerendered', subject: layer.name || 'Layer', where: { surface: ctx.surface }, values: { seconds: Math.round(seconds) } });
    return id;
  }

  /** What a layer shows by itself (its own content, as a preset holds it). */
  contentForLayer(layer: Layer, ctx: ContentContext): IpadContent {
    const deckReport: IpadReportItem[] = [];
    const deck = deckFeedFor(layer, deckReport);
    if (deck) {
      for (const item of deckReport) this.note({ ...item, where: { surface: ctx.surface } });
      return deck;
    }
    if (layer.type === 'color') {
      const id = this.colorMedia(layer.name || 'Colour', hslToRgba(layer.colorContent ?? {}));
      this.need(id, ctx);
      return { media: id };
    }
    if (!LIVE_LAYER_TYPES.has(layer.type)) {
      const id = this.prerendered(layer, ctx, `layer:${layer.type}`);
      if (id) this.need(id, ctx, zoomOf(layer));
      return id ? { media: id } : null;
    }
    const s = layer.source;
    if (!s) return null;
    return this.contentForSource(s, layer, ctx);
  }

  private contentForSource(s: MediaSource, layer: Layer, ctx: ContentContext): IpadContent {
    const zoom = zoomOf(layer);
    if (s.liveSourceType || s.ndiSource || s.spoutSource || s.type === 'spout') {
      if (s.liveSourceType === 'webcam' || (s.type === 'effect' && s.effectSource?.cameraEnabled)) {
        const id = this.cameraMedia(s.name || 'Camera', s.mirrorX ? 'user' : 'environment');
        this.note({ code: 'content.camera', category: 'looks-different', subject: s.name || layer.name || 'Camera', where: { surface: ctx.surface } });
        return { media: id };
      }
      this.note({ code: 'content.live-input', category: 'wont-show', subject: s.name || layer.name || 'Live input', where: { surface: ctx.surface } });
      return null;
    }
    if (s.broken) {
      this.note({ code: 'media.missing', category: 'missing', subject: s.name || layer.name || 'Media', where: { surface: ctx.surface } });
    }
    if (!LIVE_SOURCE_TYPES.has(s.type)) {
      const id = this.prerendered(layer, ctx, `source:${s.type}`);
      if (id) this.need(id, ctx, zoom);
      return id ? { media: id } : null;
    }
    let id: string | null = null;
    if (s.type === 'image') id = this.fileMedia('image', s.name || 'Image', s, {});
    else if (s.type === 'video') {
      const trimmed = (s.trimStart ?? 0) > 0 || (s.trimEnd ?? 1) < 1;
      id = this.fileMedia('video', s.name || 'Video', s, {
        ...(trimmed ? { trim: { start: clamp01(s.trimStart ?? 0), end: clamp01(s.trimEnd ?? 1) } } : {}),
        ...(s.playbackMode && s.playbackMode !== 'loop' ? { playbackMode: s.playbackMode } : {}),
        ...(s.durationSeconds ? { duration: s.durationSeconds } : {}),
        ...(s.videoWidth && s.videoHeight ? { width: s.videoWidth, height: s.videoHeight } : {}),
      });
    } else if (s.type === 'shader') id = this.shaderMedia(s.name || 'Shader', s.shaderCode, s.src, s.id, s.shaderInputs);
    else if (s.type === 'color') id = this.colorMedia(s.name || 'Colour', hslToRgba(layer.colorContent ?? {}));
    if (!id) return null;
    this.need(id, ctx, zoom);
    const params = s.type === 'shader' ? paramValues(s.shaderValues) : undefined;
    const auto = s.type === 'shader' ? autoRecord(s.shaderValueAuto) : undefined;
    return { media: id, ...(params ? { params } : {}), ...(auto ? { auto } : {}) };
  }

  /** What a Timeline block shows on a layer ('layer' blocks show the layer's own content). */
  contentForClip(media: ShowClipMedia, layer: Layer, ctx: ContentContext): IpadContent {
    if (media.kind === 'layer') return this.contentForLayer(layer, ctx);
    if (media.kind === 'text' || media.kind === 'sketch') {
      const id = this.prerendered({ ...layer, name: media.name || layer.name, source: { id: media.libraryId ?? media.name, type: 'javascript', src: media.src, name: media.name, jsAnimation: media.jsAnimation } as MediaSource, textContent: media.kind === 'text' && layer.textContent ? { ...layer.textContent, text: media.text ?? layer.textContent.text } : layer.textContent }, ctx, `clip:${media.kind}`);
      if (id) this.need(id, ctx);
      return id ? { media: id } : null;
    }
    const zoom = zoomOf(layer);
    let id: string | null = null;
    if (media.kind === 'video') id = this.fileMedia('video', media.name || 'Video', media, { ...(media.sourceDuration ? { duration: media.sourceDuration } : {}), ...(media.videoWidth && media.videoHeight ? { width: media.videoWidth, height: media.videoHeight } : {}) });
    else if (media.kind === 'image') id = this.fileMedia('image', media.name || 'Image', media, {});
    else if (media.kind === 'shader') id = this.shaderMedia(media.name || 'Shader', media.shaderCode, media.src, media.libraryId, media.shaderInputs);
    if (!id) return null;
    this.need(id, ctx, zoom);
    const params = media.kind === 'shader' ? paramValues(media.shaderValues) : undefined;
    return { media: id, ...(params ? { params } : {}) };
  }

  /** Register a soundtrack file for a program. */
  soundtrack(programId: string, doc: 'show' | 'timeline', duration: number): string {
    const file = `media/audio/${pathSegment(programId)}.m4a`;
    this.work.set(`audio:${programId}`, { id: programId, kind: 'audio', name: doc === 'show' ? 'Show music' : 'Timeline music', action: 'soundtrack', file, need: { width: 0, height: 0 }, soundtrack: { doc, duration }, usedBy: [] });
    return file;
  }

  get(id: string): IpadMedia | undefined {
    return this.media.get(id);
  }

  mediaList(): IpadMedia[] {
    return [...this.media.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  workList(): IpadExportMediaItem[] {
    return [...this.work.values()].map((w) => ({ ...w, usedBy: [...w.usedBy].sort() })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
}

/** The content's zoom from a crop (a picture cropped to half is shown at twice its size). */
export function zoomOf(layer: Pick<Layer, 'cropRegion'>): { x: number; y: number } {
  const c = layer.cropRegion;
  if (!c) return { x: 1, y: 1 };
  return { x: 1 / Math.max(0.01, Math.min(1, c.width)), y: 1 / Math.max(0.01, Math.min(1, c.height)) };
}

/** A blend name the package allows. */
export function blendOf(mode: string | undefined): string {
  return (IPAD_BLEND_MODES as readonly string[]).includes(mode ?? '') ? (mode as string) : 'normal';
}

/** A layer's effects as the iPad takes them (≤ 8, types the iPad has). */
export function effectsOf(effects: readonly Effect[] | undefined, subject: string, report: (item: IpadReportItem) => void): IpadEffect[] | undefined {
  if (!effects?.length) return undefined;
  const out: IpadEffect[] = [];
  for (const e of effects) {
    if (!e || typeof e.type !== 'string') continue;
    if (!EFFECTS[e.type]) {
      report({ code: 'effect.missing', category: 'looks-different', subject, values: { effect: effectLabelOf(e.type) } });
      continue;
    }
    if (out.length >= 8) {
      report({ code: 'effect.missing', category: 'looks-different', subject, values: { effect: EFFECTS[e.type].label } });
      continue;
    }
    const params: Record<string, number> = {};
    for (const [k, v] of Object.entries(e.params ?? {})) if (typeof v === 'number' && Number.isFinite(v) && /^[A-Za-z0-9_.-]{1,64}$/.test(k)) params[k] = v;
    const auto = autoRecord(e.paramAuto);
    out.push({ type: e.type, enabled: e.enabled !== false, params, ...(e.opacity !== undefined && e.opacity !== 1 ? { opacity: e.opacity } : {}), ...(e.blendMode && e.blendMode !== 'normal' ? { blend: blendOf(e.blendMode) } : {}), ...(auto ? { auto } : {}) });
  }
  return out.length ? out : undefined;
}

/** Id of a hand-made edge-effect stack on the iPad (its effects travel in `stack`). */
export const CUSTOM_LOOK_ID = 'custom';

/**
 * A layer's edge look: a Look from the gallery by id, or a hand-made stack as `stack` (its
 * effects whose stroke and fill the iPad draws, at most 16). A stack with nothing the iPad draws
 * is left out (`look.dropped`); one with some of it, `look.part-dropped`.
 */
export function lookOf(layer: Pick<Layer, 'edgeEffects' | 'name'>, amount = 1, report?: (item: IpadReportItem) => void): IpadLook | null {
  const ee = layer.edgeEffects;
  if (!ee) return null;
  const ref = ee.look;
  if (ref && LOOKS.has(ref.id)) {
    return { id: ref.id, palette: ref.paletteId || 'default', enabled: ee.enabled !== false, amount: clamp01(amount), speed: ref.params?.speed ?? 1, width: clamp01(0.2 * (ref.params?.width ?? 1)), ...(ee.cornerRadius ? { cornerRadius: ee.cornerRadius } : {}) };
  }
  if (ee.enabled === false) return null;
  const on = (ee.effects ?? []).filter((e) => e && e.enabled !== false);
  if (!on.length) return null;
  const drawn = (e: EdgeEffect) => (!e.stroke?.type || STROKES.has(e.stroke.type)) && (!e.fill?.type || FILLS.has(e.fill.type));
  const kept = on.filter(drawn).slice(0, 16);
  const subject = layer.name || 'Layer';
  if (!kept.length) { report?.({ code: 'look.dropped', category: 'looks-different', subject }); return null; }
  if (kept.length < on.length) report?.({ code: 'look.part-dropped', category: 'looks-different', subject });
  return {
    id: CUSTOM_LOOK_ID, palette: CUSTOM_LOOK_ID, enabled: true, amount: clamp01(amount), speed: 1, width: 0.2,
    stack: JSON.parse(JSON.stringify(kept)) as unknown[], ...(ee.cornerRadius ? { cornerRadius: ee.cornerRadius } : {}),
  };
}

/** A layer's state on its surface (the parts that do not depend on the clock). */
const placementCache = new Map<string, Pick<IpadSurfaceState, 'fit' | 'placement'>>();
let placementScreen: ExportScreen | null = null;

/** Fit and placement for a layer, cached by what decides them. */
function placementOf(layer: Layer, screen: ExportScreen): Pick<IpadSurfaceState, 'fit' | 'placement'> {
  if (placementScreen !== screen) { placementCache.clear(); placementScreen = screen; }
  const tagged = layer as Layer & { _ipadGroupInfo?: unknown };
  const key = JSON.stringify([layer.cropRegion, layer.flipH, layer.flipV, layer.contentFit, layer.type, layer.layerShape, layer.corners, layer.warpMode, layer.warpMode === 'mesh' ? layer.meshGrid : null, tagged._ipadGroupInfo, layer.vjLayerIndex, layer.renderQuality]);
  let hit = placementCache.get(key);
  if (!hit) {
    hit = statePlacement(layer, screen);
    if (placementCache.size > 5000) placementCache.clear();
    placementCache.set(key, hit);
  }
  return hit;
}

/** A layer's state on its surface (the parts that do not depend on the clock). */
export function layerState(layer: Layer, surface: string, z: number, content: IpadContent, report: (item: IpadReportItem) => void, screen: ExportScreen): IpadSurfaceState {
  const { fit, placement } = placementOf(layer, screen);
  const effects = effectsOf(layer.effects, layer.name || 'Layer', report);
  const look = lookOf(layer, 1, report);
  const rate = layer.source?.type === 'video' && layer.source.playbackRate && layer.source.playbackRate !== 1 ? layer.source.playbackRate : undefined;
  return {
    surface, visible: layer.visible !== false, z, content, opacity: clamp01(layer.opacity ?? 1), blend: blendOf(layer.blendMode), fit,
    ...(placement ? { placement } : {}), ...(effects ? { effects } : {}), ...(look ? { look } : {}), ...(rate ? { rate } : {}),
  };
}
