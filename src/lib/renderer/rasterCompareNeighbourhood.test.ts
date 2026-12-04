import { describe, expect, it } from 'vitest';
import { differenceOutsideNeighbourhood } from './rasterCompareNeighbourhood';

/** A picture with a hard vertical edge at column `edge`: dark left, bright right. */
function edgePicture(width: number, height: number, edge: number) {
  const px = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      px.set(x < edge ? [10, 38, 42, 255] : [14, 54, 117, 255], i);
    }
  }
  return px;
}

describe('differenceOutsideNeighbourhood', () => {
  it('forgives one pixel on a hard edge that took the texel next door', () => {
    // Seen on llvmpipe in the Master Warp Screen views: one pixel of the
    // raster compositor took the colour across the edge (max channel diff 75).
    const a = edgePicture(8, 8, 4);
    const b = a.slice();
    b.set([14, 54, 117, 255], (3 * 8 + 3) * 4);
    expect(differenceOutsideNeighbourhood(a, b, 8, 8, 1)).toEqual({ max: 0, over: 0 });
  });

  it('still counts a value the reference has nowhere near that pixel', () => {
    const a = edgePicture(8, 8, 4);
    const b = a.slice();
    b.set([200, 38, 42, 255], (3 * 8 + 1) * 4);
    const diff = differenceOutsideNeighbourhood(a, b, 8, 8, 1);
    expect(diff.max).toBe(190);
    expect(diff.over).toBe(1);
  });

  it('still counts a whole edge moved by more than a pixel', () => {
    const a = edgePicture(8, 8, 4);
    const b = edgePicture(8, 8, 2);
    // Column 2 is two pixels from the edge in a: nothing bright near it.
    expect(differenceOutsideNeighbourhood(a, b, 8, 8, 1).over).toBe(8 * 3);
  });

  it('allows off-by-tolerance rounding but nothing more', () => {
    const a = new Uint8Array(4 * 4 * 4).fill(100);
    const b = a.slice();
    b[5] = 101;
    expect(differenceOutsideNeighbourhood(a, b, 4, 4, 1)).toEqual({ max: 0, over: 0 });
    b[9] = 103;
    expect(differenceOutsideNeighbourhood(a, b, 4, 4, 1)).toEqual({ max: 3, over: 1 });
  });
});
