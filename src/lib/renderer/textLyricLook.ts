/**
 * Lyric look evaluator: turns a look (In · Active · Out · audio) and the
 * words' timings into per-letter motion and mask state for the native text
 * renderer. Pure: the same block time, words and audio give the same frame,
 * so scrubbing and offline renders match playback.
 *
 * Masks themselves (slit, iris, ink, sweep, rise, draw-on, burn, blur) run in
 * the text shader (TEXT_NATIVE_WGSL); this file decides which one each letter
 * is in, how far along it is, and the word box it is measured against.
 */
import type { LyricLook } from '../types';
import { decodeSet } from '../text/lyricLook';
import type { GlyphDraw, LyricWordSpan, TextGlyphMetric } from './textNative';

/** Mask kinds the text shader understands (g7.x). */
export const LYRIC_MASK = {
  none: 0,
  slit: 1,
  iris: 2,
  ink: 3,
  sweep: 4,
  rise: 5,
  drawOn: 6,
  burn: 7,
  blur: 8,
} as const;

/** The smooth music a look reads (AudioMotion's eased signals). */
export interface LyricAudio {
  /** 0..1 soft-attack hit surge. */
  pulse: number;
  /** 0..1 sustained energy (the voice, when stems exist). */
  swell: number;
  /** Music clock: drift runs on it, slowly even in silence. */
  flow: number;
}

export interface LyricLookFrame {
  look: LyricLook;
  spans: readonly LyricWordSpan[];
  letters: readonly TextGlyphMetric[];
  fontSize: number;
  /** Seconds into the block. */
  time: number;
  /** Length of the block (exits end here); unknown: no exit. */
  duration?: number;
  audio: LyricAudio;
  /** Words' stress, in span order. */
  stress?: ReadonlyArray<'hero' | 'soft' | undefined>;
  /** The frame, canvas px (stack and one-word layouts fill it). */
  width?: number;
  height?: number;
  /** A lyric scroll: the letters of the block's own line [from, to); the rest are the lines around it. */
  lineRange?: [number, number];
  /** Distance between lines, canvas px (a lyric scroll glides by it). */
  lineGap?: number;
}

/** One word's stages at one instant. */
export interface LyricWordPhase {
  /** 0..1 reveal (1 = fully in). */
  p: number;
  /** 0..1 how much it is the word being sung (eased in and out). */
  a: number;
  /** 0..1 how far through being sung. */
  sung: number;
  /** 0..1 exit (0 = not leaving). */
  e: number;
  /** Seconds its reveal starts. */
  revealAt: number;
}

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const smooth = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeIn = (x: number) => { const t = clamp01(x); return t * t; };
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** How long before a word is sung its reveal starts. */
export function revealLead(look: LyricLook): number {
  return Math.min(0.16, Math.max(0.02, num(look.revealLength, 0.32) * 0.5));
}

/** Stagger between words leaving (first word leaves first, the last ends with the block). */
function exitStagger(look: LyricLook): number {
  return Math.min(0.05, num(look.exitLength, 0.36) * 0.3);
}

/** Every word's stages at `time` (unit 'line' reveals all words with the first). */
export function lyricWordPhases(look: LyricLook, spans: readonly LyricWordSpan[], time: number, duration?: number): LyricWordPhase[] {
  const len = Math.max(0.02, num(look.revealLength, 0.32));
  const lead = revealLead(look);
  const exitLen = Math.max(0.02, num(look.exitLength, 0.36));
  const stagger = exitStagger(look);
  const n = spans.length;
  const first = n ? spans[0].start : 0;
  return spans.map((w, i) => {
    const revealAt = (look.unit === 'line' ? first : w.start) - lead;
    const p = look.reveal === 'none' ? 1 : clamp01((time - revealAt) / len);
    const a = smooth((time - w.start + 0.06) / 0.1) * (1 - smooth((time - w.end) / 0.18));
    const sung = clamp01((time - w.start) / Math.max(0.01, w.end - w.start));
    let e = 0;
    const next = spans[i + 1];
    if (look.layout === 'one' && next) {
      // One word at a time: each leaves as the next arrives.
      // One word at a time: each has left by the time the next starts to arrive (a short word leaves quicker).
      const nextAt = next.start - lead;
      const out = Math.max(0.04, Math.min(exitLen * 0.6, (nextAt - w.start) * 0.5));
      e = look.exit === 'none' ? (time >= nextAt ? 1 : 0) : clamp01((time - (nextAt - out)) / out);
    } else if (look.layout === 'scroll') {
      e = 0; // the line glides up and dims instead of leaving
    } else if (duration !== undefined && Number.isFinite(duration) && look.exit !== 'none') {
      const start = look.layout === 'one' ? duration - exitLen : duration - exitLen - stagger * (n - 1 - i);
      e = time >= duration ? 1 : clamp01((time - start) / exitLen);
    }
    return { p, a, sung, e, revealAt };
  });
}

