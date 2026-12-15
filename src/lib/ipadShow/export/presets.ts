/**
 * Presets for recall (spec 1.4 `IpadPreset`, 4.2 item 7): every `vjMode.compositions` entry plus
 * "Current" (the editor), each with one state per surface it draws, and its own keyframes and
 * sequencer as looping envelopes on the states.
 */
import type { IpadEnvelope, IpadPreset, IpadReportItem, IpadSurfaceState } from '../ipadShowSchema';
import type { Composition, KeyframeTrack, LayerKeyframeTimeline, SequencerConfig, SequencerPattern } from '../../types';
import { evaluateTrack } from '../../keyframes/easing';
import { layerState, type MediaRegistry } from './content';
import { simplifyEnvelope } from './envelope';
import { pathSegment, safeId } from './ids';
import type { ExportScreen } from './geometryPort';
import { CURRENT_PRESET_ID, type ProjectModel, type TaggedLayer } from './model';
import type { IpadExportThumb } from './types';

/** Envelope target for an override key on a surface, or null when the iPad has no such target. */
export function envelopeTarget(surface: string, key: string, effects?: readonly { id?: string }[]): string | null {
  if (key === 'layer:opacity') return `surface/${surface}/opacity`;
  if (key.startsWith('shader:')) return `surface/${surface}/param/${key.slice(7)}`;
  if (key.startsWith('fx:') && effects) {
    const [, fxId, prop] = key.split(':');
    const i = effects.findIndex((e) => e.id === fxId);
    if (i >= 0 && prop && /^[A-Za-z0-9_.-]+$/.test(prop)) return `surface/${surface}/effect/${i}/${prop}`;
  }
  return null;
}

/** States of one drawn stack (top first), bottom gets z 0. */
export function stackStates(drawn: readonly TaggedLayer[], presetId: string | null, registry: MediaRegistry, boxPx: (surface: string) => { w: number; h: number }, report: (item: IpadReportItem) => void, screen: ExportScreen): IpadSurfaceState[] {
  const visible = drawn.filter((l) => l.type !== 'mask' && l.type !== 'group');
  const states: IpadSurfaceState[] = [];
  const seen = new Set<string>();
  visible.forEach((layer, index) => {
    const surface = layer._ipadSurface!;
    if (seen.has(surface)) return;
    seen.add(surface);
    const z = visible.length - 1 - index;
    const content = registry.contentForLayer(layer, { surface, boxPx: boxPx(surface), presetId });
    states.push(layerState(layer, surface, z, content, report, screen));
  });
  return states.sort((a, b) => a.z - b.z);
}

const SAMPLE_HZ = 20;

/** A preset's keyframes and sequencer as looping envelopes, per surface. */
export function presetLoops(c: Composition, drawn: readonly TaggedLayer[]): Map<string, { period: number; envelopes: IpadEnvelope[] }> {
  const out = new Map<string, { period: number; envelopes: IpadEnvelope[] }>();
  const surfaceOf = new Map(drawn.map((l) => [l.id, l]));
  const add = (surface: string, period: number, env: IpadEnvelope) => {
    const cur = out.get(surface) ?? { period, envelopes: [] };
    cur.period = Math.max(cur.period, period);
    cur.envelopes.push(env);
    out.set(surface, cur);
  };
  const kf = c.keyframes;
  if (kf?.wasPlaying && Array.isArray(kf.snapshot)) {
    const period = Math.max(0.05, Number(kf.settings?.duration) || 30);
    for (const timeline of kf.snapshot as LayerKeyframeTimeline[]) {
      const layer = surfaceOf.get(timeline.layerId);
      if (!layer) continue;
      for (const track of timeline.tracks as KeyframeTrack[]) {
        if (!track.keyframes?.length && !track.boolKeyframes?.length) continue;
        const target = envelopeTarget(layer._ipadSurface!, track.key, layer.effects);
        if (!target) continue;
        const n = Math.max(2, Math.ceil(period * SAMPLE_HZ));
        const points: [number, number][] = [];
        for (let i = 0; i <= n; i++) {
          const t = (period * i) / n;
          const v = evaluateTrack(track, t);
          if (v === undefined) continue;
          points.push([t, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
        }
        if (points.length) add(layer._ipadSurface!, period, { target, points: simplifyEnvelope(points, 0.01) });
      }
    }
  }
  const seq = c.sequencer;
  const snap = seq?.wasPlaying ? (seq.snapshot as { pattern?: SequencerPattern; config?: SequencerConfig } | undefined) : undefined;
  if (snap?.pattern?.steps?.length && snap.config) {
    const cfg = snap.config;
    const stepSeconds = cfg.timingMode === 'beat' ? 60 / Math.max(1, cfg.bpm) / (cfg.subdivision || 1) : Math.max(0.01, cfg.fixedStepDuration);
    const steps = snap.pattern.steps.slice(0, Math.max(1, snap.pattern.stepCount || snap.pattern.steps.length));
    const period = stepSeconds * steps.length;
    const fade = cfg.crossfadeEnabled ? Math.min(cfg.crossfadeDuration, stepSeconds * 0.8) : 0;
    const ids = new Set<string>();
    for (const s of steps) for (const id of Object.keys(s.activeLayers ?? {})) ids.add(id);
    for (const id of ids) {
      const layer = surfaceOf.get(id);
      if (!layer) continue;
      const on = (i: number) => (steps[((i % steps.length) + steps.length) % steps.length].activeLayers?.[id] ? 1 : 0);
      const points: [number, number][] = [];
      steps.forEach((_, i) => {
        const t0 = i * stepSeconds;
        const a = on(i), b = on(i + 1);
        points.push([t0, a]);
        if (fade > 0 && a !== b) points.push([t0 + stepSeconds - fade, a], [t0 + stepSeconds, b]);
        else points.push([t0 + stepSeconds, a]);
      });
      add(layer._ipadSurface!, period, { target: `surface/${layer._ipadSurface}/opacity`, points: simplifyEnvelope(points, 0.01) });
    }
  }
  return out;
}

export interface BuiltPresets {
  presets: IpadPreset[];
  thumbs: IpadExportThumb[];
}

export function buildPresets(model: ProjectModel, registry: MediaRegistry, boxPx: (surface: string) => { w: number; h: number }, report: (item: IpadReportItem) => void, screen: ExportScreen,
  transition: { style: 'dissolve' | 'dipToBlack' | 'additive'; duration: number } | null | undefined): BuiltPresets {
  const presets: IpadPreset[] = [];
  const thumbs: IpadExportThumb[] = [];
  const editor = model.drawn(null) ?? [];
  presets.push({ id: CURRENT_PRESET_ID, name: 'Current', states: stackStates(editor, null, registry, boxPx, report, screen), ...(transition ? { transition } : {}) });
  for (const c of model.compositions) {
    const drawn = model.drawn(c.id) ?? [];
    const states = stackStates(drawn, c.id, registry, boxPx, report, screen);
    const loops = presetLoops(c, drawn);
    for (const st of states) {
      const l = loops.get(st.surface);
      if (l) st.loops = l;
    }
    const id = safeId(c.id);
    let thumb: string | undefined;
    if (typeof c.thumbnail === 'string' && c.thumbnail.startsWith('data:image/')) {
      thumb = `thumbs/preset-${pathSegment(id)}.jpg`;
      thumbs.push({ file: thumb, of: { preset: id }, dataUrl: c.thumbnail });
    }
    presets.push({ id, name: c.name || 'Preset', ...(thumb ? { thumb } : {}), states, ...(transition ? { transition } : {}) });
  }
  return { presets, thumbs };
}
