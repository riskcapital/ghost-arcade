import { describe, expect, it } from 'vitest';
import { bleedEdgeColour } from './svgRaster';

describe('SVG raster edge bleed', () => {
  it('transparent pixels next to the artwork take its colour and stay transparent', () => {
    const w = 5, h = 1;
    const px = new Uint8ClampedArray(w * h * 4);
    px.set([255, 200, 10, 255], 2 * 4);            /* one bright opaque pixel in the middle */
    bleedEdgeColour(px, w, h, 4);
    for (let x = 0; x < w; x++) {
      expect([px[x * 4], px[x * 4 + 1], px[x * 4 + 2]]).toEqual([255, 200, 10]);
      expect(px[x * 4 + 3]).toBe(x === 2 ? 255 : 0);
    }
  });
});
