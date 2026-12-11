/**
 * Reading and writing a Lines layer's patterns from the editor (Mapping),
 * one undo step per change.
 */
import { get } from 'svelte/store';
import { layers, project, scheduleHistorySnapshot } from '../stores/layers';
import type { LinesContent } from '../lines/types';
import { normalizeLinePatterns, type LinePattern } from './patternModel';

export function linesContentOf(layerId: string): LinesContent | null {
  const layer = get(layers).find((l) => l.id === layerId);
  return layer?.type === 'lines' ? (layer.linesContent ?? null) : null;
}

export function writePatterns(layerId: string, patterns: LinePattern[], what = 'patterns'): void {
  const lc = linesContentOf(layerId);
  if (!lc) return;
  project.updateLayer(layerId, { linesContent: { ...lc, patterns } }, { history: false });
  scheduleHistorySnapshot(`lines:${layerId}:${what}`);
}

export function writePattern(layerId: string, pattern: LinePattern): void {
  const lc = linesContentOf(layerId);
  if (!lc) return;
  const list = normalizeLinePatterns(lc.patterns);
  writePatterns(layerId, list.map((p) => (p.id === pattern.id ? pattern : p)));
}
