// The live inputs a creative layer's Apparition 3D scene reads each frame:
// a Lines layer's playing pattern, or its Timeline cue, exactly as the 2D
// lines take them (nativeRendererSync's lines route).
import type { Layer } from '../types';
import { livePatternStates } from '../patterns/patternPlayback';
import { timelinePatternStates } from '../patterns/patternTimeline';
import { showCopyPieceId } from '../show/tracks/showTrackScene';
import { launchClockPosition } from '../stores/launchClock';
import { creative3dForgeParams } from './creative3d';

export function creative3dLayerParams(layer: Layer): Record<string, unknown> {
  if (layer.type !== 'lines' || !layer.linesContent) return creative3dForgeParams(layer);
  const content = layer.linesContent;
  const beat = launchClockPosition(performance.now()).beat;
  const states = livePatternStates(showCopyPieceId(layer.id) ?? layer.id, content, content.elements ?? [], beat)
    ?? timelinePatternStates(layer, content.elements ?? []);
  return creative3dForgeParams(layer, states);
}
