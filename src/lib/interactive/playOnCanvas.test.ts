import { describe, expect, it } from 'vitest';
import { canvasPointToLayer, playPointer } from './playOnCanvas';

const full = { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 } };
const canvas = { x: 100, y: 50, width: 800, height: 450 };

describe('Play on canvas', () => {
  it('maps the viewport through the layer warp to its own output space', () => {
    expect(canvasPointToLayer(100, 50, canvas, full)).toEqual({ x: 0, y: 0 });
    expect(canvasPointToLayer(500, 275, canvas, full)).toEqual({ x: 0.5, y: 0.5 });
    // A layer warped into the right half, its top pulled in: the middle of its quad.
    const warped = { topLeft: { x: 0.5, y: 0.9 }, topRight: { x: 1, y: 1 }, bottomLeft: { x: 0.5, y: 0 }, bottomRight: { x: 1, y: 0.1 } };
    const p = canvasPointToLayer(100 + 0.75 * 800, 50 + 0.5 * 450, canvas, warped)!;
    expect(p.x).toBeCloseTo(0.5, 2);
    expect(p.y).toBeCloseTo(0.5, 2);
    // Off the layer: nothing.
    expect(canvasPointToLayer(100 + 0.25 * 800, 275, canvas, warped)).toBeNull();
  });

  it('stops every event it takes, so nothing reaches the mapping or its warp handles', () => {
    const calls: string[] = [];
    const event = { clientX: 510, clientY: 300, stopPropagation: () => calls.push('stop'), stopImmediatePropagation: () => calls.push('stopImmediate'), preventDefault: () => calls.push('prevent') };
    const pointers = playPointer(event, { left: 10, top: 25 }, canvas, full, 'vortex');
    expect(calls.sort()).toEqual(['prevent', 'stop', 'stopImmediate']);
    expect(pointers).toEqual([{ id: 'canvas', point: { x: 0.5, y: 0.5 }, strength: 1, mode: 'vortex' }]);
    // Off the layer it is still stopped: the warp handles never see a play gesture.
    const off = { ...event, clientX: 0, clientY: 0 };
    calls.length = 0;
    expect(playPointer(off, { left: 10, top: 25 }, canvas, full, 'push')).toEqual([]);
    expect(calls).toContain('stop');
  });
});
