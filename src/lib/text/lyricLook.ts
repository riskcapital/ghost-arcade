/**
 * Lyric looks: how timed lyric words arrive, sing and leave on a Text layer.
 *
 * A look is In (reveal) · Active · Out (exit) plus smooth audio. The
 * renderer's evaluator (renderer/textLyricLook.ts) turns it into per-letter
 * motion and masks; this file holds the catalogue and the one-click looks.
 */
import type { LyricActiveKind, LyricExitKind, LyricLook, LyricRevealKind, TextContent } from '../types';
import type { Creative3dSettings } from '../forge/creative3d';

export const LYRIC_REVEALS: ReadonlyArray<{ id: LyricRevealKind; label: string }> = [
  { id: 'none', label: 'All at once' },
  { id: 'fade', label: 'Fade' },
  { id: 'slit', label: 'Slit' },
  { id: 'iris', label: 'Iris' },
  { id: 'spot', label: 'Spot' },
  { id: 'ink', label: 'Ink' },
  { id: 'sweep', label: 'Light sweep' },
  { id: 'rise', label: 'Rise' },
  { id: 'drawOn', label: 'Draw-on' },
  { id: 'decode', label: 'Decode' },
  { id: 'push', label: 'Push in' },
  { id: 'assemble', label: 'Assemble (3D particles)' },
];

export const LYRIC_ACTIVES: ReadonlyArray<{ id: LyricActiveKind; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'lift', label: 'Lift' },
  { id: 'ignite', label: 'Ignite' },
  { id: 'inkSweep', label: 'Colour sweep' },
  { id: 'weight', label: 'Weight' },
  { id: 'pop', label: 'Pop' },
];

export const LYRIC_LAYOUTS: ReadonlyArray<{ id: NonNullable<LyricLook['layout']>; label: string; hint: string }> = [
  { id: 'centre', label: 'Line', hint: 'The text where it is set: its size, alignment and position' },
  { id: 'stack', label: 'Stack', hint: 'A poster column: rows of a few words, the hero words large' },
  { id: 'one', label: 'One word', hint: 'One word at a time, as large as fits' },
  { id: 'scroll', label: 'Scroll', hint: 'The line glides into the middle; the lines before and after stay, dimmed' },
  { id: 'wrap', label: 'Wrap', hint: 'The line wraps round a column, turning away at its ends (in Apparition 3D, a real curve to map onto round things)' },
  { id: 'space', label: 'Space', hint: 'Apparition 3D: the words stand at different depths and the camera travels to each as it is sung (flat: the line as set)' },
];

export const LYRIC_EXITS: ReadonlyArray<{ id: LyricExitKind; label: string }> = [
  { id: 'none', label: 'Cut' },
  { id: 'fade', label: 'Fade' },
  { id: 'blur', label: 'Blur away' },
  { id: 'fall', label: 'Fall' },
  { id: 'burn', label: 'Burn' },
  { id: 'slitClose', label: 'Slit close' },
  { id: 'decode', label: 'Decode' },
  { id: 'dissolve', label: 'Dissolve (3D particles)' },
];

/** Glyphs a Decode reveal cycles through (varA picks the set). Kept in the atlas when Decode is on. */
export const DECODE_SETS = [
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  '#%&*+=<>/\\|?!$@~^',
  '01',
] as const;

export function decodeSet(varA: number): string {
  const i = Math.max(0, Math.min(DECODE_SETS.length - 1, Math.floor((Number(varA) || 0) * DECODE_SETS.length)));
  return DECODE_SETS[i];
}

export const DEFAULT_LYRIC_LOOK: LyricLook = {
  preset: 'classic',
  unit: 'word',
  layout: 'centre',
  reveal: 'none',
  revealLength: 0.32,
  active: 'none',
  activeAmount: 0.6,
  exit: 'none',
  exitLength: 0.36,
  accent: '#ffd23f',
  edge: '#ffd2a8',
  dim: 0.4,
  varA: 0.5,
  varB: 0.5,
  punch: 0.4,
  glow: 0.4,
  sparks: 0,
  drift: 0.15,
  seed: 1,
};

export interface LyricPreset {
  id: string;
  name: string;
  /** One line on what it does. */
  blurb: string;
  /** Names of the look's own two variation controls (none: hidden). */
  varLabels?: [string, string];
  look: Partial<LyricLook>;
  /** The type it lands best with: applied with the look. */
  style?: Partial<Pick<TextContent, 'fontFamily' | 'fontWeight' | 'color' | 'letterSpacing'>>;
  /** Draws through Apparition 3D: the text's 3D settings it lands best with. 2D looks leave this unset. */
  apparition?: Partial<Creative3dSettings>;
}

