import { describe, expect, it } from 'vitest';
import { quadInverse, quadPoint } from './layerQuad';

const keystone = {
  bottomLeft: { x: 0.1, y: 0.1 }, bottomRight: { x: 0.9, y: 0.1 },
  topRight: { x: 0.65, y: 0.8 }, topLeft: { x: 0.35, y: 0.8 },
};

describe('perspective corner pin', () => {
  it('hits the four corners exactly', () => {
    expect(quadPoint(keystone, 0, 0, true)).toEqual({ x: 0.1, y: 0.1 });
    const tr = quadPoint(keystone, 1, 1, true);
    expect(tr.x).toBeCloseTo(0.65, 12);
    expect(tr.y).toBeCloseTo(0.8, 12);
  });
  it('keeps straight lines straight and foreshortens the far side (unlike bilinear)', () => {
    /* The centre of a keystoned wall sits nearer the far (short) edge's... no: further from it.
       A diagonal stays a straight line through the homography. */
    const a = quadPoint(keystone, 0, 0, true), b = quadPoint(keystone, 0.5, 0.5, true), c = quadPoint(keystone, 1, 1, true);
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    expect(Math.abs(cross)).toBeLessThan(1e-12);
    const mid = quadPoint(keystone, 0.5, 0.5, true);
    const bil = quadPoint(keystone, 0.5, 0.5, false);
    expect(mid.y).toBeGreaterThan(bil.y);  /* the middle of the wall moves towards the far (top) edge */
  });
  it('inverts', () => {
    for (const [u, v] of [[0.2, 0.3], [0.9, 0.1], [0.5, 0.99]]) {
      const p = quadPoint(keystone, u, v, true);
      const back = quadInverse(keystone, p, undefined, true)!;
      expect(back.x).toBeCloseTo(u, 9);
      expect(back.y).toBeCloseTo(v, 9);
    }
  });
  it('a square pin is the same either way', () => {
    const sq = { bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 }, topRight: { x: 1, y: 1 }, topLeft: { x: 0, y: 1 } };
    const a = quadPoint(sq, 0.3, 0.7, true), b = quadPoint(sq, 0.3, 0.7, false);
    expect(a.x).toBeCloseTo(b.x, 12);
    expect(a.y).toBeCloseTo(b.y, 12);
  });
});
