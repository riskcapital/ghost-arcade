// Lyric looks in Apparition 3D: a timed lyric block on a Text layer whose
// Render is Apparition 3D. Each letter is its own bevelled slab (the core's
// creative `pieces` body, native-renderer ghost_forge/creative3d.rs); the
// same evaluator as the 2D looks (renderer/textLyricLook.ts) decides where
// each letter is and which stage it is in, and this file turns that into
// depth, turns, light and, for Space, a camera travelling between words.
//
// The core keeps each letter's mask by key, so a mask goes out the first
// time it is used (and again every so often, in case the core restarted);
// the rest of a frame is a few numbers per letter.
import type { Layer, LyricLook, TextContent } from '../types';
import { activeLyricLook } from '../text/lyricLook';
import { layoutTextGlyphs, lyricWordSpans, textLyricDraws, type GlyphDraw, type TextGlyphMetric } from '../renderer/textNative';
import { textClipFrameClock, textClipFrameOffline, textClipTime } from '../sync/native/textClipTime';
import { audioMotionPayload, showAudioMotion } from '../audio/audioMotion';
import { getVisualAudioSnapshot } from '../audio/visualAudio';
import { ensureFontLoaded, fontLoadEpoch } from '../text/bundledFonts';
import { bytesToBase64, canvas2d, CREATIVE3D_SURFACE, creative3dScene, type Creative3dSettings } from './creative3d';

const REF_H = CREATIVE3D_SURFACE.referenceH;
const REF_W = Math.round((REF_H * 16) / 9);
const ASPECT = REF_W / REF_H;
/** The surface camera's distance for the reference frame (creative3d.rs surface_camera: 85 mm). */
const CAMERA_DISTANCE = (ASPECT * CREATIVE3D_SURFACE.height * 85) / 36;
/** A letter's mask is drawn at about this em size (px): detail enough for a bevel, small enough to mesh. */
const GLYPH_EM = 112;
/** A new mask goes out on every build for this long (a layer's params can be built more than
 *  once a frame, and only one of them reaches the core), ms. */
const MASK_FRESH_MS = 400;
/** Every so often every mask goes out again for a moment (a restarted core has none), ms. */
const RESEND_EVERY_MS = 6000;
const RESEND_FOR_MS = 250;

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const smooth = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round4 = (x: number) => Math.round(x * 10000) / 10000;
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function hashKey(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
const lin = (c: number) => Math.pow(clamp01(c), 2.2);
function cssLinear(css: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(css ?? '').trim());
  if (!m) return fallback;
  const v = parseInt(m[1], 16);
  return [lin(((v >> 16) & 255) / 255), lin(((v >> 8) & 255) / 255), lin((v & 255) / 255)];
}

// ---------------------------------------------------------------- masks

/** One letter's mask: its alpha, its size in surface uv at scale 1, and
 *  where its centre sits from the letter's pen (reference px at font size). */
export interface GlyphMask { key: string; w: number; h: number; b64: string; size: [number, number]; cx: number; cy: number }

const glyphMasks = new Map<string, GlyphMask | null>();

