// A creative layer's Apparition 3D scene: a lyric look's pieces, a Text
// layer's own letters (text3d.ts), or the layer's own (creative3d.ts).
// Lines and Light Painting read no animation state here: their 2D graph
// renders it into their emission source.
import type { Layer } from '../types';
import { creative3dForgeParams, creative3dSettings } from './creative3d';
import { lyric3dForgeParams } from './lyric3d';
import { text3dForgeParams } from './text3d';

export function creative3dLayerParams(layer: Layer): Record<string, unknown> {
  if (layer.type === 'text' && layer.textContent) {
    const settings = creative3dSettings(layer);
    if (settings) {
      // A timed lyric block with a lyric look: its letters as pieces (lyric3d.ts).
      const lyric = lyric3dForgeParams(layer, settings);
      if (lyric) return lyric;
      // Otherwise the text's own animation, tiles, reader and highlight move its letters.
      return text3dForgeParams(layer, settings);
    }
  }
  // Lines and Light Painting: the shapes; their own 2D frame lights them.
  return creative3dForgeParams(layer);
}
