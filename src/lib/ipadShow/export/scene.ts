/**
 * The desktop's own scene at one instant of show time, as the core would draw it, read back
 * per surface.
 *
 * Built with the desktop's evaluators, in the order the app runs them:
 *   1. the preset lane: the preset live at `t` (a gap holds the last one; before the first, the
 *      editor), and inside a junction window both presets' stacks
 *      (`buildCompositionTransitionLayers`, weights from `compositionTransitionWeights`);
 *   2. the rows: `evaluateShowTracks` with their keyframe lanes, then the Looks row
 *      (`evaluateShowLooks`), into `buildShowTrackScene`;
 *   3. control lines on layers and blocks (`createLineEvaluator`), after the lanes;
 *   4. groups flattened as the native sync does.
 * Each drawn layer then becomes a picture: its surface, what it shows, its opacity after every
 * multiplier, and the media time of the block that drives it.
 */
import type { Layer, ShowLayerTrack, ShowPresetClip, MediaSource, ShowClipMedia } from '../../types';
import { evaluateShowTracks, type ShowTrackClipState, type ShowTrackState } from '../../show/tracks/showTrackEval';
import { buildShowTrackScene } from '../../show/tracks/showTrackScene';
import { evaluateShowLooks, type ShowLookState } from '../../show/tracks/showLooks';
import { evaluateLanes } from '../../show/tracks/showTrackLanes';
import { buildCompositionTransitionLayers, compositionTransitionWeights, type CompositionFadeTag } from '../../renderer/compositionTransitionLayers';
import { createLineEvaluator, type LineContext, type OverrideRecord, type PlacedSong } from '../../timeline/lines/lineEvaluator';
import { resolveGroupLayers } from './geometryPort';
import { presetTransitionWindow, type ShowDoc } from './doc';
import { sceneLayerSurface, subSurfaceId, type ProjectModel, type TaggedLayer } from './model';
import { safeId } from './ids';

/** What drives a picture's media clock. */
export type PictureClock =
  | { kind: 'clip'; clip: ShowTrackClipState }
  | { kind: 'preset'; clipId: string; start: number }
  | { kind: 'free' };

export interface ScenePicture {
  surface: string;
  /** Scene position, 0 = top. */
  index: number;
  layer: TaggedLayer;
  /** The preset the layer came from (null: the editor or a show row's own copy). */
  presetId: string | null;
  /** The Timeline block showing on it, when one does (its media, not the layer's). */
  clipMedia: ShowClipMedia | null;
  clock: PictureClock;
  /** Opacity after the layer's own, the lanes and lines, the row's fades and the preset
   *  transition's weight. */
  opacity: number;
  /** Numeric override values on it this instant (lanes and lines), applyParamOverrides keys. */
  overrides: Record<string, number>;
  /** The Look it wears from the Looks row, and how strongly. */
  showLook: { id: string; paletteId: string; weight: number } | null;
}

export interface SceneFrame {
  time: number;
  pictures: ScenePicture[];
  /** The preset clip live at `time` (for presetsAt). */
  presetClip: ShowPresetClip | null;
}

export interface SceneContext {
  model: ProjectModel;
  doc: ShowDoc;
  songs?: readonly PlacedSong[];
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The preset clip that owns `t` (findActiveShowClip: half-open, the later start wins). */
export function activePresetClip(clips: readonly ShowPresetClip[], t: number): ShowPresetClip | null {
  let best: ShowPresetClip | null = null;
  for (const c of clips) if (t >= c.startTime && t < c.startTime + c.duration && (!best || c.startTime > best.startTime)) best = c;
  return best;
}

/** The preset showing at `t`: the live clip, else the last one that ended (a gap holds it). */
export function heldPresetClip(clips: readonly ShowPresetClip[], t: number): ShowPresetClip | null {
  const live = activePresetClip(clips, t);
  if (live) return live;
  let held: ShowPresetClip | null = null;
  for (const c of clips) if (c.startTime + c.duration <= t && (!held || c.startTime > held.startTime)) held = c;
  return held;
}

type StampedLayer = TaggedLayer & { _ipadPresetClip?: { id: string; start: number } };

/** Tag a stack with the preset clip that put it on stage (for its videos' clock). */
function stamp(layers: readonly TaggedLayer[], clip: ShowPresetClip | null): StampedLayer[] {
  if (!clip) return layers as StampedLayer[];
  const tag = { id: clip.id, start: clip.startTime };
  return layers.map((l) => ({ ...l, _ipadPresetClip: tag }));
}

/** Prepared per document: tracks with their templates tagged, a line evaluator. */
export class DesktopScene {
  private readonly tracks: ShowLayerTrack[];
  private readonly lines = createLineEvaluator();
  private readonly stamped = new Map<string, StampedLayer[]>();

