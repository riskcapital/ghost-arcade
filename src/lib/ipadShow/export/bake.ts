/**
 * The program bake (spec 4.1, 4.3): a Show or Timeline document turned into per-surface segments
 * and envelopes by evaluating the desktop's own scene (scene.ts) at every event time and between
 * them at the sample rate (20 Hz by default).
 *
 * - Between two event times the scene keeps its shape: the same pictures on the same surfaces.
 *   A picture's identity (surface, content, clock, blend, fit, placement, effects, look) held
 *   over consecutive samples is one segment.
 * - Opacity: a segment's `state.opacity` is its peak; linear fades at its ends become
 *   `fadeIn`/`fadeOut` when they fit within 0.004, and anything else goes into the surface's
 *   opacity envelope (`surface/<id>/opacity`), simplified to within 0.004.
 * - Two segments overlapping on one surface (a block crossfade, a preset dissolve where both
 *   presets use the surface) cross over by their fades, as the iPad's runner draws them; the
 *   envelope then corrects the incoming side to the desktop's curve. The outgoing side keeps
 *   the linear fade (the package has no fade curve): up to 0.21 off the desktop's constant-power
 *   dissolve at its midpoint.
 * - Lanes and lines on shader inputs and effect parameters become envelopes; the Looks row's
 *   strength becomes `surface/<id>/look/amount`.
 */
import type { IpadContent, IpadEnvelope, IpadProgram, IpadReportItem, IpadSegment, IpadSurfaceState } from '../ipadShowSchema';
import type { ShowLayerClip } from '../../types';
import { layerState, lookOf, type MediaRegistry } from './content';
import { docEventTimes, type ShowDoc } from './doc';
import { rangeTolerance, simplifyEnvelope } from './envelope';
import { safeId } from './ids';
import { envelopeTarget } from './presets';
import { DesktopScene, type ScenePicture } from './scene';
import type { ExportScreen } from './geometryPort';
import { trackTransitionWindow } from '../../show/tracks/showTrackEval';
import type { ProjectModel } from './model';

const EPS = 1e-4;
const OPACITY_TOL = 0.004;

interface Sample {
  t: number;
  /** Index of the event interval the sample is in. */
  k: number;
  opacity: number;
  overrides: Record<string, number>;
  look: number | null;
  mediaTime: number | null;
}

interface OpenSegment {
  key: string;
  surface: string;
  firstK: number;
  lastK: number;
  pic: ScenePicture;
  content: IpadContent;
  z: number;
  samples: Sample[];
}

export interface BakedProgram {
  program: IpadProgram;
  /** Segments per surface, for the peak load (also in program.tracks). */
  presetIds: Set<string>;
}

export interface BakeOptions {
  sampleHz?: number;
  /** Surface box on the program, px (for the media's need). */
  boxPx: (surface: string) => { w: number; h: number };
  screen: ExportScreen;
  report: (item: IpadReportItem) => void;
}

