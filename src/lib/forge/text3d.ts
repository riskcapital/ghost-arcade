// A Text layer in Apparition 3D (no lyric look playing): every letter is its
// own bevelled slab (the core's creative `pieces` body), placed each frame
// from the same draws the 2D renderer packs (renderer/textNative.ts), on the
// same clock. So the animation, its speed, stagger, loop and direction, the
// sound reaction, tiling, the long-text reader, the lyric highlight,
// keyframes and modulation all move the slabs as they move the flat letters:
//
// - position, rotation and scale are the letter's own, in 3D;
// - a fade sinks the letter back into the wall (and dims what glows);
// - Flip Letters, Drum Roll and Perspective 3D turn for real instead of
//   squashing;
// - the fill colour tints the slab (metals and glass too), the outline
//   colour the bevel, the background the wall; the 3D section's turns
//   rotate the whole block in space and its light angle moves the key light
//   (its depth, bevel and extrusion colour are the Apparition panel's).
import type { Layer, TextContent } from '../types';
import {
  layoutTextGlyphs, parseCssColor, resolveTextReader, resolveTextReaderAt, textFrameDraws,
  TEXT_DRAW_MODES, TEXT_MAX_TILE_AXIS, TEXT_TILE_STYLE_LIST,
  type GlyphDraw, type TextGlyphMetric,
} from '../renderer/textNative';
import { textClipFrameClock, textClipFrameOffline, textClipTime } from '../sync/native/textClipTime';
import { getVisualAudioSnapshot } from '../audio/visualAudio';
import { ensureFontLoaded, fontLoadEpoch } from '../text/bundledFonts';
import { bytesToBase64, CREATIVE3D_SURFACE, creative3dScene, defaultCreative3d, type Creative3dSettings } from './creative3d';
import { apparitionAvailable } from '../features';
import { glyphMask, type GlyphMask, type Lyric3dPiece } from './lyric3d';

const H = CREATIVE3D_SURFACE.height;
const REF_H = CREATIVE3D_SURFACE.referenceH;
const REF_W = Math.round((REF_H * 16) / 9);
const ASPECT = REF_W / REF_H;
/** The surface camera's distance (creative3d.rs surface_camera: 85 mm). */
const CAMERA_DISTANCE = (ASPECT * H * 85) / 36;
/** The core draws at most this many pieces (creative3d.rs MAX_PIECES). */
export const TEXT3D_MAX_PIECES = 600;
const MASK_FRESH_MS = 400;
const RESEND_EVERY_MS = 6000;
const RESEND_FOR_MS = 250;
/** A solid (a typewriter's cursor) is this many reference px of opaque mask. */
const SOLID_KEY = 'text3d-solid';
const SOLID_PX = 12;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round4 = (x: number) => Math.round(x * 10000) / 10000 || 0;
const lin = (c: number) => Math.pow(clamp(c, 0, 1), 2.2);
const linear = (rgb: readonly number[]): [number, number, number] => [round4(lin(rgb[0])), round4(lin(rgb[1])), round4(lin(rgb[2]))];

/** A css colour as linear rgb, or null when it is transparent or unreadable. */
export function cssLinearOrNull(css: string | undefined | null): [number, number, number] | null {
  if (!css || css === 'transparent') return null;
  const c = parseCssColor(css);
  if (!(c[3] > 0.01)) return null;
  return linear(c);
}

export interface Text3dPiece extends Lyric3dPiece { sx?: number; sy?: number }

// ---------------------------------------------------------------- looks

/** A Text layer's letter looks, side by side in one picker: flat letters
 *  (the 2D renderer) or lit slabs (Apparition) in a material. The engine is
 *  the look's own; there is no separate render mode. */
export interface TextLetterLook { id: string; name: string; engine: '2d' | 'apparition'; material?: string; bevelMaterial?: string; sideMaterial?: string }
export const TEXT_LETTER_LOOKS: readonly TextLetterLook[] = [
  { id: 'flat', name: 'Flat', engine: '2d' },
  { id: 'chrome', name: 'Chrome', engine: 'apparition', material: 'chrome', bevelMaterial: 'chrome', sideMaterial: 'brass' },
  { id: 'brass', name: 'Brass', engine: 'apparition', material: 'brass', bevelMaterial: 'brass', sideMaterial: 'brass' },
  { id: 'frosted-glass', name: 'Frosted glass', engine: 'apparition', material: 'frosted-glass', bevelMaterial: 'chrome', sideMaterial: 'chrome' },
  { id: 'neon', name: 'Neon', engine: 'apparition', material: 'neon', bevelMaterial: 'neon', sideMaterial: 'chrome' },
];