  constructor(private readonly ctx: SceneContext) {
    const { model, doc } = ctx;
    this.tracks = doc.layerTracks.map((t) => {
      if (!t.template) return t;
      // An injected copy draws on the piece's surface.
      const piece = model.surfaces.has(safeId(t.layerId)) ? safeId(t.layerId) : null;
      return { ...t, template: { ...t.template, ...(piece ? { _ipadSurface: piece } : {}) } as Layer };
    });
  }

  /** Rows as the scene uses them (sub-rows register their surfaces from these). */
  rows(): readonly ShowLayerTrack[] {
    return this.tracks;
  }

  private stack(presetId: string | null, clip: ShowPresetClip | null): StampedLayer[] {
    const key = `${presetId ?? ''}|${clip?.id ?? ''}`;
    let s = this.stamped.get(key);
    if (!s) {
      s = stamp(this.ctx.model.stack(presetId) ?? this.ctx.model.stack(null) ?? [], clip);
      this.stamped.set(key, s);
    }
    return s;
  }

  /** The base stack at `t` (the preset lane), and its live clip. */
  private base(t: number): { layers: StampedLayer[]; clip: ShowPresetClip | null } {
    const clips = this.ctx.doc.presetClips;
    const has = (id: string) => this.ctx.model.compositions.some((c) => c.id === id);
    const live = heldPresetClip(clips, t);
    const liveLayers = live && has(live.compositionId) ? this.stack(live.compositionId, live) : this.stack(null, null);
    // A junction window: both stacks, faded by the transition's weights.
    for (const c of clips) {
      const w = presetTransitionWindow(clips, c);
      if (!w || t < w.start - 1e-9 || t >= w.end || w.prev.compositionId === c.compositionId) continue;
      const progress = clamp01((t - w.start) / w.duration);
      const active = t >= c.startTime ? c : w.prev;
      if (!has(w.prev.compositionId) || !has(c.compositionId)) break;
      const activeLayers = this.stack(active.compositionId, active);
      const other = active === c ? w.prev : c;
      const layers = buildCompositionTransitionLayers({
        liveLayers: activeLayers,
        activeCompositionId: active.compositionId,
        transition: { style: w.style, progress, fromCompositionId: w.prev.compositionId, toCompositionId: c.compositionId },
        compositionLayers: (id) => (id === other.compositionId ? this.stack(other.compositionId, other) : null),
        frameWeights: true,
      }) as StampedLayer[];
      return { layers, clip: activePresetClip(clips, t) };
    }
    return { layers: liveLayers, clip: activePresetClip(clips, t) };
  }