export const LYRIC_PRESETS: ReadonlyArray<LyricPreset> = [
  {
    id: 'classic', name: 'Classic', blurb: 'The whole line shows; the highlight marks the words being sung.',
    look: { reveal: 'none', active: 'none', exit: 'none' },
  },
  {
    id: 'slit-light', name: 'Slit Light', blurb: 'Each word opens from a thin hot line and closes the same way.',
    varLabels: ['Slit angle', 'Edge heat'],
    look: { unit: 'word', reveal: 'slit', revealLength: 0.34, active: 'lift', activeAmount: 0.5, exit: 'slitClose', exitLength: 0.36, edge: '#ffd2a8', accent: '#ffe7cf', varA: 0.5, varB: 0.7, punch: 0.45, glow: 0.45, sparks: 0, drift: 0.1 },
    style: { fontFamily: 'General Sans', fontWeight: 600, color: '#f4f1ea' },
  },
  {
    id: 'ink-well', name: 'Ink Well', blurb: 'Ink fills each word from the baseline, wobbling as it settles.',
    varLabels: ['Viscosity', 'Wet edge'],
    look: { unit: 'word', layout: 'stack', reveal: 'ink', revealLength: 0.42, active: 'inkSweep', activeAmount: 0.5, exit: 'blur', exitLength: 0.4, accent: '#9a8cff', edge: '#3b2fd6', varA: 0.55, varB: 0.6, punch: 0.2, glow: 0, sparks: 0, drift: 0.08 },
    style: { fontFamily: 'Cabinet Grotesk', fontWeight: 800, color: '#f1ede4' },
  },
  {
    id: 'cipher', name: 'Cipher', blurb: 'Letters cycle through symbols and lock in one by one.',
    varLabels: ['Glyph set', 'Lock speed'],
    look: { unit: 'letter', reveal: 'decode', revealLength: 0.3, active: 'ignite', activeAmount: 0.6, exit: 'decode', exitLength: 0.34, accent: '#7fd6ff', edge: '#7fd6ff', varA: 0.5, varB: 0.5, punch: 0.25, glow: 0.6, sparks: 0, drift: 0 },
    style: { fontFamily: 'Geist Mono', fontWeight: 500, color: '#e9ecf2' },
  },
  {
    id: 'ember-script', name: 'Ember Script', blurb: 'A glowing pen draws each word; the line burns away at the end.',
    varLabels: ['Ember width', 'Pen glow'],
    look: { unit: 'word', reveal: 'drawOn', revealLength: 0.4, active: 'ignite', activeAmount: 0.7, exit: 'burn', exitLength: 0.5, accent: '#ff7a2e', edge: '#ff9a3c', varA: 0.5, varB: 0.6, punch: 0.3, glow: 0.7, sparks: 0.5, drift: 0.1 },
    style: { fontFamily: 'Genos', fontWeight: 600, color: '#fff1df' },
  },
  {
    id: 'follow-spot', name: 'Follow Spot', blurb: 'Only the word being sung is lit; a pool of light follows the voice.',
    varLabels: ['Spot size', 'Pool light'],
    look: { unit: 'word', layout: 'scroll', reveal: 'spot', revealLength: 0.28, active: 'lift', activeAmount: 0.45, exit: 'blur', exitLength: 0.4, accent: '#fff4dc', edge: '#ffecc8', dim: 0.32, varA: 0.5, varB: 0.6, punch: 0.35, glow: 0.3, sparks: 0, drift: 0.12 },
    style: { fontFamily: 'Satoshi', fontWeight: 700, color: '#f6f3ee' },
  },
  {
    id: 'chrome-monolith', name: 'Chrome Monolith', blurb: 'Bevelled chrome letters fly in from behind the camera, catch the light as they are sung, then shatter.',
    varLabels: ['Spin in', 'Hero size'],
    look: { unit: 'word', layout: 'centre', reveal: 'push', revealLength: 0.5, active: 'lift', activeAmount: 0.12, exit: 'fall', exitLength: 0.7, accent: '#ffffff', edge: '#cfe6ff', varA: 0.5, varB: 0.5, punch: 0.4, glow: 0, sparks: 0, drift: 0.1 },
    style: { fontFamily: 'Sora', fontWeight: 800, color: '#e8eef6' },
    apparition: { render: 'apparition3d', material: 'chrome', bevelMaterial: 'chrome', sideMaterial: 'brass', depth: 0.06, bevel: 0.38, glow: 0.6, haze: 0.3, focus: 0.45, wall: 0.04, backlight: false, music: 0.5 },
  },
  {
    id: 'neon-fog', name: 'Neon Fog', blurb: 'Neon tubes stutter alight word by word and throw their colour into the haze; they power down at the end.',
    varLabels: ['Flicker', 'Haze'],
    look: { unit: 'word', layout: 'centre', reveal: 'drawOn', revealLength: 0.45, active: 'ignite', activeAmount: 0.7, exit: 'fade', exitLength: 0.6, accent: '#5a8cff', edge: '#ff7a3c', varA: 0.5, varB: 0.6, punch: 0.3, glow: 0.8, sparks: 0, drift: 0.12 },
    style: { fontFamily: 'Genos', fontWeight: 500, color: '#ff4f9a' },
    apparition: { render: 'apparition3d', material: 'neon', bevelMaterial: 'neon', sideMaterial: 'chrome', depth: 0.03, bevel: 0.4, glow: 2.6, haze: 0.85, focus: 0.3, wall: 0.03, backlight: false, music: 0.6 },
  },
  {
    id: 'drift-atlas', name: 'Drift Atlas', blurb: 'Each word stands at its own depth in the dark; the camera glides to it as it is sung and flies through at the end.',
    varLabels: ['Scatter', 'Depth of field'],
    look: { unit: 'word', layout: 'space', reveal: 'iris', revealLength: 0.55, active: 'lift', activeAmount: 0.4, exit: 'none', exitLength: 0.7, accent: '#ffffff', edge: '#a9c4ff', varA: 0.5, varB: 0.7, punch: 0.25, glow: 0, sparks: 0, drift: 0.2 },
    style: { fontFamily: 'Outfit', fontWeight: 600, color: '#f3f6ff' },
    apparition: { render: 'apparition3d', material: 'frosted-glass', bevelMaterial: 'chrome', sideMaterial: 'chrome', depth: 0.08, bevel: 0.4, glow: 0.8, haze: 0.35, focus: 0.85, wall: 0, backlight: false, music: 0.4 },
  },
  {
    id: 'swarm', name: 'Swarm', blurb: 'Each word gathers out of a cloud of glowing grains as it is sung; the line lets go and drifts away at the end. Hits throw sparks.',
    varLabels: ['Grains', 'Glow'],
    look: { unit: 'word', layout: 'centre', reveal: 'assemble', revealLength: 0.7, active: 'ignite', activeAmount: 0.6, exit: 'dissolve', exitLength: 0.9, accent: '#9ff3ff', edge: '#58e0ff', varA: 0.5, varB: 0.6, punch: 0.6, glow: 0.6, sparks: 0.5, drift: 0.1 },
    style: { fontFamily: 'Space Grotesk', fontWeight: 700, color: '#e8fbff' },
    apparition: { render: 'apparition3d', material: 'chrome', bevelMaterial: 'chrome', sideMaterial: 'chrome', depth: 0.05, bevel: 0.3, glow: 1.4, haze: 0.35, focus: 0.3, wall: 0.02, backlight: false, music: 0.7 },
  },
  {
    id: 'long-lens', name: 'Long Lens', blurb: 'The phrase stands on a diagonal into the dark; the camera drifts past and the focus pulls to each word as it is sung.',
    varLabels: ['Haze', 'Depth of field'],
    look: { unit: 'line', layout: 'centre', reveal: 'fade', revealLength: 0.6, active: 'lift', activeAmount: 0.15, exit: 'fade', exitLength: 0.6, accent: '#ffffff', edge: '#ffd9a8', varA: 0.5, varB: 0.75, punch: 0.2, glow: 0, sparks: 0, drift: 0 },
    style: { fontFamily: 'Satoshi', fontWeight: 700, color: '#f2ede4' },
    apparition: { render: 'apparition3d', material: 'brass', bevelMaterial: 'chrome', sideMaterial: 'brass', depth: 0.08, bevel: 0.35, glow: 0.6, haze: 0.5, focus: 0.75, wall: 0, backlight: false, music: 0.3 },
  },
  {
    id: 'backlit', name: 'Backlit', blurb: 'A hard light behind the phrase streams through the haze at you; each word lights from within as it is sung.',
    varLabels: ['Haze', 'Backlight'],
    look: { unit: 'line', layout: 'centre', reveal: 'fade', revealLength: 0.5, active: 'none', activeAmount: 0.3, exit: 'fade', exitLength: 0.7, accent: '#ffe2b8', edge: '#ffc888', varA: 0.6, varB: 0.6, punch: 0.15, glow: 0, sparks: 0, drift: 0 },
    style: { fontFamily: 'Cabinet Grotesk', fontWeight: 800, color: '#ffd9a8' },
    apparition: { render: 'apparition3d', material: 'chrome', bevelMaterial: 'chrome', sideMaterial: 'chrome', depth: 0.06, bevel: 0.3, glow: 1.6, haze: 0.9, focus: 0.3, wall: 0, backlight: false, music: 0.3 },
  },
  {
    id: 'monument', name: 'Monument', blurb: 'One word, huge and gilded, on the left third; the rest a quiet caption. A raking light crosses it as the line is sung.',
    varLabels: ['Light speed', 'Hero size'],
    look: { unit: 'line', layout: 'centre', reveal: 'fade', revealLength: 0.6, active: 'none', activeAmount: 0.2, exit: 'fade', exitLength: 0.6, accent: '#ffffff', edge: '#ffe0b0', varA: 0.5, varB: 0.5, punch: 0.1, glow: 0, sparks: 0, drift: 0 },
    style: { fontFamily: 'Cabinet Grotesk', fontWeight: 800, color: '#f0e2c4' },
    apparition: { render: 'apparition3d', material: 'brass', bevelMaterial: 'brass', sideMaterial: 'brass', depth: 0.16, bevel: 0.3, glow: 0.4, haze: 0.4, focus: 0.3, wall: 0.04, backlight: false, music: 0.2 },
  },
  {
    id: 'poster-punch', name: 'Poster Punch', blurb: 'Words rise up from a hard baseline, punch on the beat and fall away.',
    varLabels: ['Tilt', 'Hero size'],
    look: { unit: 'word', layout: 'stack', reveal: 'rise', revealLength: 0.26, active: 'weight', activeAmount: 0.7, exit: 'fall', exitLength: 0.5, accent: '#ff5a3c', edge: '#ff5a3c', varA: 0.4, varB: 0.6, punch: 0.6, glow: 0, sparks: 0, drift: 0 },
    style: { fontFamily: 'Cabinet Grotesk', fontWeight: 800, color: '#f4efe6' },
  },
];