/** The look a text uses. A project saved with the old Render switch on
 *  Apparition 3D opens as the slab look of its material (same picture). */
export function textLetterLook(content: Pick<TextContent, 'apparition3d'>): string {
  const a = content.apparition3d;
  if (a?.render !== 'apparition3d') return 'flat';
  return TEXT_LETTER_LOOKS.some((l) => l.id === a.material) ? a.material! : 'chrome';
}

/** What picking a letter look writes. Slab looks keep the text's own 3D
 *  options (depth, haze, wall…); the faces follow the look. Flat keeps them for later. */
export function applyTextLetterLook(id: string, current?: Partial<Creative3dSettings>): Partial<TextContent> | null {
  const look = TEXT_LETTER_LOOKS.find((l) => l.id === id);
  if (!look) return null;
  if (look.engine === '2d') return current ? { apparition3d: { ...current, render: '2d' } } : {};
  if (!apparitionAvailable()) return null;
  return {
    apparition3d: {
      ...defaultCreative3d('text'), ...(current ?? {}), render: 'apparition3d',
      material: look.material, bevelMaterial: look.bevelMaterial, sideMaterial: look.sideMaterial,
    },
  };
}

// ---------------------------------------------------------------- masks

/** Letters are meshed at a font size on a ladder (eighth octaves), so a
 *  keyframed size scales the slabs instead of remeshing every frame. */
export function maskFontSize(fs: number): number {
  const f = clamp(num(fs, 120), 4, 1000);
  return Math.pow(2, Math.round(Math.log2(f) * 8) / 8);
}

export interface Text3dMask extends GlyphMask {
  /** The letter's real size over the size it was meshed at. */
  ratio: number;
}

export function text3dGlyphMask(content: TextContent, ch: string): Text3dMask | null {
  const fs = clamp(num(content.fontSize, 120), 4, 1000);
  const key = maskFontSize(fs);
  const m = glyphMask({ ...content, fontSize: key }, ch, key > 240 ? 168 : 112);
  return m ? { ...m, ratio: fs / key } : null;
}

let solidMask: GlyphMask | null = null;
function solid(): GlyphMask {
  if (!solidMask) {
    const n = SOLID_PX + 4;
    const bytes = new Uint8Array(n * n);
    for (let y = 2; y < n - 2; y++) for (let x = 2; x < n - 2; x++) bytes[y * n + x] = 255;
    solidMask = { key: SOLID_KEY, w: n, h: n, b64: bytesToBase64(bytes), size: [round4(n / REF_W), round4(n / REF_H)], cx: 0, cy: 0 };
  }
  return solidMask;
}

// ---------------------------------------------------------------- tiles

/** One tile of the text repeated (renderer/textNative.ts vs_glyph, in reference px). */
export interface Text3dTile { cx: number; cy: number; size: number; turn: number; alpha: number }

/** The tiles the 2D vertex stage repeats the block into, and the block's
 *  centre they are fitted around; null when the text is not tiled. */
