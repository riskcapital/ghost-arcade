/**
 * Picture comparison that forgives a sample landing on the other side of a
 * hard edge.
 *
 * Two paths that warp the same picture can put a pixel centre a hair to
 * either side of a texel boundary. On a GPU both paths round alike; on
 * software Vulkan (llvmpipe) the interpolated coordinates of the raster and
 * legacy compositors differ in their last bits, so now and then one pixel on
 * a hard edge takes the colour of the texel next door. The value is still one
 * the picture has right there. A wrong warp, a missing layer or a bad blend
 * gives values the reference has nowhere near that pixel.
 *
 * So a channel of `b` counts only by how far it falls outside the range that
 * channel takes in the 3x3 neighbourhood of the same pixel in `a`.
 */
export type NeighbourhoodDifference = {
  /** Largest distance outside the neighbourhood range, over every channel. */
  max: number;
  /** Channels outside the neighbourhood range by more than the tolerance. */
  over: number;
};

export function differenceOutsideNeighbourhood(
  a: Uint8Array, b: Uint8Array, width: number, height: number, tolerance: number,
): NeighbourhoodDifference {
  let max = 0;
  let over = 0;
  const pixels = Math.min(a.length, b.length, width * height * 4) >> 2;
  for (let p = 0; p < pixels; p++) {
    const x = p % width;
    const y = (p - x) / width;
    for (let c = 0; c < 4; c++) {
      const i = p * 4 + c;
      const value = b[i];
      // Most channels match outright: skip the neighbourhood.
      if (Math.abs(value - a[i]) <= tolerance) continue;
      let lo = 255;
      let hi = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const v = a[(yy * width + xx) * 4 + c];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      const outside = value < lo ? lo - value : value > hi ? value - hi : 0;
      if (outside > max) max = outside;
      if (outside > tolerance) over++;
    }
  }
  return { max, over };
}