export function lyricPreset(id: string | undefined): LyricPreset | undefined {
  return LYRIC_PRESETS.find((p) => p.id === id);
}

/** The look a text uses, every field filled; null when it draws as before (classic). */
export function activeLyricLook(content: Pick<TextContent, 'lyricLook'>): LyricLook | null {
  const look = content.lyricLook;
  if (!look || look.preset === 'classic') return null;
  return { ...DEFAULT_LYRIC_LOOK, ...look };
}

/**
 * What picking a look writes onto the text: the look itself, the type it
 * lands best with and, for an Apparition 3D look, its 3D settings. A flat
 * look puts a text that was in 3D back to 2D (its 3D settings kept).
 */
export function applyLyricPreset(id: string, current?: LyricLook, current3d?: Partial<Creative3dSettings>): Partial<TextContent> {
  const preset = lyricPreset(id) ?? LYRIC_PRESETS[0];
  const look: LyricLook = { ...DEFAULT_LYRIC_LOOK, ...preset.look, preset: preset.id, seed: current?.seed ?? 1 };
  const out: Partial<TextContent> = { lyricLook: look, ...(preset.style ?? {}) };
  if (preset.apparition) out.apparition3d = { ...(current3d ?? {}), ...preset.apparition };
  else if (current3d?.render === 'apparition3d') out.apparition3d = { ...current3d, render: '2d' };
  return out;
}

