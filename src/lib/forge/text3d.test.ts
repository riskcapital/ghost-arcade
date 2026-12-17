import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTextContent, type Layer, type TextContent } from '$lib/types';
import { applyLyricPreset } from '$lib/text/lyricLook';
import { textFrameDraws, textGlyphPlacements, type TextGlyphMetric } from '$lib/renderer/textNative';
import { creative3dOn, creative3dSettings } from './creative3d';
import { applyTextLetterLook, textLetterLook, faceOn, maskFontSize, text3dBlockTurn, text3dPieces, text3dTiles, turnAngles, turnMatrix, type Text3dMask, type Text3dPiece } from './text3d';

const W = 1920;
const H = 1080;
const TEXT = 'AB CD';
const letters: TextGlyphMetric[] = [...TEXT].map((char, index) => ({ char, x: 800 + index * 60, y: 560, width: 60, index, lineIndex: 0 }));
const mask = (_c: unknown, ch: string): Text3dMask => ({ key: `k${ch}`, w: 8, h: 8, b64: 'AAAA', size: [0.03, 0.06], cx: 25, cy: -40, ratio: 1 });

function content(over: Partial<TextContent> = {}, anim: Partial<TextContent['animation']> = {}): TextContent {
  const base = createDefaultTextContent();
  return { ...base, text: TEXT, fontSize: 100, ...over, animation: { ...base.animation, ...anim } };
}

function frame(c: TextContent, t: number, extra: Partial<Parameters<typeof text3dPieces>[0]> = {}): Text3dPiece[] {
  const draws = textFrameDraws(c, letters, t, W, H, 0, {});
  return text3dPieces({ content: c, draws, letters, time: t, depth: 0.16, sent: new Map(), resend: false, maskOf: mask, ...extra });
}
const at = (pieces: Text3dPiece[], key: string) => pieces.find((p) => p.key === key)!;

