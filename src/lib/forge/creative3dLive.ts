// A creative layer's Apparition 3D scene: a lyric look's pieces, or the
// layer's own (creative3d.ts). Lines and Light Painting read no animation
// state here: their 2D graph renders it into their emission source.
import type { Layer } from '../types';
import { creative3dForgeParams, creative3dSettings } from './creative3d';
import { lyric3dForgeParams } from './lyric3d';

export function creative3dLayerParams(layer: Layer): Record<string, unknown> {
  // A timed lyric block with a lyric look: its letters as pieces (lyric3d.ts).
  if (layer.type === 'text') {
    const settings = creative3dSettings(layer);
    const lyric = settings ? lyric3dForgeParams(layer, settings) : null;
    if (lyric) return lyric;
  }
  // Lines and Light Painting: the shapes; their own 2D frame lights them.
  return creative3dForgeParams(layer);
}
