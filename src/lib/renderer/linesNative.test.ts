import { describe, it, expect } from 'vitest';
import { buildLinesNativeComputeGraph, lineHasSharpJoins } from './linesNative';
import { createDefaultLinesContent, createDefaultPointClickLine, createLineElement } from '../lines/types';

/** The packed per-line table (13 vec4s per line), from the graph's storage buffer. */
function elementTable(graph: ReturnType<typeof buildLinesNativeComputeGraph>): ArrayLike<number> {
  const buffer = graph.config.buffers.find((b: any) => String(b.id).endsWith(':elements')) as any;
  return buffer.initial_f32 as ArrayLike<number>;
}


function packFirst(stroke: any) {
  const el = createLineElement(createDefaultPointClickLine([{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]));
  el.stroke = stroke;
  const content = { ...createDefaultLinesContent(), elements: [el] };
  const graph = buildLinesNativeComputeGraph({ content, width: 1000, height: 500, time: 0 } as any);
  const data = Array.from(elementTable(graph));
  const e = 0;
  return { p: data.slice(e + 8, e + 16), totalLen: data[e + 26] };
}

describe('native lines dashed / dotted', () => {
  it('reads Dash / Gap in the panel units (tenths of the line), not pixels', () => {
    const { p, totalLen } = packFirst({ type: 'dashed', color: [1, 1, 1, 1], width: 3, dashLength: 0.3, gapLength: 0.2, animated: true, animationSpeed: 1 });
    expect(totalLen).toBeCloseTo(1000);
    expect(p[0]).toBeCloseTo(30);   // 0.3 × 1000 px / 10
    expect(p[1]).toBeCloseTo(20);
    // Animated speed 1 scrolls a tenth of the line per second, as in WebGL.
    expect(p[3]).toBeCloseTo(100);
  });

  it('dotted packs dot length and dot-to-dot period in pixels', () => {
    const { p } = packFirst({ type: 'dotted', color: [1, 1, 1, 1], width: 3, dotSize: 0.1, spacing: 0.15, animated: false, animationSpeed: 1 });
    expect(p[0]).toBeCloseTo(10);
    expect(p[1]).toBeCloseTo(25);
  });
});

describe('native lines corner style', () => {
  const pts = [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.8, y: 0.8 }];
  const sharpFlag = (cornerStyle: 'sharp' | 'rounded' | 'chamfer') => {
    const el = createLineElement(createDefaultPointClickLine(pts));
    el.shape = { ...el.shape, cornerStyle } as typeof el.shape;
    const content = { ...createDefaultLinesContent(), elements: [el] };
    const graph = buildLinesNativeComputeGraph({ content, width: 1000, height: 500, time: 0 } as any);
    const data = Array.from(elementTable(graph));
    return data[35];
  };

  it('packs the mitred-joins flag for Sharp and Chamfer, not for Rounded', () => {
    expect(sharpFlag('sharp')).toBe(1);
    expect(sharpFlag('chamfer')).toBe(1);
    expect(sharpFlag('rounded')).toBe(0);
  });

  it('only point-click lines join mitred; freehand stays smooth', () => {
    expect(lineHasSharpJoins({ shape: { type: 'pointClick', cornerStyle: 'sharp' } })).toBe(true);
    expect(lineHasSharpJoins({ shape: { type: 'pointClick' } })).toBe(true);
    expect(lineHasSharpJoins({ shape: { type: 'pointClick', cornerStyle: 'rounded' } })).toBe(false);
    expect(lineHasSharpJoins({ shape: { type: 'freehand', cornerStyle: 'sharp' } })).toBe(false);
  });
});
