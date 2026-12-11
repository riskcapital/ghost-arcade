/**
 * Reading and writing a layer's patterns from the editor (Lines and Light
 * Paint layers, see patternHost.ts), one undo step per change.
 */
import { get } from 'svelte/store';
import { layers, project, scheduleHistorySnapshot } from '../stores/layers';
import type { Layer } from '../types';
import { normalizeLinePatterns, type LinePattern } from './patternModel';
import { patternsPatch, rawPatternsOf } from './patternHost';

function layerOf(layerId: string): Layer | null {
  return get(layers).find((l) => l.id === layerId) ?? null;
}

export function writePatterns(layerId: string, patterns: LinePattern[], what = 'patterns'): void {
  const layer = layerOf(layerId);
  const patch = layer ? patternsPatch(layer, patterns) : null;
  if (!patch) return;
  project.updateLayer(layerId, patch, { history: false });
  scheduleHistorySnapshot(`${layer!.type}:${layerId}:${what}`);
}

export function writePattern(layerId: string, pattern: LinePattern): void {
  const layer = layerOf(layerId);
  if (!layer) return;
  const list = normalizeLinePatterns(rawPatternsOf(layer));
  writePatterns(layerId, list.map((p) => (p.id === pattern.id ? pattern : p)));
}
