/**
 * A VJ clip made from a Mapping layer (a layer dragged onto a clip slot).
 *
 * The clip carries a copy of the layer's content, so it plays the same
 * native graph the layer does (Lines, Light Painting, the Interactive
 * world, a Color fill, a Map Blocks wall, and the content kinds VJ clips
 * already had) and
 * keeps playing whatever later happens to the layer.
 */
import type { Layer } from '../types';
import type { VJClip } from '../stores/vjClipLauncher';
import { generateUUID } from '../utils/uuid';
import { mapBlocksClip } from './mapBlocksClip';

/** The drag type a Mapping layer row sets: its layer id. */
export const MAPPING_LAYER_DRAG_TYPE = 'application/x-ghost-mapping-layer';

/** Plain data only: runtime handles (textures, elements, canvases) stay behind. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, v) => {
    if (key === 'texture' || key === 'videoElement' || key === 'imageElement' || key === 'iframeElement'
      || key === 'threejsCanvas' || key === 'renderTarget' || key === 'synthVisionCanvas') return undefined;
    return v;
  })) as T;
}

/** The clip a Mapping layer becomes, or null for a layer a clip cannot play. */
export function clipFromMappingLayer(layer: Layer): VJClip | null {
  const base = { id: generateUUID(), name: layer.name, src: '', sourceLayerId: layer.id };
  switch (layer.type) {
    case 'lines':
      return layer.linesContent ? { ...base, type: 'lines', linesContent: copy(layer.linesContent) } : null;
    case 'lightpainting':
      return layer.lightPaintingContent ? { ...base, type: 'lightpainting', lightPaintingContent: copy(layer.lightPaintingContent) } : null;
    case 'map-blocks':
      // A snapshot of the wall: its own geometry and look from now on.
      return layer.mapBlocksContent
        ? mapBlocksClip({ id: base.id, name: layer.name, content: layer.mapBlocksContent, sourceLayerId: layer.id })
        : null;
    case 'color':
      return layer.colorContent ? { ...base, type: 'color', colorContent: copy(layer.colorContent) } : null;
    case 'interactive': {
      const effectSource = layer.source?.effectSource;
      if (!effectSource) return null;
      return { ...base, type: 'interactive', src: layer.source?.src ?? '', effectSource: copy(effectSource) };
    }
    case 'text':
      return layer.textContent ? { ...base, type: 'text', textContent: copy(layer.textContent) } : null;
    case 'svg':
      return layer.svgContent ? { ...base, type: 'svg', svgContent: copy(layer.svgContent) } : null;
    case 'gpu':
    case 'apparition':
      return layer.gpuLayerContent ? { ...base, type: 'gpu', gpuLayerContent: copy(layer.gpuLayerContent) } : null;
    case 'splat':
      return layer.splatContent ? { ...base, type: 'splat', splatContent: copy(layer.splatContent) } : null;
    case 'model3d':
      return layer.model3dContent ? { ...base, type: 'model3d', model3dContent: copy(layer.model3dContent) } : null;
    case 'media': {
      const source = layer.source;
      if (!source) return null;
      if (source.type === 'shader' && source.shaderCode) {
        return { ...base, type: 'shader', src: source.src ?? '', shaderCode: source.shaderCode, shaderValues: copy(source.shaderValues ?? {}) };
      }
      if ((source.type === 'video' || source.type === 'image') && source.src) {
        return { ...base, type: source.type, src: source.src, _assetRef: source._assetRef ? copy(source._assetRef) : undefined };
      }
      if (source.type === 'effect' && source.effectSource) {
        return { ...base, type: 'effect', src: source.src ?? '', effectSource: copy(source.effectSource) };
      }
      return null;
    }
    default:
      return null;
  }
}