export function glyphMask(content: Pick<TextContent, 'fontFamily' | 'fontWeight' | 'fontStyle' | 'fontSize'>, ch: string): GlyphMask | null {
  const fs = Math.min(1000, Math.max(4, num(content.fontSize, 120)));
  // A bundled font still loading would draw the fallback: wait for it (the letter shows a frame or two later).
  if (!ensureFontLoaded(content.fontFamily, content.fontWeight, content.fontStyle)) return null;
  const id = `${content.fontFamily}|${content.fontWeight}|${content.fontStyle}|${fs}|${ch}|${fontLoadEpoch()}`;
  if (glyphMasks.has(id)) return glyphMasks.get(id) ?? null;
  const k = Math.min(1, GLYPH_EM / fs);
  const em = fs * k;
  const pad = Math.ceil(em * 0.25);
  const probe = canvas2d(4, 4);
  const font = `${content.fontStyle === 'italic' ? 'italic ' : ''}${Math.round(num(content.fontWeight, 700))} ${em}px ${JSON.stringify(content.fontFamily || 'Arial')}`;
  let mask: GlyphMask | null = null;
  if (probe && ch.trim()) {
    probe.font = font;
    const adv = probe.measureText(ch).width;
    const cw = Math.ceil(Math.max(adv, em * 0.6) + pad * 2 + em * 0.3);
    const chh = Math.ceil(em * 1.5 + pad * 2);
    const ctx = canvas2d(cw, chh);
    if (ctx) {
      const penX = pad + em * 0.15;
      const penY = pad + em * 1.1;
      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#fff';
      ctx.fillText(ch, penX, penY);
      const data = ctx.getImageData(0, 0, cw, chh).data;
      let [x0, y0, x1, y1] = [cw, chh, -1, -1];
      for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
        if (data[(y * cw + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 >= 0) {
        const m = 3;
        x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(cw - 1, x1 + m); y1 = Math.min(chh - 1, y1 + m);
        const w = x1 - x0 + 1;
        const h = y1 - y0 + 1;
        const bytes = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bytes[y * w + x] = data[((y + y0) * cw + x + x0) * 4 + 3];
        mask = {
          key: `g${hashKey(id)}`,
          w, h, b64: bytesToBase64(bytes),
          size: [round4(w / k / REF_W), round4(h / k / REF_H)],
          cx: ((x0 + x1 + 1) / 2 - penX) / k,
          cy: ((y0 + y1 + 1) / 2 - penY) / k,
        };
      }
    }
  }
  if (glyphMasks.size > 2048) glyphMasks.clear();
  glyphMasks.set(id, mask);
  return mask;
}

// ---------------------------------------------------------------- looks

/** How a look moves in depth: its own (a 3D preset's) or one from its In stage. */
type Motion3d = 'push' | 'ignite' | 'grow';

function motionFor(look: LyricLook, glowing: boolean): Motion3d {
  if (look.reveal === 'push') return 'push';
  if (glowing) return 'ignite';
  return 'grow';
}

/** A neon tube igniting: dark, a few stutters, then on (deterministic in p). */
function ignite(p: number, seed: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const steps = Math.floor(p * 9);
  const on = hash(steps * 7.1 + seed) < 0.25 + 0.7 * p;
  return on ? 0.35 + 0.65 * p : 0.04;
}

export interface Lyric3dPiece { key: string; mask?: { w: number; h: number; b64: string; size: [number, number] }; u: number; v: number; z: number; r: [number, number, number]; s: number; g: number; c?: [number, number, number] }

export interface Lyric3dFrame {
  pieces: Lyric3dPiece[];
  /** World-space centres of the words (x, y, z, metres) and how brightly each glows, for lights and the camera. */
  words: Array<{ x: number; y: number; z: number; glow: number; a: number; p: number; color: [number, number, number] }>;
}

/** Surface uv to world metres (creative3d.rs Spec::at, at the 16:9 reference). */
function world(u: number, v: number): [number, number] {
  return [(u - 0.5) * ASPECT * CREATIVE3D_SURFACE.height, CREATIVE3D_SURFACE.centreY + (0.5 - v) * CREATIVE3D_SURFACE.height];
}

/**
 * The letters as pieces for one frame, from the evaluator's draws. `sent`
 * holds the mask keys already given to the core (masks go out once, and
 * with `resend` all again).
 */
export function lyric3dPieces(
  content: TextContent, look: LyricLook, draws: readonly GlyphDraw[], glowing: boolean, sent: Map<string, number>, resend: boolean,
  maskOf: (content: TextContent, ch: string) => GlyphMask | null = glyphMask, now = 0,
): Lyric3dFrame {
  const motion = motionFor(look, glowing);
  const space = look.layout === 'space';
  const palette: Array<[number, number, number]> = [cssLinear(content.color, [1, 0.3, 0.6]), cssLinear(look.accent, [0.35, 0.55, 1]), cssLinear(look.edge, [1, 0.45, 0.2])];
  const seed = num(look.seed, 1);
  const pieces: Lyric3dPiece[] = [];
  // Lit, bevelled and seen from an angle, letters read wider than flat ones: on a line, open the
  // gaps between words a little (the line stays centred).
  const lineLike = !look.layout || look.layout === 'centre' || look.layout === 'scroll';
  const wordCount = draws.reduce((n, d) => Math.max(n, (d.stage?.word ?? -1) + 1), 0);
  const gapU = lineLike ? (num(content.fontSize, 120) * 0.14) / REF_W : 0;
  const words = new Map<number, { x: number; y: number; z: number; n: number; glow: number; a: number; p: number; color: [number, number, number] }>();
  for (const d of draws) {
    if (d.pool || d.solid || !d.char || !d.char.trim() || d.index === undefined) continue;
    const m = maskOf(content, d.char);
    if (!m) continue;
    const st = d.stage;
    // Wrap: the 2D draw is already narrowed by the turn; in 3D the letter turns for real.
    const scale = d.wrap ? num(d.scaleY, 1) : num(d.scaleX, 1);
    const rot = num(d.rotation);
    const px = d.x + num(d.offsetX);
    const py = d.y + num(d.offsetY);
    const ccx = px + (m.cx * Math.cos(rot) - m.cy * Math.sin(rot)) * scale;
    const ccy = py + (m.cx * Math.sin(rot) + m.cy * Math.cos(rot)) * scale;
    let u = ccx / REF_W + (st ? (st.word - (wordCount - 1) / 2) * gapU : 0);
    let v = ccy / REF_H;
    let z = 0;
    const r: [number, number, number] = [0, 0, -rot];
    let s = scale;
    let g = 1;
    const alpha = num(d.alpha, 1);
    const word = st?.word ?? -1;
    const colour = glowing ? palette[Math.max(0, word) % palette.length] : undefined;
    const lr = hash(d.index * 3.7 + seed);
    if (!st) {
      // The lines around a scroll's own: back in the dark, quieter.
      z -= (1 - alpha) * 0.8;
      g = alpha;
    } else {
      const { p, a, e } = st;
      if (alpha <= 0.02 && p <= 0) s = 0;
      // In.
      if (p < 1) {
        if (motion === 'push') {
          z += Math.pow(1 - easeOut(p), 1.4) * 7.5;
          r[1] += (1 - p) * (lr - 0.5) * (0.4 + 2.4 * clamp01(num(look.varA, 0.5)));
        } else if (motion === 'ignite') {
          g *= ignite(Math.min(1, p * (1.6 - clamp01(num(look.varA, 0.5)))), d.index + seed);
        } else {
          s *= 0.2 + 0.8 * easeOut(p);
          z -= (1 - p) * 0.5;
        }
      }
      // The word being sung comes forward and brightens.
      z += a * 0.22;
      g *= 1 + a * 0.9;
      // Words already sung on a spot look sink back.
      if (look.reveal === 'spot') g *= 0.35 + 0.65 * Math.max(a, alpha);
      // Out.
      if (e > 0) {
        if (glowing) {
          g *= e < 0.6 ? ignite(1 - e / 0.6, d.index * 2 + seed) : 0;
        } else {
          // Shatter: each letter tumbles off on its own path.
          const dir = lr * Math.PI * 2;
          const k = easeOut(e);
          u += Math.cos(dir) * k * 0.06;
          v += k * k * 0.18 + Math.sin(dir) * k * 0.05;
          z += (0.6 + hash(d.index + 9.1) * 2.4) * k;
          r[0] += (hash(d.index + 1.3) - 0.5) * 6 * k;
          r[1] += (hash(d.index + 2.9) - 0.5) * 6 * k;
          r[2] += (hash(d.index + 4.4) - 0.5) * 4 * k;
          if (e >= 1) s = 0;
        }
      }
      // Space: each word at its own depth and place; the camera travels to it.
      if (space && word >= 0) {
        const scatter = 0.1 + 0.5 * clamp01(num(look.varA, 0.5));
        u += (hash(word * 5.3 + seed) - 0.5) * scatter;
        v += (hash(word * 7.9 + seed) - 0.5) * scatter * 0.9;
        z -= word * 2.2;
      }
    }
    if (d.wrap) {
      const radius = (d.wrap.radius / REF_H) * CREATIVE3D_SURFACE.height;
      // The column bulges toward the camera; its ends stay just in front of the wall behind.
      z += radius * 0.6 * (Math.cos(d.wrap.angle) - 0.45) + 0.02;
      r[1] += d.wrap.angle;
      if (Math.cos(d.wrap.angle) <= 0.05) s = 0;
    }
    // On the surface camera, a piece moved in depth stays on its line of sight (coming forward
    // must not slide it sideways into its neighbour). Space has its own camera.
    if (!space && !d.wrap && z !== 0) {
      const k = Math.max(0.02, (CAMERA_DISTANCE - z) / CAMERA_DISTANCE);
      u = 0.5 + (u - 0.5) * k;
      v = 0.5 + (v - 0.5) * k;
    }
    if (s <= 1e-3) s = 0;
    const piece: Lyric3dPiece = { key: m.key, u: round4(u), v: round4(v), z: round4(z), r: [round4(r[0]), round4(r[1]), round4(r[2])], s: round4(s), g: round4(Math.max(0, g)) };
    if (colour) piece.c = colour;
    const first = sent.get(m.key);
    if (resend || first === undefined || now - first < MASK_FRESH_MS) {
      piece.mask = { w: m.w, h: m.h, b64: m.b64, size: m.size };
      if (first === undefined) sent.set(m.key, now);
    }
    pieces.push(piece);
    if (st && s > 0) {
      const [wx, wy] = world(u, v);
      const w = words.get(word) ?? { x: 0, y: 0, z: 0, n: 0, glow: 0, a: 0, p: 1, color: colour ?? palette[0] };
      w.x += wx; w.y += wy; w.z += z; w.n += 1;
      w.p = Math.min(w.p, st.p);
      w.glow = Math.max(w.glow, g);
      w.a = Math.max(w.a, st.a);
      words.set(word, w);
    }
  }
  return {
    pieces,
    words: [...words.entries()].sort((a, b) => a[0] - b[0]).map(([, w]) => ({ x: w.x / w.n, y: w.y / w.n, z: w.z / w.n, glow: w.glow, a: w.a, p: w.p, color: w.color })),
  };
}

// ---------------------------------------------------------------- swarm

/** A lyric line's mask for the particle field: its alpha and, a byte a pixel, which word (255: none). */
export interface SwarmMask { key: string; w: number; h: number; alpha: string; words: string; rect: [number, number, number, number] }

const SWARM_W = 1024;
const swarmMasks = new Map<string, SwarmMask | null>();

export function lyricSwarmMask(content: TextContent, letters: readonly TextGlyphMetric[], words: readonly { text: string; start: number; end: number }[]): SwarmMask | null {
  if (!ensureFontLoaded(content.fontFamily, content.fontWeight, content.fontStyle)) return null;
  const fs = Math.min(1000, Math.max(4, num(content.fontSize, 120)));
  const id = `${content.text}|${content.fontFamily}|${content.fontWeight}|${content.fontStyle}|${fs}|${content.letterSpacing}|${words.map((w) => w.text).join(' ')}|${fontLoadEpoch()}`;
  if (swarmMasks.has(id)) return swarmMasks.get(id) ?? null;
  const sc = SWARM_W / REF_W;
  const cw = SWARM_W;
  const ch = Math.round(REF_H * sc);
  const ctx = canvas2d(cw, ch);
  let mask: SwarmMask | null = null;
  if (ctx) {
    const font = `${content.fontStyle === 'italic' ? 'italic ' : ''}${Math.round(num(content.fontWeight, 700))} ${fs * sc}px ${JSON.stringify(content.fontFamily || 'Arial')}`;
    const spans = lyricWordSpans(content.text, words);
    const alpha = new Uint8Array(cw * ch);
    const wordMap = new Uint8Array(cw * ch).fill(255);
    spans.forEach((span, wi) => {
      ctx.clearRect(0, 0, cw, ch);
      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#fff';
      for (const l of letters) if (l.index >= span.from && l.index < span.to && l.char.trim()) ctx.fillText(l.char, l.x * sc, l.y * sc);
      const data = ctx.getImageData(0, 0, cw, ch).data;
      for (let i = 0; i < cw * ch; i++) {
        const a = data[i * 4 + 3];
        if (a > alpha[i]) { alpha[i] = a; if (a > 60) wordMap[i] = Math.min(254, wi); }
      }
    });
    let [x0, y0, x1, y1] = [cw, ch, -1, -1];
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      if (alpha[y * cw + x] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 >= 0) {
      x0 = Math.max(0, x0 - 4); y0 = Math.max(0, y0 - 4); x1 = Math.min(cw - 1, x1 + 4); y1 = Math.min(ch - 1, y1 + 4);
      const w = x1 - x0 + 1;
      const h = y1 - y0 + 1;
      const a = new Uint8Array(w * h);
      const m = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { a[y * w + x] = alpha[(y + y0) * cw + x + x0]; m[y * w + x] = wordMap[(y + y0) * cw + x + x0]; }
      mask = { key: `s${hashKey(id)}`, w, h, alpha: bytesToBase64(a), words: bytesToBase64(m), rect: [round4(x0 / cw), round4(y0 / ch), round4(w / cw), round4(h / ch)] };
    }
  }
  if (swarmMasks.size > 64) swarmMasks.clear();
  swarmMasks.set(id, mask);
  return mask;
}

/**
 * The field's morph for this frame: the word arriving and how far in, against
 * each particle's word order (creative3d.rs swarm_points: (word + jitter 0.35)
 * / count). With spread = 2 x count, a word's grains have all landed before
 * the next word's start to move.
 */
export function swarmMorph(stages: ReadonlyArray<{ p: number }>): { morph: number; spread: number } {
  const c = Math.max(1, stages.length);
  const spread = Math.min(64, Math.max(2, 2 * c));
  let i = -1;
  stages.forEach((st, k) => { if (st.p > 0) i = k; });
  if (i < 0) return { morph: 0, spread };
  const p = stages[i].p;
  const morph = ((spread * i) / c + p * (1 + (spread * 0.35) / c)) / (1 + spread);
  return { morph: Math.min(1, Math.max(0, morph)), spread };
}

// ---------------------------------------------------------------- scene

interface LayerState {
  textClipAnchor?: { key: string; at: number; show: number | null };
  sent: Map<string, number>;
  layoutKey?: string;
  letters?: TextGlyphMetric[];
  camera?: { x: number; y: number; z: number };
}
const layerStates = new Map<string, LayerState>();

function stateFor(id: string): LayerState {
  let s = layerStates.get(id);
  if (!s) {
    if (layerStates.size > 64) layerStates.clear();
    s = { sent: new Map() };
    layerStates.set(id, s);
  }
  return s;
}

/** Whether a layer draws a lyric look in Apparition 3D this frame. */
export function lyric3dActive(layer: Pick<Layer, 'type' | 'textContent' | '_textClip'>): boolean {
  return layer.type === 'text' && !!layer.textContent && !!layer._textClip?.words?.length && !!activeLyricLook(layer.textContent);
}

/**
 * Where the camera looks for Space: it glides from the word before to the
 * word arriving as that word comes in, and holds on it while it is sung.
 * A pure function of the words' places and stages (it never chases from
 * frame to frame), so a render and a scrub frame agree.
 */
function travelCamera(words: Lyric3dFrame['words'], state: LayerState, leaving: number) {
  const home = { x: 0, y: CREATIVE3D_SURFACE.centreY, z: 0 };
  let at = words[0] ?? home;
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w.p <= 0) break;
    const k = smooth(w.p);
    at = { ...w, x: at.x + (w.x - at.x) * k, y: at.y + (w.y - at.y) * k, z: at.z + (w.z - at.z) * k };
  }
  const want = { x: at.x * 0.85, y: at.y + 0.05, z: at.z };
  state.camera = want;
  const dist = 4.6 - leaving * 5.5;
  return {
    position: [round4(want.x + 0.35), round4(want.y + 0.12), round4(want.z + dist)],
    target: [round4(want.x), round4(want.y), round4(want.z - 0.4)],
    distance: Math.max(0.5, dist),
  };
}