function stableJson(v: unknown): string {
  if (v === undefined) return '';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${k}:${stableJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
}

/** What a scene picture shows, as package content (cached per layer and block). */
export function pictureContent(registry: MediaRegistry, boxPx: (surface: string) => { w: number; h: number }): (pic: ScenePicture) => { content: IpadContent; key: string } {
  const cache = new Map<string, { content: IpadContent; key: string }>();
  return (pic) => {
    const layerKey = String(pic.layer.id).replace(/^(showtrack::|showxf::|showfade::)/, '');
    const cacheKey = pic.clipMedia ? `clip|${pic.clock.kind === 'clip' ? pic.clock.clip.clipId : ''}|${pic.surface}` : `layer|${pic.presetId ?? ''}|${layerKey}|${pic.surface}|${pic.layer.source?.id ?? ''}`;
    let hit = cache.get(cacheKey);
    if (!hit) {
      const ctx = { surface: pic.surface, boxPx: boxPx(pic.surface), presetId: pic.presetId };
      const content = pic.clipMedia ? registry.contentForClip(pic.clipMedia, pic.layer, ctx) : registry.contentForLayer(pic.layer, ctx);
      hit = { content, key: stableJson(content) };
      cache.set(cacheKey, hit);
    }
    return hit;
  };
}

/** Sample times: just inside both ends of every event interval, and the grid between. */
export function sampleTimes(events: readonly number[], hz: number): Array<{ t: number; k: number }> {
  const out: Array<{ t: number; k: number }> = [];
  const step = 1 / hz;
  for (let k = 0; k + 1 < events.length; k++) {
    const a = events[k], b = events[k + 1];
    if (b - a <= 2 * EPS) { out.push({ t: (a + b) / 2, k }); continue; }
    out.push({ t: a + EPS, k });
    for (let g = Math.ceil((a + EPS) / step + 1e-9) * step; g < b - EPS - 1e-9; g += step) out.push({ t: g, k });
    out.push({ t: b - EPS, k });
  }
  return out;
}

/** Linear fade weight of a segment at `t` (the iPad runner's `segmentWeight`). */
export function fadeWeight(g: Pick<IpadSegment, 'start' | 'end' | 'fadeIn' | 'fadeOut'>, t: number): number {
  if (t < g.start || t >= g.end) return 0;
  const inW = g.fadeIn > 0 ? Math.min(1, (t - g.start) / g.fadeIn) : 1;
  const outW = g.fadeOut > 0 ? Math.min(1, (g.end - t) / g.fadeOut) : 1;
  return Math.max(0, Math.min(inW, outW));
}

/** Fades that reproduce the samples as peak × linear ramps, or null when they don't fit. */
function fitFades(samples: readonly Sample[], start: number, end: number, peak: number, fixedIn: number | null, fixedOut: number | null, snap: (t: number) => number): { fadeIn: number; fadeOut: number } | null {
  const len = end - start;
  const first = samples[0], last = samples[samples.length - 1];
  const reach = (from: 'in' | 'out') => {
    // Time from the edge until the samples reach the peak.
    const list = from === 'in' ? samples : [...samples].reverse();
    for (const s of list) if (s.opacity >= peak - OPACITY_TOL) return from === 'in' ? s.t - start : end - s.t;
    return len;
  };
  let fadeIn = fixedIn ?? (first.opacity < peak - OPACITY_TOL ? reach('in') : 0);
  let fadeOut = fixedOut ?? (last.opacity < peak - OPACITY_TOL ? reach('out') : 0);
  // A ramp that starts above zero is not a fade from nothing: let the envelope carry it.
  if (fixedIn === null && fadeIn > 0) {
    const est = (first.t - start) / fadeIn;
    if (Math.abs(first.opacity - peak * est) > OPACITY_TOL * 2) return null;
  }
  if (fixedOut === null && fadeOut > 0) {
    const est = (end - last.t) / fadeOut;
    if (Math.abs(last.opacity - peak * est) > OPACITY_TOL * 2) return null;
  }
  // Ramps end on an event time (the samples sit just inside them).
  if (fixedIn === null && fadeIn > 0) fadeIn = snap(start + fadeIn) - start;
  if (fixedOut === null && fadeOut > 0) fadeOut = end - snap(end - fadeOut);
  fadeIn = Math.max(0, Math.min(len, fadeIn));
  fadeOut = Math.max(0, Math.min(len, fadeOut));
  for (const s of samples) {
    const w = fadeWeight({ start, end, fadeIn, fadeOut }, s.t);
    if (Math.abs(s.opacity - peak * w) > OPACITY_TOL) return null;
  }
  return { fadeIn, fadeOut };
}

export function bakeProgram(model: ProjectModel, doc: ShowDoc, registry: MediaRegistry, songs: ConstructorParameters<typeof DesktopScene>[0]['songs'], opts: BakeOptions): BakedProgram {
  const scene = new DesktopScene({ model, doc, songs });
  for (const sub of scene.subRows()) model.surfaces.ensureLinked(sub.id, sub.piece, sub.name, sub.template);
  for (const t of scene.rows()) if (!t.subRow && t.template && !model.surfaces.has(safeId(t.layerId))) model.surfaces.ensure(safeId(t.layerId), t.template);
  const clipsById = new Map<string, ShowLayerClip>();
  const trackOf = new Map<string, readonly ShowLayerClip[]>();
  for (const t of doc.layerTracks) for (const c of t.clips) { clipsById.set(c.id, c); trackOf.set(c.id, t.clips); }
  const events = docEventTimes(doc);
  const snap = (t: number) => {
    let lo = 0, hi = events.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (events[mid] < t) lo = mid + 1; else hi = mid; }
    for (const e of [events[lo - 1], events[lo]]) if (e !== undefined && Math.abs(e - t) <= 3 * EPS) return e;
    return t;
  };
  const times = sampleTimes(events, opts.sampleHz ?? 20);
  const open = new Map<string, OpenSegment>();
  const closed: OpenSegment[] = [];
  const programId = doc.kind;

  const contentFor = pictureContent(registry, opts.boxPx);

  /** A picture's identity: what makes two samples the same segment. */
  const keyOf = (pic: ScenePicture, contentKey: string): string => {
    const clockKey = pic.clock.kind === 'clip' ? `clip:${pic.clock.clip.runId}` : pic.clock.kind === 'preset' ? `preset:${pic.clock.clipId}` : 'free';
    const own = pic.layer.edgeEffects?.look;
    const lookKey = pic.showLook ? `${pic.showLook.id}/${pic.showLook.paletteId}` : own && !pic.layer.edgeEffects?.effects?.[0]?.id?.startsWith('showlook:') ? `${own.id}/${own.paletteId}` : '';
    return [pic.surface, contentKey, clockKey, pic.layer.blendMode, pic.layer.contentFit ?? '', stableJson(pic.layer.cropRegion), pic.layer.flipH ? 'h' : '', pic.layer.flipV ? 'v' : '', stableJson(pic.layer.effects?.map((e) => [e.type, e.enabled, e.params, e.opacity, e.blendMode])), lookKey].join('|');
  };
  /** A segment's opacity at any time (an extra evaluation of the scene). */
  const opacityAt = (key: string, t: number): number => {
    for (const pic of scene.at(t).pictures) {
      const c = contentFor(pic);
      if (c.content && keyOf(pic, c.key) === key) return pic.opacity;
    }
    return 0;
  };

  const close = (seg: OpenSegment) => { closed.push(seg); open.delete(seg.key); };

  for (const { t, k } of times) {
    const frame = scene.at(t);
    const live = frame.pictures.filter((p) => p.opacity > 1e-6);
    const seen = new Set<string>();
    live.forEach((pic, rank) => {
      const { content, key: contentKey } = contentFor(pic);
      if (!content) return;
      const key = keyOf(pic, contentKey);
      if (seen.has(key)) return;
      seen.add(key);
      const sample: Sample = {
        t, k, opacity: pic.opacity, overrides: pic.overrides,
        look: pic.showLook ? pic.showLook.weight : null,
        mediaTime: pic.clock.kind === 'clip' ? pic.clock.clip.mediaTime : null,
      };
      const cur = open.get(key);
      if (cur && cur.lastK >= k - 1) {
        cur.lastK = k;
        cur.samples.push(sample);
        return;
      }
      if (cur) close(cur);
      open.set(key, { key, surface: pic.surface, firstK: k, lastK: k, pic, content, z: live.length - 1 - rank, samples: [sample] });
    });
    for (const seg of [...open.values()]) if (!seen.has(seg.key)) close(seg);
  }
  for (const seg of [...open.values()]) close(seg);

  // Segments per surface, start-sorted.
  const bySurface = new Map<string, Array<{ seg: OpenSegment; out: IpadSegment }>>();
  for (const seg of closed) {
    const start = events[seg.firstK], end = events[Math.min(events.length - 1, seg.lastK + 1)];
    if (!(end > start)) continue;
    const pic = seg.pic;
    const peak = Math.max(...seg.samples.map((s) => s.opacity));
    const base = layerState(pic.layer, seg.surface, seg.z, seg.content, opts.report, opts.screen);
    const look = pic.showLook ? { id: pic.showLook.id, palette: pic.showLook.paletteId, enabled: true, amount: 1, speed: 1, width: 0.2 } : lookOf(pic.layer);
    const state: IpadSurfaceState = { ...base, visible: true, opacity: peak, ...(look ? { look } : {}) };
    if (!look) delete state.look;
    let mediaIn = 0, rate = 1, endBehaviour: IpadSegment['endBehaviour'] = 'loop', loopStart: number | undefined, holdStops = false;
    if (pic.clock.kind === 'clip') {
      const clip = clipsById.get(pic.clock.clip.clipId);
      rate = pic.clock.clip.rate;
      const s0 = seg.samples[0];
      mediaIn = Math.max(0, (s0.mediaTime ?? 0) - (pic.clock.clip.paused ? 0 : (s0.t - start) * rate));
      endBehaviour = clip?.endBehaviour ?? 'loop';
      if (endBehaviour === 'loop') loopStart = pic.clock.clip.loopStart;
      holdStops = clip?.holdStops === true;
    } else {
      rate = pic.layer.source?.type === 'video' ? pic.layer.source.playbackRate ?? 1 : 1;
      endBehaviour = pic.layer.source?.playbackMode === 'once' ? 'hold' : 'loop';
      mediaIn = Math.max(0, (start - (pic.clock.kind === 'preset' ? pic.clock.start : 0)) * rate);
    }
    delete state.rate;
    const out: IpadSegment = { start, end, state, mediaIn, rate, endBehaviour, ...(loopStart !== undefined ? { loopStart } : {}), fadeIn: 0, fadeOut: 0, ...(holdStops ? { holdStops: true } : {}) };
    if (!bySurface.has(seg.surface)) bySurface.set(seg.surface, []);
    const list = bySurface.get(seg.surface)!;
    // A block crossfading in before its media starts waits on its first frame (the desktop's
    // rule). The package can't pause a segment, so the crossfade is a still (rate 0) and the
    // block plays from where its media is when the crossfade ends.
    const clip = pic.clock.kind === 'clip' ? clipsById.get(pic.clock.clip.clipId) : undefined;
    const win = clip && pic.clock.kind === 'clip' && seg.samples[0].t < clip.startTime ? trackTransitionWindow(trackOf.get(clip.id) ?? [], clip) : null;
    if (clip && win && clip.inPoint + (start - clip.startTime) * rate < 0 && win.end > start && win.end < end - 1e-6) {
      const first = seg.samples.filter((s) => s.t < win.end), rest = seg.samples.filter((s) => s.t >= win.end);
      if (first.length && rest.length) {
        list.push({ seg: { ...seg, samples: first }, out: { ...out, end: win.end, mediaIn: 0, rate: 0, endBehaviour: 'hold' } });
        const at = rest[0];
        list.push({ seg: { ...seg, samples: rest }, out: { ...out, start: win.end, state: { ...state }, mediaIn: Math.max(0, (at.mediaTime ?? 0) - (at.t - win.end) * rate) } });
        if (seg.content && 'media' in seg.content) registry.need(seg.content.media, { surface: seg.surface, boxPx: opts.boxPx(seg.surface), presetId: pic.presetId, span: [start, end] });
        continue;
      }
    }
    list.push({ seg, out });
    if (seg.content && 'media' in seg.content) registry.need(seg.content.media, { surface: seg.surface, boxPx: opts.boxPx(seg.surface), presetId: pic.presetId, span: [start, end] });
  }

  const tracks: IpadProgram['tracks'] = [];
  const envelopes: IpadEnvelope[] = [];
  for (const [surface, list] of [...bySurface.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    list.sort((a, b) => a.out.start - b.out.start || a.out.end - b.out.end);
    // Overlaps cross over by linear fades.
    const fixedIn = new Map<IpadSegment, number>(), fixedOut = new Map<IpadSegment, number>();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && list[j].out.start < list[i].out.end - 1e-9; j++) {
        const a = list[i].out, b = list[j].out;
        const overlap = Math.min(a.end, b.end) - b.start;
        if (overlap <= 1e-9) continue;
        fixedIn.set(b, Math.max(fixedIn.get(b) ?? 0, Math.min(overlap, b.end - b.start)));
        fixedOut.set(a, Math.max(fixedOut.get(a) ?? 0, Math.min(overlap, a.end - a.start)));
      }
    }
    // The opacity envelope: the correction the newest segment needs at each sample.
    const env: [number, number][] = [];
    let needsEnv = false;
    for (const { seg, out } of list) {
      const fit = fitFades(seg.samples, out.start, out.end, out.state.opacity, fixedIn.get(out) ?? null, fixedOut.get(out) ?? null, snap);
      if (fit) { out.fadeIn = fit.fadeIn; out.fadeOut = fit.fadeOut; }
      else { out.fadeIn = fixedIn.get(out) ?? 0; out.fadeOut = fixedOut.get(out) ?? 0; }
      // The iPad's runner: the segment that starts last wins (on a tie, the later one in the list).
      const at = list.findIndex((x) => x.out === out);
      const isNewest = (t: number) => !list.some((o, j) => j !== at && (o.out.start > out.start || (o.out.start === out.start && j > at)) && t >= o.out.start && t < o.out.end);
      const correction = (t: number, opacity: number) => {
        const w = fadeWeight(out, t);
        return w > 1e-6 ? Math.max(0, Math.min(1e5, opacity / (out.state.opacity * w))) : 1;
      };
      const pts: [number, number][] = [];
      for (const s of seg.samples) if (isNewest(s.t)) pts.push([s.t, correction(s.t, s.opacity)]);
      // Where the correction bends sharply (a block popping in over a crossfade), sample the
      // scene between the samples until the straight line between them is within tolerance.
      const refined: [number, number][] = [];
      const refine = (a: [number, number], b: [number, number], depth: number) => {
        const tm = (a[0] + b[0]) / 2;
        if (depth > 14 || b[0] - a[0] < 1e-3 || Math.abs(b[1] - a[1]) < 0.01 || !isNewest(tm)) return;
        const m: [number, number] = [tm, correction(tm, opacityAt(seg.key, tm))];
        const scale = out.state.opacity * fadeWeight(out, tm);
        if (scale * Math.abs(m[1] - (a[1] + b[1]) / 2) <= OPACITY_TOL / 2) return;
        refine(a, m, depth + 1);
        refined.push(m);
        refine(m, b, depth + 1);
      };
      for (let i = 0; i < pts.length; i++) {
        if (i > 0) refine(pts[i - 1], pts[i], 0);
        refined.push(pts[i]);
      }
      for (const p of refined) {
        if (Math.abs(p[1] - 1) > OPACITY_TOL) needsEnv = true;
        env.push(p);
      }
    }
    if (needsEnv) envelopes.push({ target: `surface/${surface}/opacity`, points: simplifyEnvelope(env, OPACITY_TOL) });
    // Shader inputs, effect parameters and the look's strength.
    const params = new Map<string, [number, number][]>();
    const lookAmount: [number, number][] = [];
    let lookVaries = false;
    for (const { seg, out } of list) {
      const staticParams = seg.content && 'media' in seg.content ? seg.content.params ?? {} : {};
      for (const s of seg.samples) {
        for (const [key, v] of Object.entries(s.overrides)) {
          if (key === 'layer:opacity') continue;
          const target = envelopeTarget(surface, key, seg.pic.layer.effects);
          if (!target) continue;
          if (!params.has(target)) params.set(target, []);
          params.get(target)!.push([s.t, v]);
        }
        for (const [name, v] of Object.entries(staticParams)) {
          const target = `surface/${surface}/param/${name}`;
          if (typeof v === 'number' && params.has(target) && !(`shader:${name}` in s.overrides)) params.get(target)!.push([s.t, v]);
        }
        if (s.look !== null) { lookAmount.push([s.t, s.look]); if (Math.abs(s.look - 1) > OPACITY_TOL) lookVaries = true; }
        else if (out.state.look) lookAmount.push([s.t, 1]);
      }
    }
    for (const [target, samples] of [...params.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      samples.sort((a, b) => a[0] - b[0]);
      envelopes.push({ target, points: simplifyEnvelope(samples, rangeTolerance(samples)) });
    }
    if (lookVaries) envelopes.push({ target: `surface/${surface}/look/amount`, points: simplifyEnvelope(lookAmount, OPACITY_TOL) });
    tracks.push({ surface, segments: list.map((x) => x.out) });
  }

  const presetIds = new Set<string>();
  const presetsAt = doc.presetClips.filter((c) => model.compositions.some((x) => x.id === c.compositionId)).map((c) => {
    presetIds.add(safeId(c.compositionId));
    return { start: c.startTime, end: c.startTime + c.duration, preset: safeId(c.compositionId) };
  });
  const surfaceOfLayer = (layerId: string) => {
    for (const l of model.editor) if (l.id === layerId) return l._ipadSurface!;
    return safeId(layerId);
  };
  const program: IpadProgram = {
    id: programId, label: doc.kind === 'show' ? 'Show' : 'Timeline', duration: doc.duration, loop: doc.loop, endAction: doc.endAction,
    tempo: doc.tempo ? { offset: doc.tempo.offset, segments: doc.tempo.segments.map((s) => ({ bar: s.bar, bpm: s.bpm, beatsPerBar: s.beatsPerBar, beatUnit: s.beatUnit })) } : null,
    audio: doc.audioTracks.length ? [{ file: registry.soundtrack(programId, doc.kind, doc.duration), start: 0, gain: 1 }] : [],
    sections: doc.sections.map((s) => ({
      id: safeId(s.id), name: s.name, color: s.color, start: s.start, end: s.end, action: s.action,
      ...(s.action === 'jump' ? { jumpTo: s.jumpTo ? safeId(s.jumpTo) : null, passes: s.passes ?? 1 } : {}),
      ...(s.action === 'vamp' ? { exit: s.exit ?? 'end' } : {}),
      ...(s.action === 'live' ? { livePieces: Array.isArray(s.livePieces) ? s.livePieces.map(surfaceOfLayer) : 'all' as const } : {}),
    })),
    tracks, envelopes, presetsAt, markers: [],
  };
  for (const l of doc.leftOut) opts.report({ code: 'show.left-out', category: 'not-on-ipad', subject: l.subject, values: { count: l.count } });
  return { program, presetIds };
}
