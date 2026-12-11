/**
 * Putting a Lines layer's pattern on the Timeline: a pattern block on the
 * layer's row (made when it has none), or on a layer the show adds over it
 * (an added row plays at the same time: the two patterns add up). The block
 * starts as long as the pattern, in the show's beats.
 */
import { get } from 'svelte/store';
import { project } from '../stores/layers';
import { showTimeline } from '../stores/showTimeline';
import { showToast } from '../stores/errorToast';
import { clipEnd } from '../show/tracks/showTrackEval';
import { normalizeLinePatterns } from './patternModel';
import { patternBlockMedia } from './patternBlock';
import { patternHostKind, rawPatternsOf } from './patternHost';
import { patternTimes } from './patternPlayback';
import { showSecondsForBeats } from './patternTimeline';

/** What a pattern row in the Lines panel puts on a drag. */
export const PATTERN_DRAG_TYPE = 'application/x-ghost-line-pattern';

export interface PatternDragPayload {
  layerId: string;
  patternId: string;
}

export function readPatternDrag(dt: DataTransfer): PatternDragPayload | null {
  const raw = dt.getData(PATTERN_DRAG_TYPE);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PatternDragPayload>;
    return typeof p.layerId === 'string' && typeof p.patternId === 'string' ? { layerId: p.layerId, patternId: p.patternId } : null;
  } catch {
    return null;
  }
}

/** Place a pattern block at `at` (default: the playhead). Returns its id. */
export function placePatternBlock(layerId: string, patternId: string, at?: number, trackId?: string | null): string | null {
  const layer = (get(project)?.layers ?? []).find((l) => l.id === layerId);
  if (!layer || !patternHostKind(layer)) return null;
  const pattern = normalizeLinePatterns(rawPatternsOf(layer)).find((p) => p.id === patternId);
  if (!pattern) return null;
  // The panel's button puts it on the Timeline (not the Show document).
  if (trackId === undefined && get(showTimeline).doc !== 'timeline') showTimeline.activateDoc('timeline', { quiet: true });
  const tracks = get(showTimeline).layerTracks;
  const onOwn = trackId ? tracks.find((t) => t.id === trackId && t.layerId === layerId) : undefined;
  const own = onOwn ?? tracks.find((t) => t.layerId === layerId && !t.subRow);
  const rowId = own?.id ?? showTimeline.addLayerTrack(layer);
  if (!rowId) return null;
  if (trackId && trackId !== rowId) showToast(`${pattern.name} went on ${layer.name}'s row: a pattern plays on its own layer.`, 'info');
  const start = Math.max(0, at ?? get(showTimeline).currentTime);
  const media = patternBlockMedia(pattern);
  const opts = (from: number) => ({ duration: showSecondsForBeats(from, patternTimes(pattern).length), label: pattern.name });
  let clipId = showTimeline.addLayerClip(rowId, media, start, opts(start));
  if (!clipId) {
    const track = get(showTimeline).layerTracks.find((t) => t.id === rowId);
    const end = track?.clips.length ? Math.max(...track.clips.map(clipEnd)) : 0;
    clipId = showTimeline.addLayerClip(rowId, media, end, opts(end));
    if (clipId) showToast('No room there: the block went after the last one on the row.', 'info');
  }
  return clipId;
}
