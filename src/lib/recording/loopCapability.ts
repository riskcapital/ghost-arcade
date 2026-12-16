/**
 * Stage loop capability classifier for Render to Video.
 *
 * Enforces the honest-loop rule: Ghost Arcade only advertises an
 * "Exact Mathematical Loop · Zero Seam" when every visible active layer on
 * stage supports exact harmonic closure (`exactLoop: true` Apparition
 * Specters). Any 2D ISF shader, chaotic fluid/MPM simulation, video, or live
 * source automatically selects "Blended Loop (Crossfade)" and names the exact
 * layers that require a crossfade at the seam.
 */
import type { Layer } from '$lib/types';
import { getShaderDef } from '$lib/renderer/gpuShaderCatalog';
import { STAGE_SHADER_ID, stageSystems } from '$lib/forge/apparitionStage';

export type LoopExportMode = 'exact' | 'blended';

export interface StageLoopCapability {
  mode: LoopExportMode;
  badge: string;
  reason: string;
  unsupportedLayers: string[];
}

export function classifyStageLoopCapability(layers: readonly Layer[]): StageLoopCapability {
  const visible = layers.filter((l) => l && l.visible !== false && (l.opacity ?? 1) > 0.001);
  if (visible.length === 0) {
    return {
      mode: 'blended',
      badge: 'Blended Loop (Crossfade)',
      reason: 'Add an Apparition Specter layer to enable exact mathematical loop export.',
      unsupportedLayers: [],
    };
  }

  const unsupported: string[] = [];
  for (const layer of visible) {
    if (layer.type === 'gpu') {
      const shaderId = String(layer.gpuLayerContent?.shaderId ?? '').trim().toLowerCase();
      if (shaderId === STAGE_SHADER_ID) {
        const systems = stageSystems((layer.gpuLayerContent?.params ?? {}) as Record<string, unknown>);
        if (systems.length === 0) {
          unsupported.push(layer.name || 'Apparition Stage (empty)');
          continue;
        }
        const nonExact = systems.filter((s) => !getShaderDef(s.system)?.exactLoop);
        if (nonExact.length > 0) {
          unsupported.push(`${layer.name || 'Apparition Stage'} (${nonExact.map((s) => s.system).join(', ')})`);
        }
        continue;
      }
      const def = getShaderDef(shaderId);
      if (shaderId === 'forge-mercurial') {
        // Stateful plankton, 4D splats and simulated smoke need a crossfade.
        const p = { ...def?.defaultParams, ...layer.gpuLayerContent?.params };
        if (p.grains === 0 && p.spores === 0 && !p.smokeEnabled) continue;
      }
      if (def?.exactLoop) continue;
      unsupported.push(layer.name || def?.label || shaderId || 'GPU layer');
      continue;
    }
    unsupported.push(layer.name || layer.type);
  }

  if (unsupported.length === 0) {
    return {
      mode: 'exact',
      badge: 'Exact Mathematical Loop · Zero Seam',
      reason: 'All visible layers are exact-loop Apparition Specters (harmonic frequencies + circular haze).',
      unsupportedLayers: [],
    };
  }

  return {
    mode: 'blended',
    badge: 'Blended Loop (Crossfade)',
    reason: `Uses a smooth crossfade at the seam because stage includes: ${unsupported.join(', ')}.`,
    unsupportedLayers: unsupported,
  };
}
