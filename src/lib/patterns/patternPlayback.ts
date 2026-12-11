/**
 * Which pattern each Lines layer is playing right now, live from its panel or
 * parked at a beat while it is being edited. Not saved with the project.
 * The renderer asks `livePatternStates` every frame.
 */
import { writable } from 'svelte/store';
import type { LineElement, LinesContent } from '../lines/types';
import type { LinePattern } from './patternModel';
import { resolvePatternTimes, type PatternTimes } from './patternChain';
import { patternLineStates, type PatternLineState } from './patternEval';

export interface PatternPlay {
  patternId: string;
  /** App beat the pattern started on; null while parked. */
  startBeat: number | null;
  /** Where the playhead sits while parked (beats into the pattern). */
  parkedBeat: number;
  /** A Timeline block's own copy, played instead of the layer's preset. */
  own?: LinePattern;
}

export const patternPlayback = writable<Record<string, PatternPlay>>({});
let plays: Record<string, PatternPlay> = {};
patternPlayback.subscribe((v) => { plays = v; });

export function playPattern(layerId: string, patternId: string, nowBeat: number, fromBeat = 0, own?: LinePattern): void {
  patternPlayback.update((p) => ({ ...p, [layerId]: { patternId, startBeat: nowBeat - fromBeat, parkedBeat: fromBeat, ...(own ? { own } : {}) } }));
}

export function parkPattern(layerId: string, patternId: string, beat: number, own?: LinePattern): void {
  patternPlayback.update((p) => ({ ...p, [layerId]: { patternId, startBeat: null, parkedBeat: Math.max(0, beat), ...(own ? { own } : {}) } }));
}

/** The playing copy changed (an edit to a block's own pattern). */
export function refreshPlayingOwn(layerId: string, own: LinePattern): void {
  patternPlayback.update((p) => (p[layerId]?.own && p[layerId].own !== own ? { ...p, [layerId]: { ...p[layerId], own } } : p));
}

export function stopPattern(layerId: string): void {
  patternPlayback.update((p) => {
    if (!(layerId in p)) return p;
    const next = { ...p };
    delete next[layerId];
    return next;
  });
}

/** Beats into the pattern now. */
export function patternPlayBeat(play: PatternPlay, nowBeat: number): number {
  return play.startBeat === null ? play.parkedBeat : nowBeat - play.startBeat;
}

const timesCache = new WeakMap<LinePattern, PatternTimes>();
export function patternTimes(pattern: LinePattern): PatternTimes {
  let t = timesCache.get(pattern);
  if (!t) { t = resolvePatternTimes(pattern); timesCache.set(pattern, t); }
  return t;
}

/** The playing pattern's line states for this layer, or null when none plays. */
export function livePatternStates(
  layerId: string,
  content: Pick<LinesContent, 'patterns'> | null | undefined,
  elements: readonly Pick<LineElement, 'id' | 'group'>[],
  nowBeat: number,
): Map<string, PatternLineState> | null {
  const play = plays[layerId];
  if (!play) return null;
  const pattern = play.own ?? content?.patterns?.find((p) => p.id === play.patternId);
  if (!pattern) return null;
  return patternLineStates(pattern, elements, patternPlayBeat(play, nowBeat), patternTimes(pattern));
}
