import { describe, expect, it } from 'vitest';
import { createDefaultTextContent, type LyricLook } from '$lib/types';
import { applyLyricPreset, DEFAULT_LYRIC_LOOK } from '$lib/text/lyricLook';
import { textLyricDraws, type TextGlyphMetric } from '$lib/renderer/textNative';
import { lyric3dPieces, type GlyphMask } from './lyric3d';

const TEXT = 'ab cd';
const WORDS = [{ text: 'ab', start: 0.5, end: 1 }, { text: 'cd', start: 1, end: 1.6 }];
const letters: TextGlyphMetric[] = [...TEXT].map((char, index) => ({ char, x: 800 + index * 60, y: 560, width: 60, index, lineIndex: 0 }));
const mask = (_c: unknown, ch: string): GlyphMask => ({ key: `k${ch}`, w: 8, h: 8, b64: 'AAAA', size: [0.03, 0.06], cx: 25, cy: -40 });
const look = (preset: string, over: Partial<LyricLook> = {}): LyricLook => ({ ...DEFAULT_LYRIC_LOOK, ...applyLyricPreset(preset).lyricLook!, drift: 0, punch: 0, ...over });

function frame(l: LyricLook, t: number, glowing = false, sent = new Map<string, number>(), resend = false, now = 0) {
  const content = { ...createDefaultTextContent(), text: TEXT, fontSize: 100, lyricLook: l };
  const draws = textLyricDraws(content, letters, t, 1920, 1080, { words: WORDS, clipDuration: 3 });
  return lyric3dPieces(content, l, draws, glowing, sent, resend, mask, now);
}
const piece = (f: ReturnType<typeof frame>, key: string) => f.pieces.find((p) => p.key === key)!;

describe('lyric looks in Apparition 3D', () => {
  it('push: a word flies in from behind the camera and lands on the surface', () => {
    const l = look('chrome-monolith');
    const early = piece(frame(l, 0.45), 'ka');
    expect(early.z).toBeGreaterThan(1);
    expect(piece(frame(l, 1.4), 'ka').z).toBeCloseTo(0, 1);
  });

  it('shatter: at the end each letter tumbles off on its own path', () => {
    const l = look('chrome-monolith');
    const before = piece(frame(l, 1.6), 'ka');
    const leaving = piece(frame(l, 2.75), 'ka');
    expect(Math.abs(leaving.r[0]) + Math.abs(leaving.r[1])).toBeGreaterThan(0.1);
    expect(leaving.v).toBeGreaterThan(before.v);
    expect(piece(frame(l, 3), 'ka').s).toBe(0);
  });

  it('neon: dark until its word arrives, bright while sung, out at the end', () => {
    const l = look('neon-fog');
    expect(piece(frame(l, 0.2, true), 'kc').g).toBe(0);
    const sung = piece(frame(l, 1.3, true), 'kc');
    expect(sung.g).toBeGreaterThan(1);
    expect(sung.c).toBeDefined();
    expect(piece(frame(l, 2.99, true), 'ka').g).toBe(0);
  });

  it('space: each word stands at its own depth', () => {
    const l = look('drift-atlas');
    const f = frame(l, 1.4);
    expect(piece(f, 'kc').z).toBeLessThan(piece(f, 'ka').z - 1);
    expect(f.words.length).toBe(2);
  });

  it('a mask goes out while new, then by its key alone (and again on a resend)', () => {
    const l = look('chrome-monolith');
    const sent = new Map<string, number>();
    expect(piece(frame(l, 1.4, false, sent, false, 1000), 'ka').mask).toBeDefined();
    expect(piece(frame(l, 1.4, false, sent, false, 1100), 'ka').mask).toBeDefined();
    expect(piece(frame(l, 1.4, false, sent, false, 2000), 'ka').mask).toBeUndefined();
    expect(piece(frame(l, 1.4, false, sent, true, 2000), 'ka').mask).toBeDefined();
  });

  it('the same moment gives the same pieces', () => {
    const l = look('neon-fog');
    expect(frame(l, 0.7, true, new Map(), true)).toEqual(frame(l, 0.7, true, new Map(), true));
  });
});

describe('3D lyric presets', () => {
  it('a 3D look turns Apparition 3D on; a flat look turns it back to 2D, keeping its settings', () => {
    const on = applyLyricPreset('neon-fog', undefined, { material: 'brass', render: '2d' });
    expect(on.apparition3d).toMatchObject({ render: 'apparition3d', material: 'neon' });
    const off = applyLyricPreset('slit-light', undefined, on.apparition3d);
    expect(off.apparition3d).toMatchObject({ render: '2d', material: 'neon' });
    expect(applyLyricPreset('slit-light', undefined, undefined).apparition3d).toBeUndefined();
  });
});