describe('Text in Apparition 3D: letters as slabs', () => {
  it('still text: one slab a letter, standing where the 2D letter is drawn', () => {
    const p = frame(content(), 0);
    expect(p.map((x) => x.key)).toEqual(['kA', 'kB', 'kC', 'kD']);
    const a = at(p, 'kA');
    // Pen 800, 560 plus the mask's centre offset (25, -40), in surface uv.
    expect(a.u).toBeCloseTo(825 / W, 3);
    expect(a.v).toBeCloseTo(520 / H, 3);
    expect([a.z, a.s, a.g]).toEqual([0, 1, 1]);
    expect(a.sx).toBeUndefined();
    expect(a.r).toEqual([0, 0, 0]);
  });

  it('left stays left: a letter further right in 2D is further right in 3D (no mirroring)', () => {
    const p = frame(content(), 0);
    expect(at(p, 'kD').u).toBeGreaterThan(at(p, 'kA').u);
  });

  it('fade in: on the 2D timing, a fading letter sinks into the wall and dims; unseen letters are absent', () => {
    const c = content({}, { type: 'fadeInLetters', staggerDelay: 0.2 });
    const t = 0.3;
    const flat = textGlyphPlacements(c, letters, t, W, H);
    const p = frame(c, t);
    // Same letters present as in 2D.
    expect(p.map((x) => x.key)).toEqual(flat.filter((d) => d.alpha > 0.02).map((d) => `k${d.char}`));
    const a = at(p, 'kA');
    const alpha = flat.find((d) => d.char === 'A')!.alpha;
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThan(1);
    expect(a.z).toBeLessThan(0);
    expect(a.g).toBeCloseTo(alpha, 3);
    // Later it has fully arrived: on the surface, full size.
    const done = at(frame(c, 3), 'kA');
    expect([done.z, done.s]).toEqual([0, 1]);
  });

  it('speed and stagger change the timing exactly as in 2D', () => {
    const slow = content({}, { type: 'fadeInLetters', staggerDelay: 0.2, speed: 0.5 });
    const fast = content({}, { type: 'fadeInLetters', staggerDelay: 0.2, speed: 2 });
    expect(frame(fast, 0.3).length).toBeGreaterThan(frame(slow, 0.3).length);
  });

  it('spiral in: each letter turns and grows on its own path', () => {
    const c = content({}, { type: 'spiralIn', staggerDelay: 0.05 });
    const flat = textGlyphPlacements(c, letters, 0.4, W, H).find((d) => d.char === 'A')!;
    const a = at(frame(c, 0.4), 'kA');
    expect(a.r[2]).toBeCloseTo(-flat.rotation, 3);
    expect(a.s).toBeLessThan(1);
  });

  it('wave Y: letters move up and down on the surface', () => {
    const c = content({}, { type: 'waveY' });
    const v0 = frame(c, 0).map((p) => p.v);
    const v1 = frame(c, 0.3).map((p) => p.v);
    expect(v0.some((v, i) => Math.abs(v - v1[i]) > 0.005)).toBe(true);
  });

  it('stretch wave: letters widen (stretch) while their depth stays', () => {
    const p = frame(content({}, { type: 'stretchWave', intensity: 1 }), 0.4);
    expect(p.some((x) => (x.sx ?? 1) > 1.3)).toBe(true);
    expect(p.every((x) => x.s === 1)).toBe(true);
  });

  it('flip letters and drum roll turn the slabs for real instead of squashing them', () => {
    const flip = frame(content({}, { type: 'flipLetters' }), 0.5);
    expect(flip.some((x) => Math.abs(x.r[1]) > 0.3)).toBe(true);
    expect(flip.every((x) => x.sx === undefined)).toBe(true);
    const drum = frame(content({}, { type: 'drumRoll' }), 0.5);
    expect(drum.some((x) => Math.abs(x.r[0]) > 0.3)).toBe(true);
    expect(drum.every((x) => x.sy === undefined)).toBe(true);
  });

  it('a karaoke highlight colours the sung letters only', () => {
    const c = content({ color: '#ffffff', highlight: { mode: 'karaoke', color: '#ff0000', dim: 0.4 } });
    const draws = textFrameDraws(c, letters, 1.2, W, H, 0, { words: [{ text: 'AB', start: 0, end: 1 }, { text: 'CD', start: 5, end: 6 }] });
    const p = text3dPieces({ content: c, draws, letters, time: 1.2, depth: 0.16, sent: new Map(), resend: false, maskOf: mask });
    expect(at(p, 'kA').c?.[0]).toBeCloseTo(1, 2);
    expect(at(p, 'kA').c?.[1]).toBeCloseTo(0, 2);
    expect(at(p, 'kC').c).toBeUndefined();
    // Words to come are dimmed: they sit back in the wall.
    expect(at(p, 'kC').z).toBeLessThan(0);
  });

  it('tiles repeat the block into every cell', () => {
    const c = content({ tile: { enabled: true, columns: 3, rows: 2, style: 'grid', scale: 1, speed: 0, variation: 0 } });
    const tiles = text3dTiles(c, letters, 0, W, H)!;
    expect(tiles.tiles.length).toBe(6);
    const p = frame(c, 0, { tiles });
    expect(p.length).toBe(4 * 6);
    const us = p.filter((x) => x.key === 'kA').map((x) => x.u);
    expect(Math.max(...us) - Math.min(...us)).toBeGreaterThan(0.5);
    // Never more pieces than the core draws.
    const many = content({ tile: { enabled: true, columns: 12, rows: 12, style: 'grid', scale: 1, speed: 0, variation: 0 } });
    expect(frame(many, 0, { tiles: text3dTiles(many, letters, 0, W, H) }).length).toBeLessThanOrEqual(600);
  });

  it('the 3D section turns the whole block in space (only when it is on)', () => {
    expect(text3dBlockTurn(content({ enable3D: false, rotateY: 40 }))).toEqual([0, 0, 0]);
    const block = text3dBlockTurn(content({ enable3D: true, rotateX: 0, rotateY: 40, rotateZ: 0 }));
    const p = frame(content(), 0, { block });
    // Turned about y: the right-hand letters go back, the left come forward, and each letter turns with it.
    expect(at(p, 'kD').z).toBeLessThan(at(p, 'kA').z);
    expect(at(p, 'kA').r[1]).toBeCloseTo((40 * Math.PI) / 180, 3);
    // The block comes forward as one so no letter goes through the wall.
    expect(Math.min(...p.map((x) => x.z))).toBeGreaterThan(0);
  });

  it('a letter turning on its own stays clear of the wall', () => {
    const drum = frame(content({}, { type: 'drumRoll' }), 0.5);
    for (const x of drum) if (Math.abs(x.r[0]) > 0.2) expect(x.z).toBeGreaterThan(0);
  });

  it('turns compose and decompose like the core builds them', () => {
    const [a, b, c] = [0.3, -0.5, 1.1];
    const back = turnAngles(turnMatrix(a, b, c));
    expect(back[0]).toBeCloseTo(a, 5);
    expect(back[1]).toBeCloseTo(b, 5);
    expect(back[2]).toBeCloseTo(c, 5);
    expect(faceOn(Math.PI * 0.75)).toBeCloseTo(-Math.PI * 0.25, 5);
  });

  it('masks go out once, then by key', () => {
    const sent = new Map<string, number>();
    const c = content();
    const draws = textFrameDraws(c, letters, 0, W, H, 0, {});
    const first = text3dPieces({ content: c, draws, letters, time: 0, depth: 0.16, sent, resend: false, maskOf: mask, now: 0 });
    expect(first.every((p) => p.mask)).toBe(true);
    const later = text3dPieces({ content: c, draws, letters, time: 0, depth: 0.16, sent, resend: false, maskOf: mask, now: 5000 });
    expect(later.every((p) => !p.mask)).toBe(true);
  });

  it('a keyframed size scales the slabs and reuses meshes on a ladder', () => {
    expect(maskFontSize(120)).toBe(maskFontSize(121));
    const big: Text3dMask = { ...mask(null, 'A'), ratio: 1.5 };
    const p = text3dPieces({ content: content(), draws: textFrameDraws(content(), letters, 0, W, H, 0, {}), letters, time: 0, depth: 0.16, sent: new Map(), resend: false, maskOf: () => big });
    expect(p[0].s).toBe(1);
    expect(p[0].sx).toBeCloseTo(1.5, 4);
    expect(p[0].sy).toBeCloseTo(1.5, 4);
  });
});

