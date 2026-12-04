/**
 * Lines that trace a layer's edges follow the layer as the frame shows it:
 * corners moved by keyframes, the Timeline or live values carry the lines.
 */
import { describe, expect, it } from 'vitest';
import { createLayer, createLinesLayer } from '../types';
import { traceLayers } from './linkedLines';
import { followLinkedLines } from './linkedLines';

function wall() {
  const l = createLayer('wall', 'Wall', 'media');
  l.corners = { topLeft: { x: 0.1, y: 0.9 }, topRight: { x: 0.6, y: 0.9 }, bottomLeft: { x: 0.1, y: 0.2 }, bottomRight: { x: 0.6, y: 0.2 } };
  return l;
}

describe('followLinkedLines', () => {
  it('moves traced lines with the frame\'s corners and leaves the stored layers alone', () => {
    const layer = wall();
    const lines = createLinesLayer('lines', 'Lines 1');
    lines.linesContent = { ...lines.linesContent!, elements: traceLayers([layer], 'edges', lines.corners) };
    const stored = JSON.stringify(lines.linesContent);
    // The Timeline moves the wall's top-left corner this frame.
    const animated = { ...layer, corners: { ...layer.corners, topLeft: { x: 0.3, y: 0.95 } } };
    const out = followLinkedLines([animated, lines]);
    const top = out[1].linesContent!.elements[0].shape;
    expect(top.type === 'pointClick' && top.points[0].x).toBeCloseTo(0.3, 3);
    expect(JSON.stringify(lines.linesContent)).toBe(stored);
  });

  it('returns the same list when nothing is linked or nothing moved', () => {
    const layer = wall();
    const plain = createLinesLayer('plain', 'Lines 2');
    const list = [layer, plain];
    expect(followLinkedLines(list)).toBe(list);
    const lines = createLinesLayer('lines', 'Lines 1');
    lines.linesContent = { ...lines.linesContent!, elements: traceLayers([layer], 'edges', lines.corners) };
    const still = [layer, lines];
    expect(followLinkedLines(still)).toBe(still);
  });
});
