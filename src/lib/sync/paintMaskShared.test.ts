import { describe, expect, it } from 'vitest';
import { decodePaintPoints, encodePaintPoints, inverseCornerQuad, paintMaskAlpha, paintPointSpacingOk, readPaintMask, readPaintStroke, type PaintMaskStroke } from './paintMaskShared';

const stroke = (over: Partial<PaintMaskStroke> = {}, pts = [{ x: 0.3, y: 0.5 }, { x: 0.7, y: 0.5 }]): PaintMaskStroke =>
  ({ id: 's1', mode: 'erase', rx: 0.1, ry: 0.1, softness: 0, opacity: 1, points: encodePaintPoints(pts), ...over });
const at = (a: Float32Array, size: number, x: number, y: number) => a[Math.floor(y * size) * size + Math.floor(x * size)];

describe('painted mask strokes (shared by the desktop and the iPad)', () => {
  it('points survive encoding to within a 16-bit step, off-canvas ones included', () => {
    const pts = [{ x: 0, y: 0 }, { x: 0.5, y: 0.25 }, { x: 1.1, y: -0.2 }];
    const back = decodePaintPoints(encodePaintPoints(pts));
    back.forEach((p, i) => { expect(p.x).toBeCloseTo(pts[i].x, 4); expect(p.y).toBeCloseTo(pts[i].y, 4); });
  });

  it('an erase stroke hides its path and leaves the rest; restore brings it back; opacity is laid on once', () => {
    const size = 64;
    const erased = paintMaskAlpha({ strokes: [stroke()] }, size);
    expect(at(erased, size, 0.5, 0.5)).toBe(0);
    expect(at(erased, size, 0.5, 0.1)).toBe(1);
    const restored = paintMaskAlpha({ strokes: [stroke(), stroke({ id: 's2', mode: 'restore' }, [{ x: 0.5, y: 0.5 }])] }, size);
    expect(at(restored, size, 0.5, 0.5)).toBeCloseTo(1);
    expect(at(restored, size, 0.32, 0.5)).toBe(0);
    const faint = paintMaskAlpha({ strokes: [stroke({ opacity: 0.4 })] }, size);
    expect(at(faint, size, 0.4, 0.5)).toBeCloseTo(0.6, 5);
    expect(at(faint, size, 0.6, 0.5)).toBeCloseTo(0.6, 5);
  });

  it('a soft brush falls off towards its edge', () => {
    const size = 128;
    const a = paintMaskAlpha({ strokes: [stroke({ softness: 1 }, [{ x: 0.5, y: 0.5 }])] }, size);
    expect(at(a, size, 0.5, 0.5)).toBeLessThan(0.05);
    const mid = at(a, size, 0.55, 0.5);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
    expect(at(a, size, 0.62, 0.5)).toBe(1);
  });

  it('checks strokes from outside: bad ones are dropped, values clamped, long ones refused', () => {
    expect(readPaintStroke({ ...stroke(), rx: 0 })).toBeNull();
    expect(readPaintStroke({ ...stroke(), points: '' })).toBeNull();
    expect(readPaintStroke({ ...stroke(), id: '' })).toBeNull();
    expect(readPaintStroke({ ...stroke(), opacity: 5, softness: -1, mode: 'x' })).toMatchObject({ opacity: 1, softness: 0, mode: 'erase' });
    expect(readPaintStroke(stroke(), 4)).toBeNull();
    const m = readPaintMask({ inverted: true, strokes: [stroke(), stroke(), { bad: 1 }] })!;
    expect(m.strokes).toHaveLength(1);
    expect(m.inverted).toBe(true);
  });

  it('a screen point maps back into the quad it was drawn on, and past it outside', () => {
    const q = { topLeft: { x: 100, y: 50 }, topRight: { x: 500, y: 80 }, bottomRight: { x: 480, y: 400 }, bottomLeft: { x: 90, y: 360 } };
    const tl = inverseCornerQuad(q.topLeft, q)!;
    expect(tl.x).toBeCloseTo(0); expect(tl.y).toBeCloseTo(0);
    const br = inverseCornerQuad(q.bottomRight, q)!;
    expect(br.x).toBeCloseTo(1); expect(br.y).toBeCloseTo(1);
    expect(inverseCornerQuad({ x: 40, y: 50 }, q)!.x).toBeLessThan(0);
  });

  it('keeps dabs only once the brush has moved', () => {
    expect(paintPointSpacingOk(undefined, { x: 0, y: 0 }, 0.1, 0.1)).toBe(true);
    expect(paintPointSpacingOk({ x: 0, y: 0 }, { x: 0.01, y: 0 }, 0.1, 0.1)).toBe(false);
    expect(paintPointSpacingOk({ x: 0, y: 0 }, { x: 0.05, y: 0 }, 0.1, 0.1)).toBe(true);
  });
});