interface WordBox { cx: number; cy: number; hw: number; hh: number; baseline: number }

function wordBoxes(spans: readonly LyricWordSpan[], letters: readonly TextGlyphMetric[], fontSize: number): WordBox[] {
  return spans.map((w) => {
    let minX = Infinity, maxX = -Infinity, baseline = 0, found = false;
    for (const l of letters) {
      if (l.index < w.from || l.index >= w.to) continue;
      minX = Math.min(minX, l.x);
      maxX = Math.max(maxX, l.x + l.width);
      baseline = l.y;
      found = true;
    }
    if (!found) return { cx: 0, cy: 0, hw: 0, hh: 0, baseline: 0 };
    return {
      cx: (minX + maxX) / 2,
      cy: baseline - fontSize * 0.34,
      hw: (maxX - minX) / 2 + fontSize * 0.04,
      hh: fontSize * 0.42,
      baseline,
    };
  });
}

/** For each letter index, the word it belongs to (punctuation joins the word before it). Letters
 *  outside `range` (a scroll's lines around the block's own) belong to none. */
function letterWords(spans: readonly LyricWordSpan[], count: number, range?: [number, number]): Int32Array {
  const map = new Int32Array(Math.max(0, count)).fill(-1);
  spans.forEach((w, i) => { for (let k = w.from; k < w.to && k < count; k++) map[k] = i; });
  const lo = range ? Math.max(0, range[0]) : 0;
  const hi = range ? Math.min(count, range[1]) : count;
  let last = -1;
  for (let k = lo; k < hi; k++) { if (map[k] >= 0) last = map[k]; else if (last >= 0) map[k] = last; }
  let next = -1;
  for (let k = hi - 1; k >= lo; k--) { if (map[k] >= 0) next = map[k]; else map[k] = next; }
  return map;
}

/** Where a word goes after the layout: its centre and its scale against the text at rest. */
interface WordPlace { cx: number; cy: number; s: number }

/**
 * Each word's stress after the auto pass: with nothing marked, a stack or a
 * one-word layout makes the longest word the hero (the first, on a tie).
 */
export function effectiveStress(
  look: Pick<LyricLook, 'layout'>, boxes: ReadonlyArray<{ hw: number }>, stress?: ReadonlyArray<'hero' | 'soft' | undefined>,
): Array<'hero' | 'soft' | undefined> {
  const marked = stress && stress.some((s) => s);
  if (marked) return boxes.map((_, i) => stress![i]);
  if (look.layout !== 'stack' && look.layout !== 'one') return boxes.map(() => undefined);
  let best = -1;
  boxes.forEach((b, i) => { if (best < 0 || b.hw > boxes[best].hw + 1e-6) best = i; });
  return boxes.map((_, i) => (i === best && boxes.length > 1 ? 'hero' : undefined));
}

/**
 * Stack: a poster column. Rows of a few short words, scaled to the column's
 * width; a hero word takes a row of its own and grows (varB, up to 4x), a
 * soft one shrinks. The column is centred where the line sat and shrinks to
 * fit the frame. One word: each word alone, as large as fits.
 */
