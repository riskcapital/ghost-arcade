import { describe, expect, it } from 'vitest';
import { createLayer, createMeshGrid } from '../types';
import { layerSides, linkedLinesUpdates, refreshLinkedLines, traceLayers } from './linkedLines';
import { lineRenderEdges, lineShapeRenderPoints } from './geometry';
import { createDefaultLinesContent } from './types';

function quadLayer(id: string) {
  const l = createLayer(id, 'Wall', 'media');
  l.corners = { topLeft: { x: 0.1, y: 0.9 }, topRight: { x: 0.6, y: 0.85 }, bottomLeft: { x: 0.15, y: 0.2 }, bottomRight: { x: 0.55, y: 0.25 } };
  return l;
}

describe('linked lines', () => {
  it('splits a corner-pinned layer into its four sides, clockwise from top left', () => {
    const sides = layerSides(quadLayer('a'))!;
    expect(sides.sides).toHaveLength(4);
    expect(sides.sides[0][0]).toEqual({ x: 0.1, y: 0.9 });
    expect(sides.sides[0].at(-1)).toEqual({ x: 0.6, y: 0.85 });
    expect(sides.sides[3].at(-1)).toEqual({ x: 0.1, y: 0.9 });
  });

  it('traces a line per edge or one closed outline with its corners marked', () => {
    const layer = quadLayer('a');
    const edges = traceLayers([layer], 'edges');
    expect(edges).toHaveLength(4);
    expect(edges.map((e) => e.link?.edge)).toEqual([0, 1, 2, 3]);
    expect(edges.every((e) => e.group === 'Wall')).toBe(true);
    const [outline] = traceLayers([layer], 'outline');
    expect(outline.shape.type).toBe('pointClick');
    if (outline.shape.type !== 'pointClick') return;
    expect(outline.shape.closed).toBe(true);
    expect(outline.shape.points).toHaveLength(4);
    expect(outline.shape.corners).toEqual([0, 1, 2, 3]);
    const unlinked = traceLayers([layer], 'edges', undefined, false);
    expect(unlinked.every((e) => !e.link)).toBe(true);
  });

  it('follows the layer when a corner moves, and leaves it when unchanged', () => {
    const layer = quadLayer('a');
    const lines = createLayer('L', 'Lines', 'lines');
    lines.linesContent = { ...createDefaultLinesContent(), elements: traceLayers([layer], 'edges') };
    expect(linkedLinesUpdates([layer, lines])).toEqual([]);
    const moved = { ...layer, corners: { ...layer.corners, topRight: { x: 0.7, y: 0.8 } } };
    const updates = linkedLinesUpdates([moved, lines]);
    expect(updates).toHaveLength(1);
    const els = updates[0][1].elements;
    const first = els[0].shape.points;
    expect(first.at(-1)).toEqual({ x: 0.7, y: 0.8 });
    expect(els[1].shape.points[0]).toEqual({ x: 0.7, y: 0.8 });
    // The bottom edge did not move.
    expect(els[2]).toBe(lines.linesContent.elements[2]);
  });

  it('undoes the lines layer own corner pin', () => {
    const layer = quadLayer('a');
    const content = { ...createDefaultLinesContent(), elements: traceLayers([layer], 'edges') };
    // Lines layer squeezed into the left half: canvas x 0.1 is x 0.2 in its picture.
    const half = { topLeft: { x: 0, y: 1 }, topRight: { x: 0.5, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 0.5, y: 0 } };
    const next = refreshLinkedLines(content, [layer], half)!;
    expect(next.elements[0].shape.points[0].x).toBeCloseTo(0.2, 6);
    expect(next.elements[0].shape.points[0].y).toBeCloseTo(0.9, 6);
  });

  it('a mesh side is many points but one border edge', () => {
    const layer = quadLayer('a');
    layer.warpMode = 'mesh';
    layer.meshGrid = createMeshGrid(3, 3);
    const sides = layerSides(layer)!;
    expect(sides.sides[0].length).toBeGreaterThan(4);
    const [outline] = traceLayers([layer], 'outline');
    const rendered = lineShapeRenderPoints(outline, 1920, 1080);
    const edges = lineRenderEdges(outline, rendered, true, 1920, 1080);
    expect(new Set(edges)).toEqual(new Set([0, 1, 2, 3]));
  });
});

describe('render edges', () => {
  it('numbers each placed segment of a point-click line, and a freehand line as one', () => {
    const [outline] = traceLayers([quadLayer('a')], 'outline');
    const rendered = lineShapeRenderPoints(outline, 1920, 1080);
    expect(lineRenderEdges(outline, rendered, true, 1920, 1080)).toEqual([0, 1, 2, 3]);
  });
});

describe('linked lines keep the user\'s shape settings when the layer moves', () => {
  it('keeps Closed and the corner style on a re-pin', () => {
    const layer = quadLayer('a');
    const [outline] = traceLayers([layer], 'outline');
    if (outline.shape.type !== 'pointClick') throw new Error('point-click expected');
    outline.shape = { ...outline.shape, closed: false, cornerStyle: 'rounded', cornerRadius: 12 };
    const content = { ...createDefaultLinesContent(), elements: [outline] };
    const moved = { ...layer, corners: { ...layer.corners, topLeft: { x: 0.05, y: 0.95 } } };
    const next = refreshLinkedLines(content, [moved])!;
    const shape = next.elements[0].shape;
    expect(shape.type === 'pointClick' && [shape.closed, shape.cornerStyle, shape.cornerRadius]).toEqual([false, 'rounded', 12]);
  });
});
