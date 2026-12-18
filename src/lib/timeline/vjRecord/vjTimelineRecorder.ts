/**
 * VJ launches recorded onto the Timeline.
 *
 * While the Timeline is armed to record and playing, a clip made from a Map
 * layer (vj/clipFromLayer.ts) that plays on a deck row becomes a block of
 * that layer's own content on the layer's row, from its launch until the
 * row plays something else or stops. The clip transition it came in on is
 * the block's fade in; the one the next clip comes in on, its fade out. A
 * Map Blocks clip records its own wall, not the layer's current one. Each
 * deck records on its own, so an A/B pair gives a block per layer; the
 * fader's own moves are not recorded.
 */
import { get } from 'svelte/store';
import type { Layer, ShowClipMedia } from '../../types';
import type { VJClip, VJClipLauncherState } from '../../stores/vjClipLauncher';
import { effectiveClipTransition } from '../../stores/vjClipTransitions';
import { defaultClipTimingForBehavior } from '../../forge/mapBlocks';

/** One deck row as the recorder sees it. */
export interface VjRecordRow {
  key: string;
  clip: VJClip | null;
  /** The clip transition the row's clip comes in on, seconds. */
  transition: number;
}

export interface VjTimelineRecorderDeps {
  /** Recording armed and the Timeline playing. */
  rolling(): boolean;
  /** Show time now, seconds. */
  now(): number;
  layerOf(id: string): Layer | null;
  /** Writes the block with its fades (one undo step); its id, or null when the row refused it. */
  write(layer: Layer, media: ShowClipMedia, start: number, end: number, fades: { fadeIn: number; fadeOut: number }): string | null;
}

interface Open { clipId: string; layerId: string; name: string; start: number; fadeIn: number; media: ShowClipMedia }

/** What a recorded block plays: the layer's content, or a Map Blocks clip's own wall. */
function recordedMedia(clip: VJClip): ShowClipMedia {
  if (clip.type === 'map-blocks' && clip.mapBlocksContent) {
    return {
      kind: 'map-blocks', name: clip.name, src: clip.src,
      mapBlocksContent: clip.mapBlocksContent,
      ...(clip.mapBlocksLookId ? { mapBlocksLookId: clip.mapBlocksLookId } : {}),
      mapBlocksTiming: defaultClipTimingForBehavior(clip.mapBlocksContent.behavior),
    };
  }
  return { kind: 'layer', name: clip.name, src: '' };
}

/** A clip the recorder writes: made from a Map layer, and something a deck plays. */
function recordable(clip: VJClip | null): clip is VJClip & { sourceLayerId: string } {
  return !!clip?.sourceLayerId && clip.type !== 'ghworld' && clip.type !== 'preset' && clip.type !== 'slide';
}

/** The deck rows of the launcher (B with the crossfader on), muted rows as empty. */
export function vjRecordRows(state: Pick<VJClipLauncherState, 'layerStates' | 'bankBLayerStates' | 'crossfaderEnabled'>): VjRecordRow[] {
  const rows: VjRecordRow[] = [];
  const decks: Array<['A' | 'B', VJClipLauncherState['layerStates']]> = [['A', state.layerStates ?? []]];
  if (state.crossfaderEnabled) decks.push(['B', state.bankBLayerStates ?? []]);
  for (const [deck, layers] of decks) {
    layers.forEach((row, index) => {
      const clip = row.mute ? null : row.activeClip ?? null;
      rows.push({ key: `${deck}:${index}`, clip, transition: clip ? effectiveClipTransition(row, clip).duration : 0 });
    });
  }
  return rows;
}

export function createVjTimelineRecorder(deps: VjTimelineRecorderDeps) {
  const open = new Map<string, Open>();

  function close(key: string, end: number, fadeOut: number): void {
    const o = open.get(key);
    open.delete(key);
    if (!o) return;
    const layer = deps.layerOf(o.layerId);
    if (!layer) return;
    deps.write(layer, o.media, o.start, end, { fadeIn: o.fadeIn, fadeOut });
  }

  return {
    /** Each launcher or transport change: open, close and write blocks. */
    step(rows: readonly VjRecordRow[]): void {
      if (!deps.rolling()) {
        if (open.size) {
          const t = deps.now();
          for (const key of [...open.keys()]) close(key, t, 0);
        }
        return;
      }
      const t = deps.now();
      const seen = new Set<string>();
      for (const row of rows) {
        seen.add(row.key);
        const clip = recordable(row.clip) ? row.clip : null;
        const current = open.get(row.key);
        if (current && current.clipId === clip?.id) continue;
        // The next clip's transition is this block's fade out.
        if (current) close(row.key, t, clip ? row.transition : 0);
        if (clip) open.set(row.key, { clipId: clip.id, layerId: clip.sourceLayerId, name: clip.name, start: t, fadeIn: row.transition, media: recordedMedia(clip) });
      }
      for (const key of [...open.keys()]) if (!seen.has(key)) close(key, t, 0);
    },
    /** Rows being recorded now (for tests and the view). */
    openRows(): string[] {
      return [...open.keys()];
    },
  };
}

/** Wire the recorder to the launcher, the Timeline and the record arm. Returns a stop. */
export async function installVjTimelineRecorder(): Promise<() => void> {
  const [{ vjClipLauncher }, { showTimeline }, { lineRecordState }, { project }] = await Promise.all([
    import('../../stores/vjClipLauncher'),
    import('../../stores/showTimeline'),
    import('../lines/timelineLines'),
    import('../../stores/layers'),
  ]);
  const recorder = createVjTimelineRecorder({
    rolling: () => get(lineRecordState).armed && get(showTimeline).isPlaying && get(showTimeline).doc === 'timeline',
    now: () => get(showTimeline).currentTime,
    layerOf: (id) => (get(project)?.layers ?? []).find((l) => l.id === id) ?? null,
    write: (layer, media, start, end, fades) => showTimeline.recordLayerBlockFor(layer, media, start, end, fades),
  });
  // Cheap when nothing records: one boolean read per launcher change.
  let wasRolling = false;
  const step = () => {
    const rolling = get(lineRecordState).armed && get(showTimeline).isPlaying;
    if (!rolling && !wasRolling) return;
    wasRolling = rolling;
    recorder.step(vjRecordRows(get(vjClipLauncher)));
  };
  const offs = [vjClipLauncher.subscribe(step), lineRecordState.subscribe(step)];
  // The transport: only its play/stop edge matters, not every tick.
  let lastPlaying = get(showTimeline).isPlaying;
  offs.push(showTimeline.subscribe((s) => { if (s.isPlaying !== lastPlaying) { lastPlaying = s.isPlaying; step(); } }));
  return () => offs.forEach((off) => off());
}