  /** The scene at show time `t`. */
  at(t: number): SceneFrame {
    const { doc, model } = this.ctx;
    const base = this.base(t);
    const frame = evaluateShowTracks(this.tracks, t, {
      playing: true, seekGeneration: 0, manualClock: true,
      laneValues: (track, at) => (track.lanes.length ? evaluateLanes(track.lanes, at) : null),
    });
    const looks: ShowLookState[] = doc.lookClips.length ? evaluateShowLooks(doc.lookClips, t) : [];
    if (looks.length) frame.looks = looks;
    const clipStates = new Map<string, ShowTrackClipState>();
    const clipMedia = new Map<string, ShowClipMedia>();
    for (const s of frame.tracks) {
      if (s.clip) { clipStates.set(s.clip.clipId, s.clip); clipMedia.set(s.clip.clipId, s.clip.media); }
      if (s.xfade) { clipStates.set(s.xfade.clip.clipId, s.xfade.clip); clipMedia.set(s.xfade.clip.clipId, s.xfade.clip.media); }
    }
    const sourceOf = (media: ShowClipMedia): MediaSource | null => (media.kind === 'layer' ? null : ({ id: `clip:${media.libraryId ?? media.name}`, type: media.kind === 'sketch' || media.kind === 'text' ? 'javascript' : media.kind, src: media.src ?? '', name: media.name, shaderCode: media.shaderCode, shaderInputs: media.shaderInputs, shaderValues: media.shaderValues } as MediaSource));
    let scene = buildShowTrackScene(base.layers, frame, {
      sourceFor: (state: ShowTrackState) => (state.clip ? sourceOf(state.clip.media) : null),
      xfadeSourceFor: (state: ShowTrackState) => (state.xfade ? sourceOf(state.xfade.clip.media) : null),
      surfaces: model.mapSurfaces,
    }) as StampedLayer[];
    // Control lines, after the lanes (the show's own values win over the preset's).
    const lineFrame = doc.lines.length ? this.lines.evaluate(doc.lines, t, { tempo: doc.tempo, songs: this.ctx.songs, liveInputs: false } satisfies LineContext) : null;
    const overridesOf = (layer: StampedLayer): Record<string, number> => {
      const out: Record<string, number> = {};
      const add = (rec: OverrideRecord | Record<string, number | boolean> | undefined) => {
        if (!rec) return;
        for (const [k, v] of Object.entries(rec)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v; else if (typeof v === 'boolean') out[k] = v ? 1 : 0;
      };
      add(layer._showParams);
      if (lineFrame) {
        const piece = String(layer.id).replace(/^(showtrack::|showxf::|showfade::)/, '');
        add(lineFrame.layers.get(piece));
        if (layer._showClipId) add(lineFrame.blocks?.get(layer._showClipId));
      }
      return out;
    };
    // Overrides are read before groups flatten (the group's own opacity multiplies after).
    const withOverrides = new Map<StampedLayer, Record<string, number>>();
    scene = scene.map((l) => {
      const o = overridesOf(l);
      if (!Object.keys(o).length) return l;
      const next = { ...l, opacity: o['layer:opacity'] !== undefined ? clamp01(o['layer:opacity']) : l.opacity } as StampedLayer;
      withOverrides.set(next, o);
      return next;
    });
    const overridesById = new Map<string, Record<string, number>>();
    for (const [l, o] of withOverrides) overridesById.set(l.id, o);
    const drawn = resolveGroupLayers(scene) as StampedLayer[];
    const lookWeight = (piece: string): { id: string; paletteId: string; weight: number } | null => {
      let top: ShowLookState | null = null, sum = 0;
      for (const l of looks) {
        if (l.scope === 'pieces' && !l.layerIds.includes(piece)) continue;
        top = l;
        sum += l.weight;
      }
      return top ? { id: top.lookId, paletteId: top.paletteId, weight: clamp01(sum) } : null;
    };
    const lookPiece = (id: string) => { const rest = id.slice('showsub::'.length); const cut = rest.lastIndexOf('::'); return cut > 0 ? rest.slice(0, cut) : rest; };
    const pictures: ScenePicture[] = [];
    drawn.forEach((layer, index) => {
      if (layer.type === 'mask' || layer.type === 'group' || layer.visible === false) return;
      const surface = sceneLayerSurface(layer);
      if (!surface) return;
      const clipId = layer._showClipId;
      const state = clipId ? clipStates.get(clipId) : undefined;
      const media = clipId ? clipMedia.get(clipId) ?? null : null;
      const fade = layer._compFadeFrame as CompositionFadeTag | undefined;
      const fadeWeight = fade ? (fade.side === 'outgoing' ? compositionTransitionWeights(fade.style, fade.progress).outgoing : compositionTransitionWeights(fade.style, fade.progress).incoming) : 1;
      const opacity = clamp01((layer.opacity ?? 1) * (layer._showOpacityMul ?? 1) * fadeWeight);
      const stampClip = layer._ipadPresetClip;
      const clock: PictureClock = state && media && media.kind !== 'layer' ? { kind: 'clip', clip: state } : stampClip ? { kind: 'preset', clipId: stampClip.id, start: stampClip.start } : { kind: 'free' };
      const piece = String(layer.id).replace(/^(showtrack::|showxf::|showfade::)/, '');
      pictures.push({
        surface, index, layer, presetId: layer._ipadPreset ?? null,
        clipMedia: media && media.kind !== 'layer' ? media : null,
        clock, opacity,
        overrides: overridesById.get(layer.id) ?? {},
        showLook: lookWeight(String(layer.id).startsWith('showsub::') ? lookPiece(layer.id) : piece),
      });
    });
    return { time: t, pictures, presetClip: activePresetClip(doc.presetClips, t) };
  }

  /** Sub-row surfaces the document's rows bring: id, piece surface, name. */
  subRows(): Array<{ id: string; piece: string; name: string; template: Layer | null }> {
    return this.tracks.filter((t) => t.subRow).map((t) => ({ id: subSurfaceId(t.id), piece: safeId(t.layerId), name: t.layerName || 'Added layer', template: t.template }));
  }
}
