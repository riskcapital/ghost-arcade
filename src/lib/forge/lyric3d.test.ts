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
  it('a 3D look turns Apparition 3D on; a flat look leaves the Render switch alone', () => {
    const on = applyLyricPreset('neon-fog', undefined, { material: 'brass', render: '2d' });
    expect(on.apparition3d).toMatchObject({ render: 'apparition3d', material: 'neon' });
    // Picking a flat tile (Classic included) must not knock a 3D text back to 2D.
    expect(applyLyricPreset('slit-light', undefined, on.apparition3d).apparition3d).toBeUndefined();
    expect(applyLyricPreset('classic', undefined, on.apparition3d).apparition3d).toBeUndefined();
    expect(applyLyricPreset('slit-light', undefined, undefined).apparition3d).toBeUndefined();
  });
});

describe('swarm and wrap', () => {
  it('swarm: words gather in turn; a word has fully landed before the next starts', async () => {
    const { swarmMorph } = await import('./lyric3d');
    const spread = swarmMorph([{ p: 0 }, { p: 0 }, { p: 0 }]).spread;
    const order = (word: number, jitter: number) => (word + jitter * 0.35) / 3;
    const stagger = (morph: number, o: number) => Math.min(1, Math.max(0, morph * (1 + spread) - spread * o));
    expect(swarmMorph([{ p: 0 }, { p: 0 }, { p: 0 }]).morph).toBe(0);
    const mid = swarmMorph([{ p: 1 }, { p: 0.5 }, { p: 0 }]).morph;
    expect(stagger(mid, order(0, 1))).toBe(1); // the first word is in
    expect(stagger(mid, order(2, 0))).toBe(0); // the third has not begun
    const second = swarmMorph([{ p: 1 }, { p: 1 }, { p: 0 }]).morph;
    expect(stagger(second, order(1, 1))).toBe(1);
    expect(stagger(swarmMorph([{ p: 1 }, { p: 0 }, { p: 0 }]).morph, order(1, 0))).toBe(0);
  });

  it('wrap: letters turn round a column in 3D and narrow in 2D', () => {
    const l = look('chrome-monolith', { layout: 'wrap', reveal: 'none', exit: 'none' });
    const content = { ...createDefaultTextContent(), text: TEXT, fontSize: 100, lyricLook: l };
    const draws = textLyricDraws(content, letters, 1.2, 1920, 1080, { words: WORDS, clipDuration: 3 });
    const a = draws.find((d) => d.char === 'a')!;
    const d = draws.find((d) => d.char === 'd')!;
    expect(a.wrap!.angle).toBeLessThan(0);
    expect(d.wrap!.angle).toBeGreaterThan(0);
    expect(Math.abs(num(a.scaleX))).toBeLessThan(num(a.scaleY));
    const f = lyric3dPieces(content, l, draws, false, new Map(), false, mask);
    const pa = f.pieces.find((p) => p.key === 'ka')!;
    const pb = f.pieces.find((p) => p.key === 'kb')!;
    expect(pa.z).toBeGreaterThan(0); // never behind the wall
    expect(pb.z).toBeGreaterThan(pa.z); // nearer the middle, nearer the camera
    expect(pa.r[1]).toBeLessThan(0);
  });

  it('a Swarm look turns Apparition 3D on', () => {
    expect(applyLyricPreset('swarm').apparition3d).toMatchObject({ render: 'apparition3d' });
    expect(applyLyricPreset('swarm').lyricLook).toMatchObject({ reveal: 'assemble', exit: 'dissolve' });
  });
});

function num(v: unknown, d = 1) { return Number.isFinite(Number(v)) ? Number(v) : d; }

describe('legible particle lines', () => {
  const line = (text: string, start: number, per: number) =>
    text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per }));

  it('read time grows with the line and snaps to the beat', async () => {
    const { lyricReadTime } = await import('./lyric3d');
    expect(lyricReadTime(4, 0)).toBeCloseTo(0.8);
    expect(lyricReadTime(40, 0)).toBeGreaterThan(lyricReadTime(10, 0));
    const t = lyricReadTime(20, 0.5);
    expect(t / 0.5).toBeCloseTo(Math.round(t / 0.5));
    expect(lyricReadTime(20, 0, true)).toBeGreaterThan(lyricReadTime(20, 0));
  });

  it('gathers before the first word, holds at least the read time, lets go at the end', async () => {
    const { swarmSchedule, lyricReadTime, swarmState } = await import('./lyric3d');
    const words = line('we burn brighter than the night', 0.6, 0.35);
    const s = swarmSchedule(words, 4, 0.5);
    expect(s.preformed).toBe(false);
    expect(s.gatherAt + s.gather).toBeLessThanOrEqual(words[0].start);
    expect(s.releaseAt - (s.gatherAt + s.gather)).toBeGreaterThanOrEqual(lyricReadTime(30, 0.5) - 1e-6);
    expect(s.releaseAt + s.release).toBeCloseTo(4);
    // Held: still, stiff, critically damped. Released: let go.
    const held = swarmState(s, (s.gatherAt + s.gather + s.releaseAt) / 2);
    expect(held.hold).toBeCloseTo(1);
    expect(held.morph).toBeCloseTo(1);
    expect(held.damping).toBeCloseTo(2 * Math.sqrt(held.seek), 1);
    expect(swarmState(s, 4).seek).toBe(0);
    expect(swarmState(s, 0).hold).toBe(0);
  });

  it('a short line gives up gather and release time, then starts formed; the hold is never cut', async () => {
    const { swarmSchedule, lyricReadTime } = await import('./lyric3d');
    const tight = swarmSchedule(line('so far', 0.2, 0.4), 1.6, 0.5);
    expect(tight.preformed).toBe(false);
    expect(tight.gather).toBeLessThan(0.5);
    expect(tight.releaseAt - (tight.gatherAt + tight.gather)).toBeGreaterThanOrEqual(lyricReadTime(6, 0.5) - 1e-6);
    const short = swarmSchedule(line('we burn brighter than the night', 0.1, 0.15), 1.1, 0.5);
    expect(short.preformed).toBe(true);
    expect(short.gather).toBe(0);
    expect(short.releaseAt).toBeGreaterThanOrEqual(short.read - 1e-6);
  });
});
