/**
 * Opening the pattern editor: in the bottom drawer slot in Map, floating over
 * the bottom of the window in the Timeline (PatternEditorHost.svelte). From a
 * Timeline block it edits the block's own copy when it has one (`clipId`),
 * else the layer's preset, and parks at `atBeat`.
 */
import { openBottomDrawer } from '../../workspaces/bottomDrawer';
import { PATTERN_DRAWER_ID } from '../../patterns/patternLabels';
import PatternEditorDrawer from './PatternEditorDrawer.svelte';
import { get } from 'svelte/store';
import { showTimeline } from '../../stores/showTimeline';
import { showToast } from '../../stores/errorToast';
import { blockPattern } from '../../patterns/patternBlock';
import { blockBeatAt, findPatternBlock, libraryOf } from '../../patterns/patternBlockEdits';
import { patternTimes } from '../../patterns/patternPlayback';

export interface PatternEditorTarget {
  layerId: string;
  patternId: string;
  /** A Timeline block whose own copy is edited. */
  clipId?: string;
  /** Park the playhead here on open (beats into the pattern). */
  atBeat?: number;
}

export function openPatternEditor(target: PatternEditorTarget): void {
  openBottomDrawer({ id: PATTERN_DRAWER_ID, component: PatternEditorDrawer, props: { ...target }, height: 330, workspaces: ['map'] });
}

/** A pattern block double-clicked on the Timeline: its pattern, at the playhead. */
export function openBlockPattern(clipId: string): boolean {
  const found = findPatternBlock(clipId);
  if (!found) return false;
  const pattern = blockPattern(found.block, libraryOf(found.layerId));
  if (!pattern) {
    showToast('This block\'s pattern was deleted from its Lines layer.', 'warning');
    return false;
  }
  const t = get(showTimeline).currentTime;
  const inside = t >= found.clip.startTime && t < found.clip.startTime + found.clip.duration;
  const atBeat = inside ? blockBeatAt(found.clip, t, patternTimes(pattern).length) : 0;
  openPatternEditor({ layerId: found.layerId, patternId: found.block.patternId, clipId, atBeat });
  return true;
}
