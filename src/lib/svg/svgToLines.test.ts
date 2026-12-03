import { describe, expect, it } from 'vitest';
import { svgToLineElements } from './svgToLines';

describe('SVG to Lines', () => {
  it('turns each outline into a line in the layer space, fitted, y up, with its colour', () => {
    const svg = `<svg viewBox="0 0 100 100"><rect x="0" y="0" width="100" height="40" fill="#ff0000"/><circle cx="50" cy="80" r="10" fill="#003300"/></svg>`;
    const { elements } = svgToLineElements(svg, 1);
    expect(elements).toHaveLength(2);
    const all = elements.flatMap((e) => e.shape.points);
    expect(Math.min(...all.map((p) => p.x))).toBeGreaterThan(0.1);
    expect(Math.max(...all.map((p) => p.x))).toBeLessThan(0.9);
    /* The rect is at the top of the SVG, so its points are the high ones (y up). */
    const rect = elements.find((e) => e.shape.points.length === 4)!;
    const circle = elements.find((e) => e.shape.points.length > 4)!;
    expect(Math.min(...rect.shape.points.map((p) => p.y))).toBeGreaterThan(Math.max(...circle.shape.points.map((p) => p.y)));
    expect((rect.stroke as { color: number[] }).color).toEqual([1, 0, 0, 1]);
    expect((circle.stroke as { color: number[] }).color).toEqual([0, 1, 0, 1]);
    expect(rect.shape.type === 'pointClick' && rect.shape.closed).toBe(true);
  });

  it('keeps within the Lines layer limits', () => {
    const shapes = Array.from({ length: 60 }, (_, i) => `<circle cx="${(i % 10) * 20}" cy="${Math.floor(i / 10) * 20}" r="${5 + (i % 7)}"/>`).join('');
    const { elements, dropped } = svgToLineElements(`<svg viewBox="0 0 200 120">${shapes}</svg>`);
    expect(elements.length).toBeLessThanOrEqual(32);
    expect(dropped).toBe(28);
    expect(elements.reduce((n, e) => n + e.shape.points.length, 0)).toBeLessThanOrEqual(2048);
  });
});