function placeWords(
  look: LyricLook, boxes: readonly WordBox[], stress: ReadonlyArray<'hero' | 'soft' | undefined>,
  fs: number, width: number, height: number,
): WordPlace[] {
  const rest = boxes.map((b) => ({ cx: b.cx, cy: b.cy, s: 1 }));
  const live = boxes.filter((b) => b.hw > 0);
  // Space places words in depth in Apparition 3D (forge/lyric3d.ts); flat, it is the line as set.
  if (!live.length || look.layout === 'centre' || look.layout === 'scroll' || look.layout === 'space' || look.layout === 'wrap' || !look.layout) return rest;
  const heroCap = 2 + clamp01(num(look.varB, 0.5)) * 2;
  if (look.layout === 'one') {
    return boxes.map((b, i) => {
      if (b.hw <= 0) return rest[i];
      const cap = stress[i] === 'hero' ? heroCap + 0.6 : stress[i] === 'soft' ? 1.6 : 2.8;
      const s = Math.max(0.2, Math.min(cap, (width * 0.8) / (2 * b.hw), (height * 0.5) / (2 * b.hh)));
      return { cx: width / 2, cy: height / 2, s };
    });
  }
  // Stack.
  const space = fs * 0.26;
  const column = width * 0.74;
  const minX = Math.min(...live.map((b) => b.cx - b.hw));
  const maxX = Math.max(...live.map((b) => b.cx + b.hw));
  const midY = live.reduce((m, b) => m + b.cy, 0) / live.length;
  const own = boxes.map((b, i) => (stress[i] === 'soft' ? 0.7 : 1) * 2 * Math.max(0, b.hw - fs * 0.04));
  const rows: number[][] = [];
  let row: number[] = [];
  let rowW = 0;
  boxes.forEach((b, i) => {
    if (b.hw <= 0) return;
    const hero = stress[i] === 'hero';
    // Short rows read as a poster: two words at most, fewer when they are long.
    if (hero || (row.length && (row.length >= 2 || rowW + space + own[i] > column / 2.2))) {
      if (row.length) rows.push(row);
      row = []; rowW = 0;
    }
    row.push(i);
    rowW += (row.length > 1 ? space : 0) + own[i];
    if (hero) { rows.push(row); row = []; rowW = 0; }
  });
  if (row.length) rows.push(row);
  const sized = rows.map((r) => {
    const w = r.reduce((m, i) => m + own[i], 0) + space * (r.length - 1);
    const hero = r.some((i) => stress[i] === 'hero');
    const s = Math.max(0.4, Math.min(hero ? heroCap : r.length > 1 ? 1.6 : 2.2, column / Math.max(1, w)));
    return { r, s, w };
  });
  const lineH = (s: number) => fs * 0.86 * s;
  let total = sized.reduce((m, x) => m + lineH(x.s), 0);
  const fit = Math.min(1, (height * 0.84) / Math.max(1, total));
  total *= fit;
  const out = rest.slice();
  const cx0 = Math.max(width * 0.2, Math.min(width * 0.8, (minX + maxX) / 2));
  let y = Math.max(total / 2 + height * 0.05, Math.min(height - total / 2 - height * 0.05, midY)) - total / 2;
  for (const { r, s: rs, w } of sized) {
    const s = rs * fit;
    const h = lineH(s);
    let x = cx0 - (w * s) / 2;
    for (const i of r) {
      const ws = (stress[i] === 'soft' ? 0.7 : 1) * s;
      const wpx = own[i] * s;
      out[i] = { cx: x + wpx / 2, cy: y + h / 2, s: ws };
      x += wpx + space * s;
    }
    y += h;
  }
  return out;
}

function parseRgb(value: string, fallback: [number, number, number]): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(value ?? '').trim());
  if (!m) return fallback;
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
const mix3 = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * Apply the look to one frame's letter draws (from the text at rest). Returns
 * the draws to send: pools of light first (behind), the letters, then sparks.
 */
