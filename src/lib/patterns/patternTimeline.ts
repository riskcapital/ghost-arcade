/**
 * Pattern blocks playing on the Timeline (see patternBlock.ts). The renderer
 * asks every frame for a Lines scene layer that shows a Timeline block
 * (`_showClipId`): the block's pattern at the show's time, in the show's
 * beats (its tempo map, else the app's tempo). Inside a hand-off the
 * outgoing block's lines draw off.
 */
import type { Layer, ShowLayerClip, ShowLayerTrack, ShowTempoMap } from '../types';
import type { LineElement } from '../lines/types';
import { currentShowTrackFrame, showTimeline } from '../stores/showTimeline';
import { layers } from '../stores/layers';
import { beatAtSeconds } from '../show/tempoMap';
import { launchClockTempo } from '../stores/launchClock';
import { blockLineStates, blockPattern, blockPatternBeat, handoffOut, tintStates } from './patternBlock';
import { patternTimes } from './patternPlayback';
import type { PatternLineState } from './patternEval';
import { rawPatternsOf } from './patternHost';

let tempo: ShowTempoMap | null = null;
let tracks: readonly ShowLayerTrack[] = [];
let liveLayers: readonly Layer[] = [];
let watching = false;
/** Subscribed on first use (not at import: the stores import this module's importers). */
function watch(): void {
  if (watching) return;
  watching = true;
  showTimeline.subscribe((s) => { tempo = s.tempo; tracks = s.layerTracks; });
  layers.subscribe((l) => { liveLayers = l; });
}

/** Quarter-note beats from show time `a` to `b`. */
export function showBeatsBetween(a: number, b: number, map: ShowTempoMap | null = (watch(), tempo)): number {
  if (map) return beatAtSeconds(map, b) - beatAtSeconds(map, a);
  return ((b - a) * launchClockTempo()) / 60;
}

/** Show seconds a pattern `beats` long takes from `start`. */
export function showSecondsForBeats(start: number, beats: number, map: ShowTempoMap | null = (watch(), tempo)): number {
  if (!map) return (beats * 60) / launchClockTempo();
  const b0 = beatAtSeconds(map, start);
  // The tempo map has no inverse here: step to it (the map is piecewise linear).
  let lo = start, hi = start + (beats * 60) / 20;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (beatAtSeconds(map, mid) - b0 < beats) lo = mid; else hi = mid;
  }
  return hi - start;
}

function findClip(clipId: string): ShowLayerClip | null {
  for (const t of tracks) {
    const c = t.clips.find((x) => x.id === clipId);
    if (c) return c;
  }
  return null;
}

/** Line states for a Lines scene layer showing a pattern block now, or null. */
export function timelinePatternStates(
  layer: Pick<Layer, '_showClipId'>,
  elements: readonly Pick<LineElement, 'id' | 'group' | 'stroke'>[],
  nowMs = performance.now(),
): Map<string, PatternLineState> | null {
  const clipId = layer._showClipId;
  if (!clipId) return null;
  watch();
  const frame = currentShowTrackFrame();
  if (!frame) return null;
  for (const st of frame.tracks) {
    const outgoing = st.xfade?.clip.clipId === clipId;
    const state = outgoing ? st.xfade!.clip : st.clip?.clipId === clipId ? st.clip : null;
    if (!state) continue;
    const block = state.media.pattern;
    if (!block) return null;
    const piece = liveLayers.find((l) => l.id === st.layerId);
    const library = rawPatternsOf(piece);
    const pattern = blockPattern(block, library);
    if (!pattern) return null;
    const times = patternTimes(pattern);
    const ahead = frame.playing && !frame.manualClock && Number.isFinite(frame.evaluatedAtMs)
      ? Math.max(0, Math.min(0.25, (nowMs - frame.evaluatedAtMs!) / 1000))
      : 0;
    const start = frame.time - state.localTime;
    const clip = findClip(clipId);
    // Past its end (the second half of a crossfade or hand-off) the outgoing
    // block holds where it finished, not looped back to its start.
    const end = start + (clip?.duration ?? Infinity) - 1e-3;
    const t = outgoing ? Math.min(frame.time + ahead, end) : frame.time + ahead;
    const blockBeats = showBeatsBetween(start, start + (clip?.duration ?? 0));
    const beat = blockPatternBeat(block.fit, times.length, showBeatsBetween(start, t), blockBeats, state.rate);
    let states = blockLineStates(pattern, times, elements, beat);
    if (outgoing && st.clip?.media.pattern?.handoff) states = handoffOut(states, st.xfade!.progress);
    if (block.tint) states = tintStates(states, elements, block.tint);
    return states;
  }
  return null;
}