/**
 * The Forge params for a lyric block in Apparition 3D, or null when the
 * layer has no timed lyric look this frame (it draws its slab as before).
 */
export function lyric3dForgeParams(layer: Layer, settings: Creative3dSettings): Record<string, unknown> | null {
  if (!lyric3dActive(layer)) return null;
  const content = layer.textContent!;
  const clip = layer._textClip!;
  const look = activeLyricLook(content)!;
  const state = stateFor(layer.id);
  const now = performance.now();
  // An offline render sends every mask every frame: a frame can take longer than a send window.
  const resend = textClipFrameOffline() || now % RESEND_EVERY_MS < RESEND_FOR_MS;
  const fontReady = ensureFontLoaded(content.fontFamily, content.fontWeight, content.fontStyle);
  const layoutKey = [content.text, content.fontFamily, content.fontSize, content.fontWeight, content.fontStyle, content.letterSpacing, content.lineHeight, content.alignment, fontReady, fontLoadEpoch()].join('|');
  if (state.layoutKey !== layoutKey || !state.letters) {
    state.letters = layoutTextGlyphs(content, REF_W, REF_H);
    state.layoutKey = layoutKey;
  }
  // The core's frame clock (an offline render's own frames), not the wall clock.
  const time = textClipTime(state, clip, textClipFrameClock());
  const motion = showAudioMotion(getVisualAudioSnapshot(), 1);
  const draws = textLyricDraws(content, state.letters, time, REF_W, REF_H, {
    words: clip.words, clipDuration: clip.duration, lineRange: clip.lineRange,
    motion: { pulse: motion.pulse, swell: motion.swell, flow: motion.flow },
  });
  const glowing = settings.material === 'neon';
  const swarm = look.reveal === 'assemble';
  // Swarm: the grains are the letters; no slabs.
  const frame = swarm ? { pieces: [], words: [] } : lyric3dPieces(content, look, draws, glowing, state.sent, resend, glyphMask, now);
  const space = look.layout === 'space';
  const producer: Record<string, unknown> = {
    kind: 'creative',
    mode: 'pieces',
    material: settings.material,
    bevelMaterial: settings.bevelMaterial,
    sideMaterial: settings.sideMaterial,
    depth: round4(settings.depth * CREATIVE3D_SURFACE.height * 0.5),
    bevel: round4(settings.depth * CREATIVE3D_SURFACE.height * 0.5 * settings.bevel),
    color: cssLinear(content.color, [1, 0.4, 0.15]),
    glow: settings.glow,
    thickness: 1,
    wall: space ? 0 : settings.wall,
    music: settings.music,
    audioMotion: audioMotionPayload(motion),
    pieces: frame.pieces,
    ...(space ? { camera: 'scene' } : {}),
  };
  if (swarm) {
    const mask = lyricSwarmMask(content, state.letters, clip.words ?? []);
    if (mask) {
      // Each word's stage, from its letters (the first letter's reveal, the furthest exit).
      const stages: Array<{ p: number; a: number; e: number; x: number; y: number; n: number }> = [];
      for (const d of draws) {
        if (!d.stage) continue;
        const st = (stages[d.stage.word] ??= { p: 1, a: 0, e: 0, x: 0, y: 0, n: 0 });
        st.p = Math.min(st.p, d.stage.p); st.a = Math.max(st.a, d.stage.a); st.e = Math.max(st.e, d.stage.e);
        st.x += d.x; st.y += d.y; st.n += 1;
      }
      const list = stages.filter(Boolean);
      const { morph, spread } = swarmMorph(list);
      const leaving = list.reduce((m, st) => Math.max(m, st.e), 0);
      const sung = list.reduce((best, st) => (st.a > (best?.a ?? 0) ? st : best), null as (typeof list)[number] | null);
      const first = state.sent.get(mask.key);
      const send = resend || first === undefined || now - first < MASK_FRESH_MS;
      if (first === undefined) state.sent.set(mask.key, now);
      producer.swarm = {
        key: mask.key,
        rect: mask.rect,
        ...(send ? { mask: { w: mask.w, h: mask.h, b64: mask.alpha }, words: { w: mask.w, h: mask.h, b64: mask.words } } : {}),
        count: Math.round(60000 + 240000 * clamp01(num(look.varA, 0.5))),
        morph: round4(morph),
        spread,
        seek: round4(9 * (1 - smooth(leaving))),
        size: 0.0032,
        color: cssLinear(content.color, [0.85, 0.97, 1]),
        glow: round4(settings.glow * (0.4 + 1.2 * clamp01(num(look.varB, 0.6))) * (1 + (sung?.a ?? 0) * 0.6)),
        shock: sung && sung.n ? [round4(sung.x / sung.n / REF_W), round4(sung.y / sung.n / REF_H - 0.03)] : [0.5, 0.5],
      };
    }
  }
  const params = creative3dScene(producer, settings) as { forge: Record<string, any> };
  const forge = params.forge;
  // The 3D looks' own variations: Neon Fog's haze, Drift Atlas's depth of field.
  if (look.preset === 'neon-fog') forge.fog = { ...forge.fog, density: round4(forge.fog.density * (0.4 + 1.4 * clamp01(num(look.varB, 0.6)))) };
  // Neon: each lit word throws its colour into the haze and onto the wall behind it.
  if (glowing) {
    const lit = frame.words.filter((w) => w.glow > 0.05).sort((a, b) => b.glow - a.glow).slice(0, 4);
    for (const w of lit) {
      // From inside the tube toward the wall: the haze and the wall take the colour, no flare in frame.
      forge.lights.push({
        position: [round4(w.x), round4(w.y), round4(w.z + 0.06)], target: [round4(w.x), round4(w.y - 0.1), round4(w.z - 1.5)],
        angle: 1.25, innerAngle: 0.25, intensity: round4(7 * Math.min(2.5, w.glow)), color: w.color, softness: 1.6,
      });
    }
    // The tubes themselves carry the light: no lens streak, a softer bloom.
    forge.optics = { ...forge.optics, streak: 0, bloom: 0.42 };
  } else {
    // A key light finds the word being sung, so it catches the light as it is sung.
    const sung = frame.words.find((w) => w.a > 0.3);
    if (sung) {
      forge.lights.push({
        position: [round4(sung.x + 1.6), round4(sung.y + 1.8), round4(sung.z + 2.4)], target: [round4(sung.x), round4(sung.y), round4(sung.z)],
        angle: 0.32, innerAngle: 0.12, intensity: round4(140 * sung.a), color: [1, 0.97, 0.92], softness: 0.4,
      });
    }
  }
  if (space) {
    const dur = num(clip.duration, Infinity);
    const leaving = Number.isFinite(dur) ? smooth((time - (dur - Math.max(0.2, num(look.exitLength, 0.4)))) / Math.max(0.2, num(look.exitLength, 0.4))) : 0;
    const cam = travelCamera(frame.words, state, leaving);
    const dof = look.preset === 'drift-atlas' ? clamp01(num(look.varB, 0.7)) : settings.focus;
    forge.camera = { position: cam.position, target: cam.target, focalLength: 50, fStop: round4(1.8 + 9 * (1 - dof)), focusDistance: round4(cam.distance + 0.4) };
    forge.optics = { ...forge.optics, maxCoc: Math.round(4 + dof * 12) };
    forge.fog = { ...forge.fog, far: 40 };
  }
  return params;
}