export function applyLyricLook(draws: GlyphDraw[], frame: LyricLookFrame): GlyphDraw[] {
  const { look, spans, letters, time } = frame;
  if (!spans.length) return draws;
  const fs = Math.max(1, frame.fontSize);
  const phases = lyricWordPhases(look, spans, time, frame.duration);
  const restBoxes = wordBoxes(spans, letters, fs);
  const count = letters.reduce((m, l) => Math.max(m, l.index + 1), 0);
  const range = look.layout === 'scroll' ? frame.lineRange : undefined;
  const owner = letterWords(spans, count, range);
  const stressed = effectiveStress(look, restBoxes, frame.stress);
  const places = placeWords(look, restBoxes, stressed, fs, Math.max(2, num(frame.width, 1920)), Math.max(2, num(frame.height, 1080)));
  // A lyric scroll: the line glides up from where the next line sits, and on out to where the last one sat.
  const gap = num(frame.lineGap, fs * 1.2);
  const exitLen = Math.max(0.05, num(look.exitLength, 0.36));
  const dur = frame.duration;
  const leaving = range && dur !== undefined && Number.isFinite(dur) ? easeIn(clamp01((time - (dur - exitLen)) / exitLen)) : 0;
  const arriving = range ? 1 - easeOut(clamp01(time / 0.45)) : 0;
  const scrollY = range ? gap * arriving - gap * leaving : 0;
  // The words' boxes where the layout puts them (lights follow them).
  const boxes: WordBox[] = restBoxes.map((b, i) => ({ cx: places[i].cx, cy: places[i].cy + scrollY, hw: b.hw * places[i].s, hh: b.hh * places[i].s, baseline: b.baseline }));
  const accent = parseRgb(look.accent, [1, 0.82, 0.25]);
  const edge = parseRgb(look.edge, [1, 0.82, 0.66]);
  const pulse = clamp01(num(frame.audio.pulse));
  const swell = clamp01(num(frame.audio.swell));
  const flow = num(frame.audio.flow, time);
  const amount = clamp01(num(look.activeAmount, 0.6));
  const punch = clamp01(num(look.punch));
  const glowAmt = clamp01(num(look.glow));
  const drift = clamp01(num(look.drift));
  const varA = clamp01(num(look.varA, 0.5));
  const varB = clamp01(num(look.varB, 0.5));
  const seed = num(look.seed, 1);
  // Wrap: the line round a column wider than the line.
  const wrapLive = restBoxes.filter((b) => b.hw > 0);
  const wrapMin = wrapLive.length ? Math.min(...wrapLive.map((b) => b.cx - b.hw)) : 0;
  const wrapMax = wrapLive.length ? Math.max(...wrapLive.map((b) => b.cx + b.hw)) : 0;
  const wrapCx = (wrapMin + wrapMax) / 2;
  // The line's ends turn about 43 degrees: round enough to read as a column, flat enough to read.
  const wrapR = Math.max(fs, (wrapMax - wrapMin) / 2 / 0.75);
  const wrapSway = look.layout === 'wrap' ? Math.sin(num(frame.audio.flow, time) * 0.25 + seed) * 0.18 * (0.3 + drift) : 0;
  // Letters per word, for letter staggers.
  const wordLen = spans.map((w) => Math.max(1, w.to - w.from));
  const lettersLen = Math.max(0.02, num(look.revealLength, 0.32));
  const decodeChars = look.reveal === 'decode' || look.exit === 'decode' ? decodeSet(varA) : '';
  const tick = Math.floor(time * 24);

  const out: GlyphDraw[] = [];
  const pools: GlyphDraw[] = [];
  const sparks: GlyphDraw[] = [];

  for (const d of draws) {
    if (d.index === undefined) { out.push(d); continue; }
    if (range && (d.index < range[0] || d.index >= range[1])) {
      // The lines around the block's own: dim and soft. The one above was the line just sung (it
      // dims as this one arrives); the one below brightens a little as this one leaves.
      const above = d.index < range[0];
      const level = above ? 0.28 + 0.72 * arriving : 0.28 + 0.3 * leaving;
      out.push({
        ...d, alpha: num(d.alpha, 1) * level, offsetY: num(d.offsetY) + scrollY,
        mask: { kind: LYRIC_MASK.blur, p: 0.3 * (1 - (above ? arriving : leaving * 0.5)), box: [d.x, d.y, 1, 1], paramA: 0, paramB: 0, edge },
      });
      continue;
    }
    const wi = d.index < owner.length ? owner[d.index] : -1;
    if (wi < 0) { out.push(d); continue; }
    const ph = phases[wi];
    const box = restBoxes[wi];
    const place = places[wi];
    const span = spans[wi];
    const k = d.index - span.from;
    const n = wordLen[wi];
    const hero = stressed[wi] === 'hero';
    const base: [number, number, number] = d.fill ?? [1, 1, 1];

    // Letter unit: each letter reveals on its own slice of the word.
    let p = ph.p;
    if (look.unit === 'letter' && look.reveal !== 'none') {
      const step = Math.min(0.07, Math.max(0.025, (span.end - span.start) / n)) * (1.5 - varB * (look.reveal === 'decode' ? 1 : 0));
      p = clamp01((time - (ph.revealAt + k * step)) / lettersLen);
    }
    const e = ph.e;
    const a = ph.a;

    let alpha = num(d.alpha, 1);
    let scale = 1;
    let ox = 0, oy = 0, rot = 0;
    let fill = base;
    let glow = 0;
    let glowTint: [number, number, number] = accent;
    let embolden = 0;
    let maskKind: number = LYRIC_MASK.none;
    let maskP = 0;
    let char = d.char;

    // ── In ──
    if (p <= 0) { alpha = 0; }
    else if (p < 1) {
      switch (look.reveal) {
        case 'fade': case 'assemble': alpha *= easeOut(p); oy += (1 - easeOut(p)) * fs * 0.08; break;
        case 'slit': maskKind = LYRIC_MASK.slit; maskP = easeOut(p); break;
        case 'iris': maskKind = LYRIC_MASK.iris; maskP = easeOut(p); break;
        case 'ink': maskKind = LYRIC_MASK.ink; maskP = p; break;
        case 'sweep': maskKind = LYRIC_MASK.sweep; maskP = p; break;
        case 'rise': maskKind = LYRIC_MASK.rise; oy += (1 - easeOut(p)) * fs * 0.95; break;
        case 'drawOn': maskKind = LYRIC_MASK.drawOn; maskP = p; break;
        case 'spot': alpha *= easeOut(p); break;
        case 'push': {
          const s = 1 + (1 - easeOut(p)) * 2.4;
          scale *= s;
          alpha *= clamp01(p * 2.2);
          maskKind = LYRIC_MASK.blur; maskP = (1 - easeOut(p)) * 0.8;
          break;
        }
        case 'decode': {
          if (decodeChars) char = decodeChars[Math.floor(hash(tick * 31 + d.index * 7 + seed) * decodeChars.length)];
          alpha *= 0.55 + 0.45 * p;
          break;
        }
        default: break;
      }
    }

    // ── Active (the word being sung) ──
    if (alpha > 0 && a > 0) {
      switch (look.active) {
        case 'lift': scale *= 1 + a * (0.04 + 0.12 * amount); break;
        case 'ignite': glow = Math.max(glow, a * (10 + 26 * amount)); fill = mix3(fill, accent, a * 0.35); break;
        case 'weight': embolden = a * amount * fs * 0.035; fill = mix3(fill, accent, a); break;
        case 'pop': {
          scale *= 1 + 0.22 * a * amount;
          glow = Math.max(glow, 26 * a * amount);
          fill = mix3(fill, accent, a);
          break;
        }
        default: break;
      }
    }
    if (look.active === 'inkSweep' && time >= span.start && alpha > 0) {
      const letterP = clamp01(ph.sung * n - k);
      fill = mix3(fill, accent, letterP * (0.4 + 0.6 * amount));
    }
    if (look.reveal === 'spot' && p >= 1) {
      // Lit while about to be sung and while sung; words already sung sink to the dim level.
      const lit = Math.max(a, time < span.start ? 1 : 0);
      alpha *= clamp01(num(look.dim, 0.35)) + (1 - clamp01(num(look.dim, 0.35))) * lit;
    }

    // ── Smooth audio ──
    if (alpha > 0 && e < 1) {
      // Pulse: a small push on every word shown, a bigger one (and wider tracking) on the word being sung.
      const kick = punch * pulse;
      scale *= 1 + kick * (0.025 + 0.1 * a + (hero ? 0.04 : 0));
      ox += (d.x - box.cx) * kick * a * 0.1;
      if (look.active === 'weight') embolden += kick * a * fs * 0.02;
      if (glowAmt > 0) {
        const g = glowAmt * (0.25 + 0.75 * swell) * (8 + 14 * a);
        if (g > glow) { glow = g; glowTint = look.active === 'ignite' || look.active === 'pop' ? accent : mix3(fill, accent, 0.5); }
      }
      if (drift > 0) {
        oy += Math.sin(flow * 0.35 + wi * 1.7 + seed) * drift * fs * 0.05;
        rot += Math.sin(flow * 0.27 + wi * 2.3 + seed * 0.5) * drift * 0.03;
      }
    }
    // A tilt the look sets per word (Poster Punch's tilt; re-rolled by Vary).
    if (look.preset === 'poster-punch') rot += (hash(wi * 13.1 + seed) - 0.5) * varA * 0.22;
    // Scroll: the line dims as it glides out (it becomes the line above).
    if (range && leaving > 0) alpha *= 1 - 0.72 * leaving;

    // ── Out ──
    if (e > 0) {
      switch (look.exit) {
        case 'fade': alpha *= 1 - e; break;
        case 'blur': case 'dissolve': maskKind = LYRIC_MASK.blur; maskP = e; alpha *= 1 - easeIn(e); scale *= 1 + e * 0.08; break;
        case 'fall': {
          const el = clamp01(e * 1.3 - (k / n) * 0.3);
          oy += easeIn(el) * fs * 6;
          rot += (hash(d.index * 3.7 + seed) - 0.5) * 1.8 * easeIn(el);
          alpha *= 1 - clamp01((el - 0.7) / 0.3);
          break;
        }
        case 'burn': maskKind = LYRIC_MASK.burn; maskP = e; break;
        case 'slitClose': maskKind = LYRIC_MASK.slit; maskP = 1 - easeIn(e); break;
        case 'decode': {
          if (decodeChars && e > k / n * 0.7) char = decodeChars[Math.floor(hash(tick * 17 + d.index * 5 + seed) * decodeChars.length)];
          alpha *= 1 - clamp01((e - 0.7) / 0.3);
          break;
        }
        default: alpha = e >= 1 ? 0 : alpha; break;
      }
    }

    // The layout moves and scales the word; the stages scale it again about its (new) centre.
    const px = d.x + num(d.offsetX);
    const py = d.y + num(d.offsetY);
    const s = place.s * scale;
    const next: GlyphDraw = {
      ...d,
      char,
      alpha: clamp01(alpha),
      offsetX: place.cx + (px - box.cx) * s + ox * place.s - d.x,
      offsetY: place.cy + (py - box.cy) * s + oy * place.s + scrollY - d.y,
      scaleX: num(d.scaleX, 1) * s,
      scaleY: num(d.scaleY, 1) * s,
      rotation: num(d.rotation) + rot,
      fill,
      glow: Math.max(num(d.glow), glow * place.s),
      glowTint: glow > 0 ? glowTint : d.glowTint,
      embolden: embolden * place.s,
      stage: { p, a, e, word: wi, hero, sung: ph.sung },
    };
    if (look.layout === 'wrap') {
      // Round the column: x by the angle's sine, narrower and darker as it turns away; gone round the back.
      const fx = d.x + num(next.offsetX);
      const angle = (fx - wrapCx) / wrapR + wrapSway;
      const facing = Math.cos(angle);
      next.offsetX = wrapCx + wrapR * Math.sin(angle) - d.x;
      next.scaleX = num(next.scaleX, 1) * Math.max(0.02, facing);
      next.alpha = facing <= 0.05 ? 0 : num(next.alpha, 1) * (0.35 + 0.65 * Math.min(1, facing * 1.4));
      next.wrap = { angle, radius: wrapR };
    }
    if (maskKind !== LYRIC_MASK.none) {
      next.mask = {
        kind: maskKind,
        p: maskP,
        // Measured against where the layout puts the word (the rise clip stays at its baseline).
        box: [place.cx, place.cy + scrollY, box.hw * place.s, box.hh * place.s],
        scale: place.s,
        paramA: varA,
        paramB: varB,
        edge,
      };
    }
    out.push(next);
  }

  // Follow Spot: a soft pool of light on the word being sung.
  if (look.reveal === 'spot') {
    phases.forEach((ph, i) => {
      const k = ph.a * (1 - ph.e);
      if (k <= 0.01) return;
      const b = boxes[i];
      pools.push({
        pool: { rx: b.hw * (1.1 + varA * 1.4) + fs * 0.3, ry: b.hh * (1.3 + varA * 1.2) + fs * 0.2 },
        x: b.cx, y: b.cy + fs * 0.08, alpha: k * (0.12 + 0.3 * varB), fill: parseRgb(look.edge, [1, 0.93, 0.8]),
      });
    });
  }

  // Mask light: the slit's two hot edges and the draw-on pen tip, as soft light (no seams between letters).
  phases.forEach((ph, i) => {
    const b = boxes[i];
    if (b.hw <= 0) return;
    const slitP = look.reveal === 'slit' && ph.p > 0 && ph.p < 1 && ph.e === 0 ? easeOut(ph.p)
      : look.exit === 'slitClose' && ph.e > 0 && ph.e < 1 ? 1 - easeIn(ph.e) : -1;
    if (slitP > 0) {
      const ang = (varA - 0.5) * 1.0;
      const open = slitP * b.hh * 1.15;
      const strength = (1 - slitP * 0.55) * (0.35 + 0.65 * varB) * Math.min(1, slitP / 0.08);
      for (const side of [-1, 1]) {
        pools.push({
          pool: { rx: b.hw * 1.4, ry: Math.max(2, fs * 0.035) }, rotation: ang,
          x: b.cx - Math.sin(ang) * open * side, y: b.cy + Math.cos(ang) * open * side,
          alpha: Math.min(1, strength * 1.6), fill: edge,
        });
      }
    }
    if (look.reveal === 'drawOn' && ph.p > 0 && ph.p < 1 && ph.e === 0) {
      const pen = b.cx - b.hw + ph.p * 2.6 * b.hw;
      if (pen <= b.cx + b.hw * 1.05) {
        const k = (1 - smooth((ph.p - 0.8) / 0.2)) * (0.4 + 0.6 * varB);
        sparks.push({ pool: { rx: b.hh * 0.9, ry: b.hh * 0.9 }, x: pen, y: b.cy, alpha: k * 0.8, fill: edge });
        sparks.push({ pool: { rx: fs * 0.05, ry: fs * 0.05 }, x: pen, y: b.cy, alpha: k, fill: [1, 0.97, 0.9] });
      }
    }
  });

  // Sparks: soft points shed off the word being sung, more on the beat.
  const sparkAmt = clamp01(num(look.sparks));
  if (sparkAmt > 0) {
    phases.forEach((ph, i) => {
      const live = Math.max(ph.a, ph.e > 0 && ph.e < 1 && look.exit === 'burn' ? 1 : 0);
      if (live <= 0.01) return;
      const b = boxes[i];
      const total = Math.round(6 + sparkAmt * 22);
      for (let s = 0; s < total; s++) {
        const r1 = hash(i * 91 + s * 7.3 + seed), r2 = hash(i * 37 + s * 3.1 + seed * 2), r3 = hash(s * 11.7 + i);
        const life = 0.7 + r3 * 0.6;
        const age = ((time + r1 * life) % life) / life;
        const x = b.cx + (r2 - 0.5) * b.hw * 2 + (r1 - 0.5) * fs * 0.5 * age;
        const y = b.cy + (r3 - 0.5) * b.hh * 1.2 - age * fs * (0.6 + r1 * 0.8);
        const strength = live * (1 - age) * (0.35 + 0.65 * pulse);
        if (strength < 0.02) continue;
        const size = fs * (0.012 + r2 * 0.018);
        sparks.push({ pool: { rx: size * 2.4, ry: size * 2.4 }, x, y, alpha: strength, fill: edge });
      }
    });
  }

  return pools.length || sparks.length ? [...pools, ...out, ...sparks] : out;
}
