/**
 * GPU shaders becoming Specters: a layer saved with one of the rebuilt
 * instruments on a GPU Shader layer (`type: 'gpu'`) opens on an Apparition
 * 3D layer, the Specters' layer kind. Nothing else about it changes: its id,
 * shader id, settings, look, mapping, masks, effects, keyframes, Timeline
 * blocks and MIDI mappings (which address the layer id and `map:gpu:<key>`)
 * all carry over. The settings already mean the same thing to the Specter
 * (forge/planetScene.ts keeps every old key).
 *
 * Runs on the loaded copy only: the file on disk changes when the person
 * saves. `specterVersion` marks a migrated layer, so a second pass is a no-op.
 */
import { isUpgradedSpecterId } from '$lib/forge/apparition';

export const SPECTER_MIGRATION_VERSION = 1;

type StoredLayer = { type?: unknown; gpuLayerContent?: { shaderId?: unknown; specterVersion?: number; [key: string]: unknown } | null };

export function migrateGpuSpecterLayer<T extends StoredLayer>(layer: T): T {
  const content = layer?.gpuLayerContent;
  if (!layer || layer.type !== 'gpu' || !content || !isUpgradedSpecterId(String(content.shaderId ?? ''))) return layer;
  return {
    ...layer,
    type: 'apparition',
    gpuLayerContent: { ...content, specterVersion: SPECTER_MIGRATION_VERSION },
  };
}
