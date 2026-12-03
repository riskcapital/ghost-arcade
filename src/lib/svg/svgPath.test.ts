import { describe, expect, it } from 'vitest';
import { arcToCubics, parsePathData, rectContour, svgLength } from './svgPath';

const maxDev = (pts: { x: number; y: number }[], cx: number, cy: number, r: number) =>
  Math.max(...pts.map((p) => Math.abs(Math.hypot(p.x - cx, p.y - cy) - r)));

describe('svgPath', () => {
  it('draws an arc as a curve that stays on its circle (not a straight line)', () => {
    const [c] = parsePathData('M0,0 A50,50 0 0 1 100,0', 0.05);
    expect(c.points.length).toBeGreaterThan(8);
    expect(maxDev(c.points, 50, 0, 50)).toBeLessThan(0.2);
    /* sweep 1 from (0,0) to (100,0) in SVG's y-down space goes through y < 0 */
    expect(Math.min(...c.points.map((p) => p.y))).toBeCloseTo(-50, 0);
  });

  it('reads compact arc flags and run-on numbers', () => {
    const a = parsePathData('M0 0a50 50 0 01100 0', 0.05)[0];
    const b = parsePathData('M0 0a50 50 0 0 1 100 0', 0.05)[0];
    expect(a.points.at(-1)).toEqual(b.points.at(-1));
    expect(a.points.length).toBe(b.points.length);
    const c = parsePathData('M1.5.5L2.5.5', 0.1)[0];
    expect(c.points).toEqual([{ x: 1.5, y: 0.5 }, { x: 2.5, y: 0.5 }]);
  });

  it('scales up radii that are too small, and treats large-arc/sweep correctly', () => {
    const cubics = arcToCubics({ x: 0, y: 0 }, 10, 10, 0, true, true, { x: 100, y: 0 });
    expect(cubics.length).toBeGreaterThan(0);
    expect(cubics.at(-1)![2]).toEqual({ x: 100, y: 0 });
    const big = parsePathData('M0,0 A50,50 0 1 0 0,1', 0.05)[0];
    /* a near-full circle */
    expect(Math.max(...big.points.map((p) => p.x)) - Math.min(...big.points.map((p) => p.x))).toBeGreaterThan(95);
  });

  it('keeps holes as separate subpaths and starts a new one after Z', () => {
    const cs = parsePathData('M0,0 H10 V10 H0 Z M3,3 H7 V7 H3 Z');
    expect(cs).toHaveLength(2);
    expect(cs.every((c) => c.closed)).toBe(true);
    const after = parsePathData('M0,0 L10,0 L10,10 Z L5,5 L0,5');
    expect(after).toHaveLength(2);
    expect(after[1].points[0]).toEqual({ x: 0, y: 0 });
  });

  it('rounds rectangle corners', () => {
    const r = rectContour(0, 0, 100, 50, 10, 0, 0.05)!;
    expect(r.points.length).toBeGreaterThan(8);
    expect(r.points.some((p) => p.x === 0 && p.y === 0)).toBe(false);
    expect(Math.min(...r.points.map((p) => p.x))).toBeCloseTo(0, 5);
  });

  it('reads CSS lengths', () => {
    expect(svgLength('100px')).toBe(100);
    expect(svgLength('12pt')).toBeCloseTo(16);
    expect(svgLength('1in')).toBe(96);
    expect(svgLength('50%', 0, 400)).toBe(200);
    expect(svgLength('2.54cm')).toBeCloseTo(96);
    expect(svgLength('auto', 7)).toBe(7);
    expect(svgLength(undefined, 3)).toBe(3);
  });
});

import { fitToPointBudget, simplifyPoints } from './svgPath';
import { parseSvgNativeContours } from '../renderer/svgNative';

describe('point budget', () => {
  it('drops points on straight runs and fits a budget without dropping shapes', () => {
    const line = Array.from({ length: 50 }, (_, i) => ({ x: i, y: 0 }));
    expect(simplifyPoints(line, 0.01, false)).toHaveLength(2);
    const circles = Array.from({ length: 40 }, (_, k) => parsePathData(`M${k * 30},0 a10,10 0 1 0 0.01,0 Z`, 0.001)[0]);
    const fitted = fitToPointBudget(circles, 800, 1200);
    expect(fitted).toHaveLength(40);
    expect(fitted.reduce((n, c) => n + c.points.length, 0)).toBeLessThanOrEqual(800);
  });
  it('native parser: arcs, rounded rects and unit lengths come through', () => {
    const svg = `<svg viewBox="0 0 200 100"><rect x="10px" y="10" width="50%" height="80" rx="12"/><path d="M150 50 a25 25 0 1 1 0.1 0z"/><circle cx="20" cy="20" r="2mm"/></svg>`;
    const cs = parseSvgNativeContours(svg);
    expect(cs).toHaveLength(3);
    const rect = cs[0].points;
    expect(Math.max(...rect.map((p) => p.x))).toBeCloseTo(110, 3);
    expect(rect.length).toBeGreaterThan(8);
    const ring = cs[1].points;
    expect(Math.max(...ring.map((p) => p.y)) - Math.min(...ring.map((p) => p.y))).toBeGreaterThan(45);
    const circ = cs[2].points;
    expect(Math.max(...circ.map((p) => p.x)) - 20).toBeCloseTo(2 * 96 / 25.4, 1);
  });
});
