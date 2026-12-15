/**
 * The Show and Timeline documents as `showTimeline.serialize()` writes them (version 9: the
 * Show's fields at the top, the Timeline's under `timeline`), read into the shape the bake uses,
 * and the times at which anything in a document changes.
 *
 * The snapshot is already normalised by the store that wrote it; this only fills defaults and
 * sorts, so a hand-made or older file still bakes.
 */
import type { ShowAudioTrack, ShowLayerTrack, ShowLookClip, ShowPresetClip, ShowTempoMap } from '../../types';
import { isLiveOnlySource, type ControlLine } from '../../timeline/lines/lineModel';
import { normalizeSections, type TimelineSection } from '../../timeline/sections/sectionModel';
import { rowHasContent } from '../../show/tracks/showStageRows';
import { clampShowTransitionDuration, findJunctionPredecessor } from '../../show/showJunctions';

export type DocKind = 'show' | 'timeline';

export interface ShowDoc {
  kind: DocKind;
  presetClips: ShowPresetClip[];
  /** Rows that hold something (as the store evaluates them). */
  layerTracks: ShowLayerTrack[];
  lookClips: ShowLookClip[];
  lines: ControlLine[];
  sections: TimelineSection[];
  tempo: ShowTempoMap | null;
  loop: boolean;
  endAction: 'hold' | 'rewind' | 'blackout';
  audioTracks: ShowAudioTrack[];
  /** Rows and features the bake leaves out, with counts (reported). */
  leftOut: Array<{ subject: string; count: number }>;
  duration: number;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** One document of a serialized show; null when it holds nothing to play. */
export function readShowDoc(snapshot: unknown, kind: DocKind): ShowDoc | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const root = snapshot as Record<string, unknown>;
  const d = (kind === 'show' ? root : root.timeline) as Record<string, unknown> | undefined;
  if (!d || typeof d !== 'object') return null;
  const presetClips = arr<ShowPresetClip>(d.presetClips)
    .filter((c) => c && typeof c.compositionId === 'string' && num(c.duration) > 0)
    .map((c) => ({ ...c, startTime: Math.max(0, num(c.startTime)), duration: num(c.duration) }))
    .sort((a, b) => a.startTime - b.startTime);
  const layerTracks = arr<ShowLayerTrack>(d.layerTracks)
    .filter((t) => t && typeof t.layerId === 'string')
    .map((t) => ({ ...t, clips: arr<ShowLayerTrack['clips'][number]>(t.clips).filter((c) => c && c.media && num(c.duration) > 0).slice().sort((a, b) => a.startTime - b.startTime), lanes: arr<ShowLayerTrack['lanes'][number]>(t.lanes), gap: t.gap === 'layer' ? 'layer' as const : 'hide' as const, muted: t.muted === true }))
    .filter((t) => rowHasContent(t) || t.muted);
  const lookClips = arr<ShowLookClip>(d.lookClips).filter((c) => c && typeof c.lookId === 'string' && num(c.duration) > 0);
  const lines = arr<ControlLine>(d.lines).filter((l) => l && l.target);
  const sections = normalizeSections(d.sections);
  const tempo = d.tempo && typeof d.tempo === 'object' && Array.isArray((d.tempo as ShowTempoMap).segments) ? (d.tempo as ShowTempoMap) : null;
  const audioTracks = arr<ShowAudioTrack>(d.audioTracks).filter((a) => a && num(a.duration) > 0);
  const leftOut: ShowDoc['leftOut'] = [];
  const count = (subject: string, n: number) => { if (n > 0) leftOut.push({ subject, count: n }); };
  count('LED rows', arr(d.ledClips).length);
  count('Screen FX and Effects rows', arr(d.stageClips).length);
  count('Blocks travelling across pieces', layerTracks.reduce((n, t) => n + t.clips.filter((c) => c.where).length, 0));
  count('Rows playing across a group', layerTracks.filter((t) => t.group).length);
  count('Camera moves', arr(d.cameraLane).length);
  const sound = d.sound as { rows?: unknown[]; liveClips?: unknown[] } | undefined;
  count('Live clips', arr(sound?.liveClips).length);
  count('Lines bound to live controllers', lines.filter((l) => l.follow && isLiveOnlySource(l.follow.source)).length);
  count('Lines on the stage and LEDs', lines.filter((l) => l.target.scope === 'stage' || l.target.scope === 'led').length);
  const endAction = d.endAction === 'rewind' || d.endAction === 'blackout' ? d.endAction : 'hold';
  const doc: ShowDoc = { kind, presetClips, layerTracks, lookClips, lines, sections, tempo, loop: d.loop === true, endAction, audioTracks, leftOut, duration: 0 };
  doc.duration = docDuration(doc);
  if (!presetClips.length && !layerTracks.length && !lookClips.length && !lines.length && !audioTracks.length) return null;
  return doc;
}

