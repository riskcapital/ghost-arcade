/**
 * Stage Sim LED strips that show what a Pixel Map fixture sends: each strip
 * pixel takes the colour the fixture samples from the picture, read from the
 * picture Stage Sim already has (the output mirror's canvas). Same layout as
 * the fixture (buildWLEDBasePoints inside its source region), so the strip in
 * the sim matches the real LEDs. About 15 times a second.
 */
import * as THREE from 'three';
import { buildWLEDBasePoints } from '../wled/mapping';
import type { PixelMapFixture } from '../types';
import type { UserStripAnim } from './atmosphere';

let lastSample = 0;
let scratch: CanvasRenderingContext2D | null = null;

/** The picture as something a 2D canvas can draw, with its size, or null (a GPU-only texture). */
function readable(texture: THREE.Texture | null): { image: CanvasImageSource; width: number; height: number } | null {
  const img = texture?.image as (HTMLCanvasElement | ImageBitmap | VideoFrame | undefined);
  if (!img) return null;
  // The core's shared output arrives as a VideoFrame (displayWidth, not width).
  if (typeof VideoFrame !== 'undefined' && img instanceof VideoFrame) {
    return img.displayWidth > 0 ? { image: img, width: img.displayWidth, height: img.displayHeight } : null;
  }
  const { width, height } = img as HTMLCanvasElement;
  return width ? { image: img as HTMLCanvasElement, width, height } : null;
}

/** Fixture points by layout: rebuilt only when the fixture's pixel count,
 *  mapping or the picture's aspect changes, not every sample. */
const pointCache = new Map<string, ReturnType<typeof buildWLEDBasePoints>>();
function fixturePoints(fixture: PixelMapFixture, aspect: number) {
  const key = `${fixture.id}|${fixture.pixelCount}|${aspect.toFixed(4)}|${JSON.stringify(fixture.mapping ?? null)}`;
  let points = pointCache.get(key);
  if (!points) {
    if (pointCache.size > 64) pointCache.clear();
    points = buildWLEDBasePoints(fixture.pixelCount, fixture.mapping, aspect);
    pointCache.set(key, points);
  }
  return points;
}

/** How many times the picture was read (for tests and measurements). */
export const pixelMapStripStats = { reads: 0, resizes: 0 };

const IDLE = 0.05;

export function paintPixelMapStrips(strips: readonly UserStripAnim[], fixtures: readonly PixelMapFixture[], picture: THREE.Texture | null, now: number): void {
  const live = strips.filter((s) => s.mode === 4);
  if (!live.length || now - lastSample < 66) return;
  lastSample = now;
  const enabled = fixtures.filter((f) => f.enabled);
  const fixtureOf = (s: UserStripAnim) => enabled[Math.max(0, Math.round(s.fixture ?? 1) - 1)];
  // Strips with no enabled fixture show their idle colour; they need no picture.
  for (const s of live) {
    if (fixtureOf(s)) continue;
    const { strip } = s;
    for (let i = 0; i < strip.segs * 4; i++) strip.colors.setXYZ(i, IDLE, IDLE, IDLE);
    strip.colors.needsUpdate = true;
  }
  const lit = live.filter(fixtureOf);
  if (!lit.length) return;
  const src = readable(picture);
  if (!src) return;
  // A small copy of the picture to read from (one draw, one read). The
  // canvas is only resized when the picture's shape changes: setting its
  // size every sample reallocates it.
  const W = 256, H = Math.max(16, Math.round((256 * src.height) / Math.max(1, src.width)));
  if (!scratch) scratch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!scratch) return;
  if (scratch.canvas.width !== W || scratch.canvas.height !== H) {
    scratch.canvas.width = W;
    scratch.canvas.height = H;
    pixelMapStripStats.resizes++;
  }
  scratch.drawImage(src.image, 0, 0, W, H);
  const data = scratch.getImageData(0, 0, W, H).data;
  pixelMapStripStats.reads++;
  for (const s of lit) {
    const fixture = fixtureOf(s)!;
    const { strip } = s;
    const region = fixture.mapping?.sourceRegion ?? { x: 0, y: 0, width: 1, height: 1 };
    const points = fixturePoints(fixture, (region.width * W) / Math.max(1, region.height * H));
    for (let i = 0; i < strip.segs; i++) {
      // Strip pixel i shows the fixture pixel at the same place along it.
      const p = points[Math.min(points.length - 1, Math.floor((i / Math.max(1, strip.segs)) * points.length))];
      const x = Math.min(W - 1, Math.max(0, Math.floor((region.x + p.x * region.width) * W)));
      const y = Math.min(H - 1, Math.max(0, Math.floor((region.y + p.y * region.height) * H)));
      const o = (y * W + x) * 4;
      const k = (s.glow ?? 1) / 255;
      for (let v = 0; v < 4; v++) strip.colors.setXYZ(i * 4 + v, data[o] * k, data[o + 1] * k, data[o + 2] * k);
    }
    strip.colors.needsUpdate = true;
  }
}
