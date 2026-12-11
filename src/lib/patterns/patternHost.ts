/**
 * The layers that hold patterns: Lines (rows are its lines) and Light Paint
 * (rows are its strokes). The editor, playback and the Timeline see both as
 * a list of line-like rows and the layer's saved patterns.
 *
 * Strokes are shown as rows with their points flipped to y-up, so the
 * direction arrows read the same way as for lines.
 */
import type { Layer, LightPaintingStroke } from '../types';
import type { LineElement, LineStroke } from '../lines/types';
import { normalizeLinePatterns, type LinePattern } from './patternModel';

export type PatternHostKind = 'lines' | 'paint';

export interface PatternHost {
  kind: PatternHostKind;
  elements: LineElement[];
  patterns: LinePattern[];
}

const strokeRows = new WeakMap<readonly LightPaintingStroke[], LineElement[]>();

/** A Light Paint layer's strokes as pattern rows (cached per strokes list). */
export function strokesAsElements(strokes: readonly LightPaintingStroke[] | undefined): LineElement[] {
  if (!strokes) return [];
  let rows = strokeRows.get(strokes);
  if (rows) return rows;
  rows = strokes
    .filter((s) => (s.points?.length ?? 0) >= 2)
    .map((s, i) => ({
      id: s.id,
      name: `Stroke ${i + 1}`,
      group: '',
      visible: s.visible !== false,
      shape: { type: 'freehand', points: s.points.map((p) => ({ x: p.x, y: 1 - p.y })), closed: false },
      stroke: {
        type: s.brush?.type ?? 'glow',
        color: [...(s.brush?.color ?? [255, 255, 255]).map((c) => c / 255), 1],
        width: s.brush?.size ?? 20,
      } as unknown as LineStroke,
      position: { x: 0, y: 0 },
    }) as unknown as LineElement);
  strokeRows.set(strokes, rows);
  return rows;
}

export function patternHostKind(layer: Pick<Layer, 'type'> | null | undefined): PatternHostKind | null {
  return layer?.type === 'lines' ? 'lines' : layer?.type === 'lightpainting' ? 'paint' : null;
}

/** The raw saved patterns of a layer (unnormalized: the renderer reads them every frame). */
export function rawPatternsOf(layer: Layer | null | undefined): LinePattern[] | undefined {
  if (layer?.type === 'lines') return layer.linesContent?.patterns;
  if (layer?.type === 'lightpainting') return layer.lightPaintingContent?.patterns;
  return undefined;
}

export function patternHostOf(layer: Layer | null | undefined): PatternHost | null {
  const kind = patternHostKind(layer);
  if (!kind || !layer) return null;
  const elements = kind === 'lines'
    ? layer.linesContent?.elements ?? []
    : strokesAsElements(layer.lightPaintingContent?.strokes);
  return { kind, elements, patterns: normalizeLinePatterns(rawPatternsOf(layer)) };
}

/** The layer patch that saves `patterns` on it. */
export function patternsPatch(layer: Layer, patterns: LinePattern[]): Partial<Layer> | null {
  if (layer.type === 'lines' && layer.linesContent) return { linesContent: { ...layer.linesContent, patterns } };
  if (layer.type === 'lightpainting' && layer.lightPaintingContent) return { lightPaintingContent: { ...layer.lightPaintingContent, patterns } };
  return null;
}
