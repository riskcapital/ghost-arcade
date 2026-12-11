/**
 * Pattern states for a Light Paint scene layer: a pattern played or parked
 * live from its panel, else a pattern block on the Timeline.
 */
import type { Layer } from '../types';
import { showCopyPieceId } from '../show/tracks/showTrackScene';
import { livePatternStates } from './patternPlayback';
import { timelinePatternStates } from './patternTimeline';
import { strokesAsElements } from './patternHost';
import type { PatternLineState } from './patternEval';

export function paintPatternStates(layer: Layer, nowBeat: number): Map<string, PatternLineState> | null {
  const content = layer.lightPaintingContent;
  if (!content) return null;
  const live = content.patterns?.length || layer._showClipId ? strokesAsElements(content.strokes) : null;
  if (!live) return null;
  return livePatternStates(showCopyPieceId(layer.id) ?? layer.id, content, live, nowBeat)
    ?? timelinePatternStates(layer, live);
}
