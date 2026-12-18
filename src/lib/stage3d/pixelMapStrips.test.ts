import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';
import { paintPixelMapStrips, pixelMapStripStats } from './pixelMapStrips';
import type { UserStripAnim } from './atmosphere';
import type { PixelMapFixture } from '../types';

function strip(fixture: number, segs = 4) {
  const colors = { values: [] as number[][], needsUpdate: false, setXYZ(i: number, x: number, y: number, z: number) { this.values[i] = [x, y, z]; } };
  return { mode: 4, fixture, glow: 1, speed: 1, sync: false, base: {} as THREE.Color, strip: { segs, colors } } as unknown as UserStripAnim & { strip: { colors: typeof colors } };
}
const fixture = (enabled: boolean): PixelMapFixture => ({ id: 'f', name: 'F', enabled, type: 'strip', pixelCount: 4, mapping: { mode: 'strip', axis: 'horizontal', sourceRegion: { x: 0, y: 0, width: 1, height: 1 }, sampleRadius: 0 } } as unknown as PixelMapFixture);

let sizeSets = 0;
function stubCanvas() {
  const canvas = { _w: 0, _h: 0, get width() { return this._w; }, set width(v: number) { this._w = v; sizeSets++; }, get height() { return this._h; }, set height(v: number) { this._h = v; sizeSets++; } };
  vi.stubGlobal('document', { createElement: () => ({ ...canvas, getContext() { return { canvas: this, drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }) }; } }) });
}
const picture = { image: { width: 512, height: 288 } } as unknown as THREE.Texture;

afterEach(() => vi.unstubAllGlobals());

describe('Stage Sim pixel map strips', () => {
  it('does not read the picture when no strip has an enabled fixture, and keeps the idle colour', () => {
    stubCanvas();
    const s = strip(1);
    const before = pixelMapStripStats.reads;
    paintPixelMapStrips([s], [fixture(false)], picture, 10_000);
    expect(pixelMapStripStats.reads).toBe(before);
    expect(s.strip.colors.values[0]).toEqual([0.05, 0.05, 0.05]);
  });

  it('resizes its scratch canvas only when the picture changes shape', () => {
    stubCanvas();
    const s = strip(1);
    sizeSets = 0;
    for (let i = 0; i < 10; i++) paintPixelMapStrips([s], [fixture(true)], picture, 20_000 + i * 100);
    expect(sizeSets).toBeLessThanOrEqual(2);
    expect(s.strip.colors.values[0]?.[0]).toBeCloseTo(200 / 255);
  });
});
