// The live inputs a creative layer's Apparition 3D scene reads each frame:
// a Lines layer's playing pattern, or its Timeline cue, exactly as the 2D
// lines take them (nativeRendererSync's lines route).
import type { Layer } from '../types';
import { livePatternStates } from '../patterns/patternPlayback';
import { timelinePatternStates } from '../patterns/patternTimeline';
import { showCopyPieceId } from '../show/tracks/showTrackScene';
import { launchClockPosition } from '../stores/launchClock';
import { creative3dForgeParams, creative3dSettings } from './creative3d';
import { lyric3dForgeParams } from './lyric3d';

export function creative3dLayerParams(layer: Layer): Record<string, unknown> {
  // A timed lyric block with a lyric look: its letters as pieces (lyric3d.ts).
  if (layer.type === 'text') {
    const settings = creative3dSettings(layer);
    const lyric = settings ? lyric3dForgeParams(layer, settings) : null;
    if (lyric) return lyric;
  }
  if (layer.type !== 'lines' || !layer.linesContent) return creative3dForgeParams(layer);
  const content = layer.linesContent;
  const beat = launchClockPosition(performance.now()).beat;
  const states = livePatternStates(showCopyPieceId(layer.id) ?? layer.id, content, content.elements ?? [], beat)
    ?? timelinePatternStates(layer, content.elements ?? []);
  return creative3dForgeParams(layer, states);
}