/** True when the look needs extra glyphs in the atlas (Decode). */
export function lyricLookAtlasChars(content: Pick<TextContent, 'lyricLook'>): string {
  const look = activeLyricLook(content);
  if (!look || (look.reveal !== 'decode' && look.exit !== 'decode')) return '';
  return decodeSet(look.varA);
}

/** The next stress a click gives a word: none → hero → soft → none. */
export function nextStress(stress: 'hero' | 'soft' | undefined): 'hero' | 'soft' | undefined {
  return stress === undefined ? 'hero' : stress === 'hero' ? 'soft' : undefined;
}

/** A block's words with word `index`'s stress moved on one step (the other words untouched). */
export function cycleWordStress<W extends { stress?: 'hero' | 'soft' }>(words: readonly W[], index: number): W[] {
  return words.map((w, i) => {
    if (i !== index) return w;
    const stress = nextStress(w.stress);
    const { stress: _old, ...rest } = w;
    return (stress ? { ...rest, stress } : rest) as W;
  });
}

/** What a block's look picker offers: the layer's own look, then each preset. */
export const BLOCK_LOOK_LAYER = 'layer';

/** A block's look from the picker's choice (undefined: the layer's). */
export function blockLookFor(choice: string): LyricLook | undefined {
  if (choice === BLOCK_LOOK_LAYER) return undefined;
  return applyLyricPreset(choice).lyricLook;
}