export function text3dTiles(content: TextContent, letters: readonly TextGlyphMetric[], clockTime: number, width = REF_W, height = REF_H):
  { tiles: Text3dTile[]; centre: [number, number] } | null {
  const tile = content.tile?.enabled ? content.tile : null;
  if (!tile || !letters.length) return null;
  const cols = clamp(Math.round(num(tile.columns, 3)), 1, TEXT_MAX_TILE_AXIS);
  const rows = clamp(Math.round(num(tile.rows, 3)), 1, TEXT_MAX_TILE_AXIS);
  const style = Math.max(0, TEXT_TILE_STYLE_LIST.indexOf(tile.style));
  const extra = style === 1 || style === 4 || style === 6 ? 1 : 0;
  const scale = clamp(num(tile.scale, 1), 0.2, 3);
  const tt = Math.max(0, clockTime) * clamp(num(tile.speed, 0.3), 0, 4);
  const vary = clamp(num(tile.variation, 0.6), 0, 1);
  const fs = num(content.fontSize, 120);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const l of letters) {
    minX = Math.min(minX, l.x); maxX = Math.max(maxX, l.x + l.width);
    minY = Math.min(minY, l.y - fs * 0.8); maxY = Math.max(maxY, l.y + fs * 0.25);
  }
  const cellW = width / cols, cellH = height / rows;
  const fit = clamp(Math.min((cellW * 0.86) / Math.max(1, maxX - minX), (cellH * 0.74) / Math.max(1, maxY - minY)), 0.02, 8);
  const drawCols = cols + extra;
  const fract = (x: number) => x - Math.floor(x);
  const tiles: Text3dTile[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < drawCols; col++) {
      const odd = row % 2 === 1;
      const h = fract(Math.sin((col + 1) * 127.1 + (row + 7) * 311.7) * 43758.5453);
      const h2 = fract(h * 91.7 + 0.37);
      let size = fit * scale;
      let turn = 0;
      let shift = 0;
      let alpha = 1;
      if (style === 1 && odd) shift = 0.5;
      if (style === 2 || style === 7) size *= 1 + ((0.45 + (1.75 - 0.45) * h) - 1) * vary;
      if ((style === 3 || style === 7) && h2 > 1 - 0.55 * Math.max(vary, 0.25)) turn = Math.PI / 2;
      if (style === 4) shift = tt * (odd ? -1 : 1);
      if (style === 5 && odd) turn = Math.PI;
      if (style === 6) shift = row * 0.35 + tt;
      if (style === 7) alpha = 1 + ((0.35 + 0.65 * fract(h * 57.3)) - 1) * vary;
      let cx = (col + 0.5) * cellW;
      if (extra) {
        const wrapped = col + shift - Math.floor((col + shift) / drawCols) * drawCols;
        cx = wrapped * cellW;
      }
      tiles.push({ cx, cy: (row + 0.5) * cellH, size, turn, alpha });
    }
  }
  return { tiles, centre: [(minX + maxX) / 2, (minY + maxY) / 2] };
}

// ---------------------------------------------------------------- turns

type M3 = [number, number, number, number, number, number, number, number, number];

/** Rz(c) Ry(b) Rx(a), row major (the core's piece turn: creative3d.rs). */
export function turnMatrix(a: number, b: number, c: number): M3 {
  const [sa, ca, sb, cb, sc, cc] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)];
  return [
    cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa,
    sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa,
    -sb, cb * sa, cb * ca,
  ];
}

function mul3(p: M3, q: M3): M3 {
  const o = new Array(9).fill(0) as M3;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = p[r * 3] * q[c] + p[r * 3 + 1] * q[3 + c] + p[r * 3 + 2] * q[6 + c];
  return o;
}

/** The turns (about x, y, z) of a matrix built as Rz Ry Rx. */
export function turnAngles(m: M3): [number, number, number] {
  const b = Math.asin(clamp(-m[6], -1, 1));
  return [Math.atan2(m[7], m[8]), b, Math.atan2(m[3], m[0])];
}

/** A turn folded to face the camera (-90..90 degrees): a full spin reads as
 *  card after card, never the slab's open back. */
export function faceOn(angle: number): number {
  return Math.atan(Math.tan(angle));
}

// ---------------------------------------------------------------- pieces

export interface Text3dFrameOptions {
  content: TextContent;
  draws: readonly GlyphDraw[];
  letters: readonly TextGlyphMetric[];
  /** The animation's clock (seconds, before speed). */
  time: number;
  /** The slab's depth (metres): a faded letter sinks this far into the wall. */
  depth: number;
  /** Turns of the whole block (radians, about x, y, z), about the frame's centre. */
  block?: [number, number, number];
  tiles?: { tiles: Text3dTile[]; centre: [number, number] } | null;
  sent: Map<string, number>;
  resend: boolean;
  now?: number;
  maskOf?: (content: TextContent, ch: string) => Text3dMask | null;
}