describe('the Render switch stays put', () => {
  const layer = (tc: TextContent): Layer => ({ id: 't', type: 'text', textContent: tc } as unknown as Layer);

  it('picking a flat lyric look tile (Classic is the first) keeps a 3D text in 3D', () => {
    const tc = content({ apparition3d: { render: 'apparition3d', material: 'brass' } });
    for (const id of ['classic', 'slit-light', 'poster-punch']) {
      // As the Text panel writes it: updateTextContent merges the patch onto the content.
      const next = { ...tc, ...applyLyricPreset(id, tc.lyricLook, tc.apparition3d) };
      expect(creative3dOn(layer(next))).toBe(true);
      expect(creative3dSettings(layer(next))!.material).toBe('brass');
    }
  });

  it('tiling, reading and the 3D section do not touch it', () => {
    const tc = content({ apparition3d: { render: 'apparition3d' } });
    const patches: Partial<TextContent>[] = [
      { tile: { enabled: true, columns: 3, rows: 4, style: 'grid', scale: 1, speed: 0.3, variation: 0.7 } },
      { reader: { enabled: true, unit: 'phrase', wordsPerMinute: 220, wordsPerPhrase: 4, loop: true } },
      { enable3D: true }, { strokeWidth: 4 }, { backgroundColor: '#203040' },
    ];
    for (const patch of patches) expect(creative3dOn(layer({ ...tc, ...patch }))).toBe(true);
  });
});

describe('letter looks: one picker, no render mode', () => {
  const layer = (tc: TextContent): Layer => ({ id: 't', type: 'text', textContent: tc } as unknown as Layer);
  afterEach(() => vi.unstubAllEnvs());

  it('an old project saved with Render: Apparition 3D opens as the slab look of its material, same settings', () => {
    const saved = content({ apparition3d: { render: 'apparition3d', material: 'brass', bevelMaterial: 'chrome', sideMaterial: 'brass', depth: 0.12, haze: 0.6 } });
    expect(textLetterLook(saved)).toBe('brass');
    expect(creative3dOn(layer(saved))).toBe(true);
    // Nothing is rewritten: the same settings draw the same picture.
    expect(creative3dSettings(layer(saved))).toMatchObject({ material: 'brass', bevelMaterial: 'chrome', depth: 0.12, haze: 0.6 });
    expect(textLetterLook(content())).toBe('flat');
    expect(textLetterLook(content({ apparition3d: { render: '2d', material: 'neon' } }))).toBe('flat');
  });

  it('picking a slab look turns the engine on with its faces, keeping the text\'s own 3D options; Flat turns it off', () => {
    const tc = content({ apparition3d: { render: '2d', depth: 0.2, haze: 0.7 } });
    const neon = { ...tc, ...applyTextLetterLook('neon', tc.apparition3d)! };
    expect(textLetterLook(neon)).toBe('neon');
    expect(creative3dSettings(layer(neon))).toMatchObject({ render: 'apparition3d', material: 'neon', bevelMaterial: 'neon', depth: 0.2, haze: 0.7 });
    const flat = { ...neon, ...applyTextLetterLook('flat', neon.apparition3d)! };
    expect(creative3dOn(layer(flat))).toBe(false);
    expect(flat.apparition3d).toMatchObject({ depth: 0.2, material: 'neon' });
  });

  it('without the engine, slab looks cannot be picked and a saved one draws flat', () => {
    vi.stubEnv('VITE_APPARITION', '0');
    expect(applyTextLetterLook('chrome', undefined)).toBeNull();
    const saved = content({ apparition3d: { render: 'apparition3d', material: 'chrome' } });
    expect(creative3dOn(layer(saved))).toBe(false);
  });
});
