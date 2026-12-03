import { describe, expect, it } from 'vitest';
import { canvasAreaOnWall } from './Stage3DRenderer';

const wall = { centerX: 0, centerY: 9.7, width: 28, height: 15.75 };

describe('canvasAreaOnWall', () => {
  it('a 16:9 canvas covers a 16:9 wall', () => {
    const a = canvasAreaOnWall(wall, 16 / 9);
    expect(a.width).toBeCloseTo(28);
    expect(a.height).toBeCloseTo(15.75);
    expect(a.centerY).toBeCloseTo(9.7);
  });

  it('a 32:9 two-Screen canvas keeps its shape: full width, half height, on the wall base', () => {
    const a = canvasAreaOnWall(wall, 32 / 9);
    expect(a.width).toBeCloseTo(28);
    expect(a.height).toBeCloseTo(7.875);
    expect(a.centerY - a.height / 2).toBeCloseTo(9.7 - 15.75 / 2);
  });

  it('a portrait canvas uses the full height and its own width', () => {
    const a = canvasAreaOnWall(wall, 9 / 16);
    expect(a.height).toBeCloseTo(15.75);
    expect(a.width).toBeCloseTo(15.75 * 9 / 16);
  });
});