/** The furthest edge of anything on the document (computeShowDuration's rule). */
export function docDuration(d: Pick<ShowDoc, 'presetClips' | 'layerTracks' | 'lookClips' | 'audioTracks' | 'sections' | 'lines'>): number {
  let end = 0;
  for (const c of d.presetClips) end = Math.max(end, c.startTime + c.duration);
  for (const t of d.layerTracks) for (const c of t.clips) end = Math.max(end, c.startTime + c.duration);
  for (const c of d.lookClips) end = Math.max(end, c.startTime + c.duration);
  for (const a of d.audioTracks) end = Math.max(end, a.startTime + a.duration);
  for (const l of d.lines) for (const p of l.points ?? []) end = Math.max(end, num(p.t));
  return end;
}

/** The resolved transition style of a preset clip's left junction (resolveTransitionStyle). */
export function presetTransitionStyle(value: unknown): 'dissolve' | 'dipToBlack' | 'additive' | null {
  if (!value || value === 'cut') return null;
  if (value === 'dipToBlack' || value === 'additive' || value === 'dissolve') return value;
  // 'fade', 'crossfade' and the legacy shader names all mean "a blend here".
  return typeof value === 'string' ? 'dissolve' : null;
}

/** The centred window of a preset clip's left junction (showTransitionWindow). */
export function presetTransitionWindow(clips: readonly ShowPresetClip[], next: ShowPresetClip): { start: number; end: number; duration: number; style: 'dissolve' | 'dipToBlack' | 'additive'; prev: ShowPresetClip } | null {
  const style = presetTransitionStyle(next.transitionIn);
  if (!style) return null;
  const prev = findJunctionPredecessor(clips, next);
  if (!prev) return null;
  const duration = clampShowTransitionDuration(next.transitionDuration, next, prev);
  if (duration <= 0) return null;
  return { start: next.startTime - duration / 2, end: next.startTime + duration / 2, duration, style, prev };
}

/**
 * Every time something in the document starts, stops or changes shape: blocks, fades,
 * crossfade windows, presets and their transitions, looks, sections, lane and line keys.
 * Sorted, unique, inside [0, duration].
 */
export function docEventTimes(doc: ShowDoc): number[] {
  const out: number[] = [0, doc.duration];
  const push = (t: number) => { if (Number.isFinite(t)) out.push(t); };
  for (const c of doc.presetClips) {
    push(c.startTime); push(c.startTime + c.duration);
    const w = presetTransitionWindow(doc.presetClips, c);
    if (w) { push(w.start); push(w.end); push(c.startTime); }
  }
  for (const t of doc.layerTracks) {
    for (const c of t.clips) {
      const end = c.startTime + c.duration;
      push(c.startTime); push(end);
      if (c.fadeIn > 0) push(c.startTime + Math.min(c.fadeIn, c.duration));
      if (c.fadeOut > 0) push(end - Math.min(c.fadeOut, c.duration));
      if (c.transitionIn === 'dissolve') {
        const prev = findJunctionPredecessor(t.clips, c);
        const d = prev ? clampShowTransitionDuration(c.transitionDuration, c, prev) : 0;
        if (d > 0) { push(c.startTime - d / 2); push(c.startTime + d / 2); }
      }
      // A stop / hold block parks at its media's end.
      const sd = Number(c.media?.sourceDuration);
      if (c.media?.kind === 'video' && c.endBehaviour !== 'loop' && Number.isFinite(sd) && sd > 0) {
        const rate = Math.max(0.25, Math.min(4, Number(c.rate ?? 1) || 1));
        push(c.startTime + (sd - 1 / 30 - c.inPoint) / rate);
      }
    }
    for (const lane of t.lanes) {
      for (const k of lane.keyframes ?? []) push(Number(k.time));
      for (const k of lane.boolKeyframes ?? []) push(Number(k.time));
    }
  }
  for (const c of doc.lookClips) {
    const end = c.startTime + c.duration;
    push(c.startTime); push(end);
    if (c.fadeIn > 0) push(c.startTime + c.fadeIn);
    if (c.fadeOut > 0) push(end - c.fadeOut);
  }
  for (const s of doc.sections) { push(s.start); push(s.end); }
  for (const l of doc.lines) {
    for (const p of l.points ?? []) push(Number(p.t));
  }
  const clean = out.filter((t) => t >= 0 && t <= doc.duration + 1e-9).map((t) => Math.round(t * 1e6) / 1e6).sort((a, b) => a - b);
  return clean.filter((t, i) => i === 0 || t - clean[i - 1] > 1e-6);
}