/**
 * The letters as pieces for one frame. Masks go out the first time a key is
 * used (and with `resend`, all again); the rest is a few numbers a letter.
 */
export function text3dPieces(o: Text3dFrameOptions): Text3dPiece[] {
  const { content, draws, letters, depth, sent, resend } = o;
  const now = o.now ?? 0;
  const maskOf = o.maskOf ?? text3dGlyphMask;
  const anim = content.animation;
  const type = anim?.type ?? 'none';
  const speed = Math.max(0.05, num(anim?.speed, 1));
  const dirSign = anim?.direction === 'reverse' ? -1 : 1;
  const t = o.time * speed;
  const base = parseCssColor(content.color);
  const [bx, by, bz] = o.block ?? [0, 0, 0];
  const turning = bx !== 0 || by !== 0 || bz !== 0;
  const blockM = turning ? turnMatrix(bx, by, bz) : null;
  const tiles = o.tiles?.tiles.length ? o.tiles.tiles : [{ cx: 0, cy: 0, size: 1, turn: 0, alpha: 1 }];
  const tileCentre = o.tiles?.centre ?? [0, 0];
  const tiled = !!o.tiles?.tiles.length;
  const byIndex = new Map<number, TextGlyphMetric>();
  for (const l of letters) byIndex.set(l.index, l);
  const additive = new Map<string, number>();
  const pieces: Text3dPiece[] = [];
  /** A turned block: how far it must come forward to stay clear of the wall. */
  let blockLift = 0;

  tiles: for (const tile of tiles) {
    for (const d of draws) {
      if (pieces.length >= TEXT3D_MAX_PIECES) break tiles;
      if (d.pool) continue;
      const mode = d.mode ?? TEXT_DRAW_MODES.normal;
      let alpha = clamp(num(d.alpha, 1), 0, 1) * tile.alpha;
      // A solid: a cursor is a thin slab; washes and scanlines have no 3D meaning.
      let m: (GlyphMask & { ratio?: number }) | null;
      let sx: number, sy: number, rot = 0;
      let px: number, py: number;
      let turnX = 0, turnY = 0;
      if (d.solid) {
        if (alpha < 0.5 || d.solid.w * d.solid.h > REF_W * REF_H * 0.05) continue;
        m = solid();
        sx = Math.max(0.5, d.solid.w) / SOLID_PX;
        sy = Math.max(0.5, d.solid.h) / SOLID_PX;
        px = d.x + d.solid.w / 2;
        py = d.y + d.solid.h / 2;
      } else {
        if (!d.char || !d.char.trim()) continue;
        m = maskOf(content, d.char);
        if (!m) continue;
        const ratio = m.ratio ?? 1;
        sx = num(d.scaleX, 1);
        sy = num(d.scaleY, 1);
        rot = num(d.rotation);
        px = d.x + num(d.offsetX);
        py = d.y + num(d.offsetY);
        const l = d.index !== undefined ? byIndex.get(d.index) : undefined;
        // Flips and drums turn for real: the letter at its place, edge on and round again.
        if (type === 'flipLetters' && l) {
          const phase = t * 2 * dirSign + l.index * 0.3;
          const amount = clamp((Math.abs(sx) - 0.3) / 0.7, 0, 1);
          turnY = Math.acos(amount) * Math.sign(Math.sin(phase) * Math.cos(phase) || 1);
          px = l.x; py = l.y; sx = 1; alpha = 1;
        } else if (type === 'drumRoll' && l) {
          const phase = t * 2.2 * dirSign - l.index * 0.28;
          turnX = Math.acos(clamp(Math.abs(sy), 0, 1)) * Math.sign(Math.sin(phase) * sy || 1);
          px = l.x; py = l.y; sy = 1; alpha = 1;
        }
        // Translate to the pen, turn, then scale (as the 2D quads are placed).
        const lx = m.cx * ratio * sx;
        const ly = m.cy * ratio * sy;
        const c = Math.cos(rot), s = Math.sin(rot);
        px += lx * c - ly * s;
        py += lx * s + ly * c;
        sx *= ratio;
        sy *= ratio;
      }
      if (alpha <= 0.02) continue;
      // The tile's place, size and turn.
      if (tiled) {
        const rx = px - tileCentre[0], ry = py - tileCentre[1];
        const c = Math.cos(tile.turn), s = Math.sin(tile.turn);
        px = tile.cx + (rx * c - ry * s) * tile.size;
        py = tile.cy + (rx * s + ry * c) * tile.size;
        sx *= tile.size;
        sy *= tile.size;
        rot += tile.turn;
      }
      let u = px / REF_W;
      let v = py / REF_H;
      let z = 0;
      let g = 1 + Math.max(0, num(d.glow)) / 30;
      let colour: readonly number[] | undefined = d.fill;
      // Depth follows the letter's smaller scale (a stretch widens it, a shrink thins it);
      // the font size only widens and heightens it.
      const ratio = m.ratio ?? 1;
      let s = Math.min(Math.abs(sx), Math.abs(sy)) / ratio;
      if (d.solid) s = 1;
      if (mode === TEXT_DRAW_MODES.glowCore) {
        // Neon and rain: the tube's light flickers; the slab stays.
        colour = d.glowTint ?? d.fill;
        g *= alpha;
      } else {
        if (mode === TEXT_DRAW_MODES.additive) {
          // A glitch's colour passes stand a hair apart in depth.
          const k = (colour ?? [1, 1, 1]).map((x) => x.toFixed(2)).join(',');
          if (!additive.has(k)) additive.set(k, additive.size + 1);
          z += 0.012 * additive.get(k)!;
        }
        if (alpha < 1) {
          // A fade: the letter sinks back into the wall as it dims.
          z -= (1 - alpha) * (depth * 1.05 + 0.04);
          s *= 0.8 + 0.2 * alpha;
          g *= alpha;
        }
      }
      const stretchX = s > 1e-4 ? sx / s : 0;
      const stretchY = s > 1e-4 ? sy / s : 0;
      // How far the slab's back corners swing behind its centre once turned (metres).
      const hx = (m.size[0] * ASPECT * H * 0.5) * Math.abs(sx);
      const hy = (m.size[1] * H * 0.5) * Math.abs(sy);
      const behind = (q: M3) => Math.abs(q[6]) * hx + Math.abs(q[7]) * hy;
      let r: [number, number, number] = [turnX, turnY, -rot];
      // A letter turning on its own comes forward just enough to keep clear of the wall.
      if (!blockM && (turnX !== 0 || turnY !== 0)) z += behind(turnMatrix(r[0], r[1], r[2]));
      // Moved in depth, a letter stays on its line of sight (no sideways slide).
      if (z !== 0) {
        const k = Math.max(0.02, (CAMERA_DISTANCE - z) / CAMERA_DISTANCE);
        u = 0.5 + (u - 0.5) * k;
        v = 0.5 + (v - 0.5) * k;
      }
      if (blockM) {
        // The whole block turns about the frame's centre.
        const wx = (u - 0.5) * ASPECT * H, wy = (0.5 - v) * H;
        const nx = blockM[0] * wx + blockM[1] * wy + blockM[2] * z;
        const ny = blockM[3] * wx + blockM[4] * wy + blockM[5] * z;
        const nz = blockM[6] * wx + blockM[7] * wy + blockM[8] * z;
        const turned = mul3(blockM, turnMatrix(r[0], r[1], r[2]));
        // Where its back would be at rest (a fade's sink is meant to go into the wall).
        if (alpha >= 1 || mode === TEXT_DRAW_MODES.glowCore) blockLift = Math.max(blockLift, behind(turned) - (blockM[6] * wx + blockM[7] * wy));
        u = 0.5 + nx / (ASPECT * H);
        v = 0.5 - ny / H;
        z = nz;
        r = turnAngles(turned);
      }
      if (s <= 1e-3) s = 0;
      const piece: Text3dPiece = {
        key: m.key, u: round4(u), v: round4(v), z: round4(z),
        r: [round4(r[0]), round4(r[1]), round4(r[2])], s: round4(s), g: round4(Math.max(0, g)),
      };
      if (Math.abs(stretchX - 1) > 1e-3) piece.sx = round4(stretchX);
      if (Math.abs(stretchY - 1) > 1e-3) piece.sy = round4(stretchY);
      if (colour && (Math.abs(colour[0] - base[0]) > 0.004 || Math.abs(colour[1] - base[1]) > 0.004 || Math.abs(colour[2] - base[2]) > 0.004)) {
        piece.c = linear(colour);
      }
      const first = sent.get(m.key);
      if (resend || first === undefined || now - first < MASK_FRESH_MS) {
        piece.mask = { w: m.w, h: m.h, b64: m.b64, size: m.size };
        if (first === undefined) sent.set(m.key, now);
      }
      pieces.push(piece);
    }
  }
  if (blockLift > 0) {
    // The turned block comes forward as one, clear of the wall, at the size it was.
    const lift = blockLift + 0.005;
    const k = (CAMERA_DISTANCE - lift) / CAMERA_DISTANCE;
    for (const p of pieces) {
      p.z = round4(p.z + lift);
      p.u = round4(0.5 + (p.u - 0.5) * k);
      p.v = round4(0.5 + (p.v - 0.5) * k);
      p.s = round4(p.s * k);
    }
  }
  return pieces;
}

