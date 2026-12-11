/**
 * Edits to a pattern block on the Timeline (inspector and editor): its fit,
 * hand-off and tint, its own copy (Make unique / back to the preset), and
 * fitting its length to the pattern. Each goes through the show store, so it
 * is an undo step there.
 */
import { get } from 'svelte/store';
import { project } from '../stores/layers';
import { showTimeline } from '../stores/showTimeline';
import type { ShowLayerClip } from '../types';
import { normalizeLinePattern, normalizeLinePatterns, type LinePattern } from './patternModel';
import { blockPattern, type PatternBlock } from './patternBlock';
import { rawPatternsOf } from './patternHost';
import { patternTimes } from './patternPlayback';
import { showSecondsForBeats } from './patternTimeline';

export function findPatternBlock(clipId: string): { clip: ShowLayerClip; block: PatternBlock; layerId: string } | null {
  const found = showTimeline.findLayerClip(clipId);
  const block = found?.clip.media.pattern;
  return found && block ? { clip: found.clip, block, layerId: found.track.layerId } : null;
}

/** The presets of the Lines layer a block's row plays. */
export function libraryOf(layerId: string): LinePattern[] {
  const layer = (get(project)?.layers ?? []).find((l) => l.id === layerId);
  return normalizeLinePatterns(rawPatternsOf(layer));
}

export function patchPatternBlock(clipId: string, patch: Partial<PatternBlock>, discrete = true): void {
  const found = findPatternBlock(clipId);
  if (!found) return;
  const next: PatternBlock = { ...found.block, ...patch };
  for (const key of Object.keys(next) as Array<keyof PatternBlock>) if (next[key] === undefined) delete next[key];
  const name = next.own?.name ?? found.clip.media.name;
  showTimeline.updateLayerClip(clipId, { media: { ...found.clip.media, name, pattern: next } }, { discrete });
}

/** An edit in the pattern editor to the block's own copy (drags coalesce). */
export function writeBlockOwn(clipId: string, pattern: LinePattern): void {
  patchPatternBlock(clipId, { own: pattern }, false);
}

/** The block gets its own copy of the preset: edits to it change only this block. */
export function makeBlockUnique(clipId: string): LinePattern | null {
  const found = findPatternBlock(clipId);
  if (!found || found.block.own) return found?.block.own ?? null;
  const preset = blockPattern(found.block, libraryOf(found.layerId));
  if (!preset) return null;
  const own = normalizeLinePattern(JSON.parse(JSON.stringify(preset)) as LinePattern);
  patchPatternBlock(clipId, { own });
  return own;
}

/** Back to the layer's preset (the block's own copy is dropped). */
export function usePresetAgain(clipId: string): void {
  patchPatternBlock(clipId, { own: undefined });
}

/** The block as long as its pattern plays once at its speed. */
export function fitBlockToPattern(clipId: string): void {
  const found = findPatternBlock(clipId);
  if (!found) return;
  const pattern = blockPattern(found.block, libraryOf(found.layerId));
  if (!pattern) return;
  const rate = found.clip.rate && found.clip.rate > 0 ? found.clip.rate : 1;
  const beats = patternTimes(pattern).length / (found.block.fit === 'stretch' ? 1 : rate);
  showTimeline.updateLayerClip(clipId, { duration: showSecondsForBeats(found.clip.startTime, beats) }, { discrete: true });
}

/** Beats into the block's pattern at show time `t` (for opening the editor at the playhead). */
export function blockBeatAt(clip: ShowLayerClip, t: number, patternLength: number): number {
  const into = Math.max(0, t - clip.startTime);
  if (clip.media.pattern?.fit === 'stretch') return Math.min(1, into / Math.max(1e-6, clip.duration)) * patternLength;
  const seconds = showSecondsForBeats(clip.startTime, 1);
  const beats = seconds > 0 ? into / seconds : 0;
  const rate = clip.rate && clip.rate > 0 ? clip.rate : 1;
  const b = beats * rate;
  return clip.media.pattern?.fit === 'loop' ? b % Math.max(1e-6, patternLength) : Math.min(b, patternLength);
}
