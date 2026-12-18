import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { normalizeLedClip, type TimelineLedClip } from './ledClips';
import { ledMediaLayerId, ledMediaLayers, sampleLedMedia, setLedMediaFrame, updateLedMediaLayers, withLedMediaLayers, type LedMediaFrame } from './ledMedia';
import { renderLedBlock } from './ledRender';
import { createLayer } from '../../types';

/** A 2 x 2 picture: red, green / blue, white (top row first). */
const quad: LedMediaFrame = { width: 2, height: 2, rgba: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]) };
/** A 4 x 2 grid of LEDs, y down, three times as wide as it is tall. */
const grid = [0, 1].flatMap((y) => [0, 1, 2, 3].map((x) => ({ x: x / 3, y: y / 3 })));

const mediaClip = (fields: Partial<TimelineLedClip> = {}): TimelineLedClip => normalizeLedClip({
  id: 'm1', rowId: 'led:c1', startTime: 2, duration: 4, kind: 'media',
  media: { kind: 'shader', name: 'Plasma', src: 'ISF/plasma.fs', shaderCode: 'void main(){}' }, ...fields,
})!;

describe('LED media blocks', () => {
  it('lays the picture across the LEDs: stretch, fill and contain', () => {
    const px = new Uint8Array(grid.length * 3);
    sampleLedMedia(quad, grid, 'stretch', px);
    expect([...px.slice(0, 3)]).toEqual([255, 0, 0]);       // top-left LED: red
    expect([...px.slice(21, 24)]).toEqual([255, 255, 255]); // bottom-right: white
    // A 3:1 box over a square picture: Contain leaves the outer LEDs dark.
    sampleLedMedia(quad, grid, 'contain', px);
    expect([...px.slice(0, 3)]).toEqual([0, 0, 0]);
    // Fill crops top and bottom: every LED gets picture.
    sampleLedMedia(quad, grid, 'fill', px);
    expect(px.some((v, i) => i % 3 === 0 && v > 0)).toBe(true);
    expect([...px.slice(0, 3)]).not.toEqual([0, 0, 0]);
  });

  it('keeps a media block through save and load, and refuses one with no media', () => {
    const c = mediaClip({ fit: 'contain' });
    expect(c.kind).toBe('media');
    expect(c.media?.name).toBe('Plasma');
    expect(c.fit).toBe('contain');
    expect(normalizeLedClip(JSON.parse(JSON.stringify(c)))?.media?.src).toBe('ISF/plasma.fs');
    expect(normalizeLedClip({ rowId: 'led:c1', kind: 'media' })).toBeNull();
  });

  it('adds a hidden render layer while the block plays, and removes it after', () => {
    const c = mediaClip();
    expect(updateLedMediaLayers([c], 0)).toBe(false);
    expect(updateLedMediaLayers([c], 3)).toBe(true);
    const layers = get(ledMediaLayers);
    expect(layers.map((l) => l.id)).toEqual([ledMediaLayerId('m1')]);
    expect(layers[0].opacity).toBeLessThan(0.01);
    expect(layers[0].source?.type).toBe('shader');
    const scene = withLedMediaLayers([createLayer('a', 'A')]);
    expect(scene.map((l) => l.id)).toEqual(['a', ledMediaLayerId('m1')]);
    // Sending the scene again does not stack copies.
    expect(withLedMediaLayers(scene).length).toBe(2);
    expect(updateLedMediaLayers([c], 7)).toBe(true);
    expect(get(ledMediaLayers)).toEqual([]);
  });

  it('renders on an LED row from the block picture', () => {
    const c = mediaClip({ fit: 'stretch' });
    setLedMediaFrame('m1', quad);
    const px = new Uint8Array(grid.length * 3);
    renderLedBlock(c, { start: 0, count: grid.length }, { time: 3, bpm: 120, source: null, points: grid }, px);
    expect([...px.slice(0, 3)]).toEqual([255, 0, 0]);
    setLedMediaFrame('m1', null);
    renderLedBlock(c, { start: 0, count: grid.length }, { time: 3, bpm: 120, source: null, points: grid }, px);
    expect(px.every((v) => v === 0)).toBe(true);
  });
});

describe('LED media reads', () => {
  it('a late read never brings back a removed or replaced block, and nothing is kept for it', async () => {
    const { readLedMediaFrames, ledMediaFrame, ledMediaReaderSizes } = await import('./ledMedia');
    const replies: Array<(v: unknown) => void> = [];
    const invoke = (_c: string, _a: Record<string, unknown>) => new Promise<unknown>((r) => replies.push(r));
    const pic = { width: 1, height: 1, rgba_b64: btoa('\xff\x00\x00\xff') };
    const a = mediaClip({ id: 'late-a' });
    updateLedMediaLayers([a], 3);
    readLedMediaFrames(invoke, 1000);
    // The block is removed while its read is out; the reply lands after.
    updateLedMediaLayers([], 3);
    replies.shift()!(pic);
    await new Promise((r) => setTimeout(r, 0));
    expect(ledMediaFrame('late-a')).toBe(null);
    expect(ledMediaReaderSizes()).toEqual({ frames: 0, lastRead: 0, revisions: 0 });
    // Same id, new media: the read asked for the old media does not land.
    updateLedMediaLayers([a], 3);
    readLedMediaFrames(invoke, 2000);
    const replaced = mediaClip({ id: 'late-a', media: { kind: 'shader', name: 'Other', src: 'ISF/other.fs', shaderCode: 'void main(){}' } });
    updateLedMediaLayers([replaced], 3);
    replies.shift()!(pic);
    await new Promise((r) => setTimeout(r, 0));
    expect(ledMediaFrame('late-a')).toBe(null);
    updateLedMediaLayers([], 3);
  });
});