// ---------------------------------------------------------------- scene

interface LayerState {
  textClipAnchor?: { key: string; at: number; show: number | null };
  sent: Map<string, number>;
  layoutKey?: string;
  letters?: TextGlyphMetric[];
  audioDrive?: number;
  audioAt?: number;
  beatPhase?: number;
  beatPulse?: number;
  beatCount?: number;
  beatAt?: number;
  readerStep?: number;
  readerStepAt?: number;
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

/** The sound drive and beat steps, as the 2D text route keeps them (nativeRendererSync.ts). */
function hear(state: LayerState, content: TextContent, graphTime: number) {
  const sound = getVisualAudioSnapshot();
  const band = content.animation?.audioSource ?? 'level';
  const raw = Math.max(0, Number(
    band === 'bass' ? sound.bass : band === 'mid' ? sound.mid : band === 'treble' ? sound.treble
      : band === 'beat' ? sound.beat : (sound.level ?? Math.max(sound.bass, sound.treble)),
  ) || 0);
  const since = Math.max(0, Math.min(0.25, graphTime - (state.audioAt ?? graphTime)));
  state.audioDrive = Math.max(raw, (state.audioDrive ?? 0) * Math.exp(-since * 7));
  state.audioAt = graphTime;
  const phase = Number(sound.beatPhase);
  const pulse = Number(sound.beat) || 0;
  const newBeat = Number.isFinite(phase) && Number(sound.bpm) > 0 ? phase < (state.beatPhase ?? phase) - 0.5 : pulse > 0.6 && (state.beatPulse ?? 0) <= 0.6;
  state.beatPhase = Number.isFinite(phase) ? phase : undefined;
  state.beatPulse = pulse;
  if (newBeat) {
    state.beatCount = (state.beatCount ?? 0) + 1;
    state.beatAt = graphTime;
    const per = Math.max(1, Math.min(8, Math.round(content.reader?.beatsPerPiece ?? 2)));
    if (state.beatCount % per === 0) { state.readerStep = (state.readerStep ?? 0) + 1; state.readerStepAt = graphTime; }
  }
}

const deg = (x: unknown, fallback: number) => (num(x, fallback) * Math.PI) / 180;

/** The 3D section's turns of the whole block, when it is on (x tips the top back). */
export function text3dBlockTurn(content: TextContent): [number, number, number] {
  let turn: [number, number, number] = [0, 0, 0];
  if (content.enable3D) turn = [-deg(content.rotateX, 0), deg(content.rotateY, 0), -deg(content.rotateZ, 0)];
  return turn;
}

/** The Forge params for a Text layer in Apparition 3D with no lyric look playing. */
export function text3dForgeParams(layer: Layer, settings: Creative3dSettings): Record<string, unknown> {
  const content = layer.textContent!;
  const clip = layer._textClip;
  const state = stateFor(layer.id);
  const now = performance.now();
  const graphTime = textClipFrameClock();
  const resend = textClipFrameOffline() || now % RESEND_EVERY_MS < RESEND_FOR_MS;
  hear(state, content, graphTime);
  const onBeat = content.reader?.enabled && content.reader.advance === 'beat' && state.beatAt !== undefined && graphTime - state.beatAt < 2.5;
  const reading = clip ? null : onBeat
    ? resolveTextReaderAt(content, REF_W, REF_H, state.readerStep ?? 0, graphTime - (state.readerStepAt ?? graphTime))
    : resolveTextReader(content, REF_W, REF_H, graphTime);
  const shown = reading ? { ...content, text: reading.text } : content;
  const fontReady = ensureFontLoaded(content.fontFamily, content.fontWeight, content.fontStyle);
  const layoutKey = [
    reading ? `reader:${reading.index}/${reading.count}:${reading.text}` : shown.text,
    shown.fontFamily, shown.fontSize, shown.fontWeight, shown.fontStyle, shown.letterSpacing, shown.lineHeight, shown.alignment,
    fontReady, fontLoadEpoch(),
  ].join('|');
  if (state.layoutKey !== layoutKey || !state.letters) {
    state.letters = layoutTextGlyphs(shown, REF_W, REF_H);
    state.layoutKey = layoutKey;
  }
  const letters = state.letters;
  const time = clip ? textClipTime(state, clip, graphTime) : reading ? reading.time : graphTime;
  const anim = shown.animation;
  // Perspective 3D: the block really turns (folded to face the camera); the letters stay whole.
  const perspective = anim?.type === 'perspective3d';
  const drawn = perspective ? { ...shown, animation: { ...anim, type: 'none' as const } } : shown;
  const draws = textFrameDraws(drawn, letters, time, REF_W, REF_H, state.audioDrive ?? 0, {
    words: clip?.words, clipDuration: clip?.duration, lineRange: clip?.lineRange,
  });
  const block = text3dBlockTurn(shown);
  if (perspective) {
    const react = clamp(num(anim.audioReact, 0), 0, 1);
    const drive = react > 0 ? clamp(num(state.audioDrive, 0), 0, 1.5) : 0;
    const intensity = clamp(num(anim.intensity, 1), 0, 1) * (1 - react + react * Math.min(1.35, drive * 1.7));
    block[1] += faceOn(time * Math.max(0.05, num(anim.speed, 1)) * 0.5 * intensity * (anim.direction === 'reverse' ? -1 : 1));
  }
  const depth = settings.depth * H;
  const pieces = text3dPieces({
    content: shown, draws, letters, time, depth, block,
    tiles: text3dTiles(shown, letters, graphTime),
    sent: state.sent, resend, now,
  });
  const color = cssLinearOrNull(shown.color) ?? [1, 1, 1];
  const outline = num(shown.strokeWidth, 0) > 0 ? cssLinearOrNull(shown.strokeColor) : null;
  const wallColor = cssLinearOrNull(shown.backgroundColor);
  const producer: Record<string, unknown> = {
    kind: 'creative',
    mode: 'pieces',
    material: settings.material,
    bevelMaterial: settings.bevelMaterial,
    sideMaterial: settings.sideMaterial,
    depth: round4(depth),
    bevel: round4(depth * settings.bevel),
    color,
    tint: true,
    ...(outline ? { bevelColor: outline } : {}),
    ...(wallColor ? { wallColor } : {}),
    glow: settings.glow,
    thickness: 1,
    // A background paints the wall behind the letters, so there is one.
    wall: wallColor ? Math.max(settings.wall, 0.05) : settings.wall,
    music: settings.music,
    pieces,
  };
  const params = creative3dScene(producer, settings) as { forge: { lights: Array<Record<string, any>> } };
  // The 3D section's light: the key comes from its angle, at its strength.
  if (shown.enable3D) {
    const key = params.forge.lights[0];
    const a = deg(shown.lightAngle, 135);
    const reach = Math.hypot(key.position[0], key.position[1] - CREATIVE3D_SURFACE.centreY);
    key.position = [round4(Math.cos(a) * reach), round4(CREATIVE3D_SURFACE.centreY + Math.sin(a) * reach), key.position[2]];
    key.target = [0, CREATIVE3D_SURFACE.centreY, 0];
    key.intensity = round4(key.intensity * clamp(num(shown.lightIntensity, 0.6), 0, 1) / 0.6);
  }
  return params;
}
