/** Ten stage arrangements of the 1907 Jamaican tunes in soundSystem.ts.
 * Clip visuals use the same row plan as the performance grid.
 */
import { voiceItem, type ClipStack, type StackItem } from './clipStack';
import { arrange, barCount, breaks, cuts, isDub, rows as ROWS, structure, type Row } from './soundSystem';
import type { MusicKey } from './studioSets';
import type { BeatClip, NotesClip, Session, TrackId } from './session';
import type { SongLook, SongSection } from './songs';
import type { StudioFinish, StudioGrade } from './studioFinish';
import type { BlendMode, Effect, EffectParams, EffectType } from '../types';

// ── Looks ───────────────────────────────────────────────────────────────

/** An effect by type, with only the settings it changes from its defaults. */
type FxDef = [EffectType, EffectParams?];

/** One layer of a look: a visual voice by name (its file without "VX-" and ".fs"). */
interface LayerDef {
  v: string;
  /** The sound it follows; the clip's own part when left out. */
  follow?: string;
  blend?: BlendMode;
  opacity?: number;
  /** Only its subject draws, over the layers under it. */
  clear?: boolean;
  params?: Record<string, number>;
  fx?: FxDef[];
  /** Its settings wander slowly on their own (backdrops mostly), so a look keeps moving. */
  drift?: number;
}

/** A composed look: layers bottom first, and effects over all of them. */
interface LookDef {
  layers: LayerDef[];
  fx?: FxDef[];
}

/**
 * What a look is for. calm: held chords (intro, break, outro). rest: the
 * break and the pads around it. groove: the verse drums. bass: the verse
 * bass. lift: the bridge's build. peak: the drop and chorus drums. drive: the
 * drop and chorus bass. hook: the lead, wherever it plays.
 */
type LookRole = 'calm' | 'rest' | 'groove' | 'bass' | 'lift' | 'peak' | 'drive' | 'hook';

/** Which look each part brings in each section; a part not listed brings none. */
const PLAN: Record<Row, Partial<Record<TrackId, LookRole>>> = {
  Intro: { chords: 'calm', texture: 'rest' },
  Verse: { beats: 'groove', bass: 'bass' },
  Bridge: { beats: 'lift', bass: 'bass', lead: 'hook', texture: 'lift' },
  Drop: { beats: 'peak', bass: 'drive', chords: 'groove' },
  Chorus: { beats: 'peak', bass: 'drive', lead: 'hook' },
  Break: { bass: 'rest', chords: 'calm', lead: 'hook', texture: 'rest' },
  'Verse 2': { beats: 'groove', bass: 'bass', lead: 'hook' },
  Outro: { chords: 'calm', bass: 'rest', texture: 'rest' },
};

/** The sound a layer follows when its look does not say. */
const TRACK_FOLLOW: Record<TrackId, string> = { beats: 'kick', bass: 'bass', lead: 'lead', chords: 'chords', texture: 'pad' };

interface DemoDef {
  cut: keyof typeof cuts;
  /** The studio palette its looks draw in. */
  palette: string;
  grade: StudioGrade;
  /** Glow, trails, grain (0-1). */
  finish: [number, number, number];
  /** Bars between visual changes (the music speeds it up and slows it down). */
  turn: 0.5 | 1 | 2 | 4;
  looks: Record<LookRole, LookDef>;
}

/** Keep the visual identities paired with the cuts, independently of set order. */
const DEMOS: DemoDef[] = [
  {
    // Liquid drum and bass after rain: ripples, glass and porcelain, arctic blue at night.
    cut: 'velvet',
    palette: 'arctic', grade: 'night', finish: [0.6, 0.35, 0.2], turn: 2,

    looks: {
      calm: { layers: [{ v: 'Silk', drift: 0.3 }, { v: 'Breath', clear: true }], fx: [['halation']] },
      rest: { layers: [{ v: 'Horizon', follow: 'pad', drift: 0.3 }, { v: 'Fireflies', clear: true }] },
      groove: { layers: [{ v: 'RippleTank' }, { v: 'GlassSpheres', follow: 'hats', clear: true }] },
      bass: { layers: [{ v: 'Caustics', opacity: 0.7, drift: 0.3 }, { v: 'LiquidLight', clear: true }] },
      lift: { layers: [{ v: 'Waterfall', follow: 'all' }], fx: [['zoomBlur', { amount: 0.25 }]] },
      peak: { layers: [{ v: 'LiquidGlass' }, { v: 'Starburst', follow: 'snare', blend: 'add', opacity: 0.5 }] },
      drive: { layers: [{ v: 'Riverlight', opacity: 0.7, drift: 0.3 }, { v: 'SoapFilm', clear: true }] },
      hook: { layers: [{ v: 'Contour', follow: 'all', opacity: 0.55, drift: 0.3 }, { v: 'Bismuth', clear: true }], fx: [['halation']] },
    },
  },
  {
    // Rolling drum and bass with chrome teeth: molten metal, tunnels and mirrors, cobalt and steel.
    cut: 'chrome',
    palette: 'cobalt-chrome', grade: 'steel', finish: [0.5, 0.2, 0.15], turn: 2,

    looks: {
      calm: { layers: [{ v: 'MoltenChrome', drift: 0.3 }], fx: [['anamorphicStreak']] },
      rest: { layers: [{ v: 'PrismBeam', opacity: 0.7, drift: 0.3 }, { v: 'Crystal', clear: true }] },
      groove: { layers: [{ v: 'OpBands' }], fx: [['mirror']] },
      bass: { layers: [{ v: 'TunnelLines', opacity: 0.6 }, { v: 'Quicksilver', clear: true }] },
      lift: { layers: [{ v: 'DrosteFrames', follow: 'all' }], fx: [['zoomBlur', { amount: 0.25 }]] },
      peak: { layers: [{ v: 'Stack' }, { v: 'OpDisc', follow: 'snare', clear: true }], fx: [['rgbShift', { rgbShiftAmount: 0.006 }]] },
      drive: { layers: [{ v: 'Ferrofluid' }], fx: [['chromaticAberration', { amount: 0.3 }]] },
      hook: { layers: [{ v: 'GlassBlocks', follow: 'all', opacity: 0.5, drift: 0.3 }, { v: 'Kaleidobloom', clear: true }] },
    },
  },
  {
    // Pocket funk on a high wire: ridgelines, slats and curves, rose gold under tungsten.
    cut: 'aurora',
    palette: 'rose-gold', grade: 'tungsten', finish: [0.55, 0.3, 0.3], turn: 2,

    looks: {
      calm: { layers: [{ v: 'Ridgelines', drift: 0.3 }], fx: [['godRays']] },
      rest: { layers: [{ v: 'Aurora', drift: 0.3 }, { v: 'Starfield', follow: 'hats', blend: 'add', opacity: 0.6 }] },
      groove: { layers: [{ v: 'Louvers' }, { v: 'PulseBars', follow: 'snare', blend: 'add', opacity: 0.55 }] },
      bass: { layers: [{ v: 'RoseCurves' }] },
      lift: { layers: [{ v: 'KineticLights', follow: 'all' }], fx: [['zoomBlur', { amount: 0.3 }]] },
      peak: { layers: [{ v: 'InfinityRoom' }, { v: 'Armillary', follow: 'snare', clear: true }], fx: [['mirror']] },
      drive: { layers: [{ v: 'Moire', opacity: 0.8 }, { v: 'BrokenMirror', clear: true }] },
      hook: { layers: [{ v: 'Loom', follow: 'all', opacity: 0.55, drift: 0.3 }, { v: 'Knotwork', clear: true }], fx: [['halation']] },
    },
  },
  {
    // Techstep: concrete, beams and scopes, black and white with one red.
    cut: 'blacksteel',
    palette: 'mono-accent', grade: 'neutral', finish: [0.35, 0.2, 0.55], turn: 2,

    looks: {
      calm: { layers: [{ v: 'HazeBeams', drift: 0.3 }, { v: 'Monolith', clear: true }] },
      rest: { layers: [{ v: 'Remnant', drift: 0.25 }] },
      groove: { layers: [{ v: 'Pillars' }, { v: 'LaserLattice', follow: 'snare', blend: 'add', opacity: 0.6 }] },
      bass: { layers: [{ v: 'SpeakerStack' }], fx: [['scanlines', { scanlinesIntensity: 0.35 }]] },
      lift: { layers: [{ v: 'TestPattern', follow: 'all' }], fx: [['zoomBlur', { amount: 0.35 }]] },
      peak: { layers: [{ v: 'Megastructure' }, { v: 'ScanHead', follow: 'snare', clear: true }], fx: [['rgbShift', { rgbShiftAmount: 0.004 }]] },
      drive: { layers: [{ v: 'Survey', drift: 0.2 }, { v: 'Oscillogram', blend: 'add', opacity: 0.8 }] },
      hook: { layers: [{ v: 'Automaton', follow: 'all', opacity: 0.6 }, { v: 'Engraving', clear: true }] },
    },
  },
  {
    // Ragga jungle: cut-up bar codes, data and sorted pixels, blood orange under sodium light.
    cut: 'magnet',
    palette: 'blood-orange', grade: 'sodium', finish: [0.5, 0.3, 0.4], turn: 2,

    looks: {
      calm: { layers: [{ v: 'Colorizer', drift: 0.3 }] },
      rest: { layers: [{ v: 'ScanField', drift: 0.3 }] },
      groove: { layers: [{ v: 'Barcode' }, { v: 'BarcodeVertical', follow: 'hats', blend: 'add', opacity: 0.5 }] },
      bass: { layers: [{ v: 'Datamosh' }, { v: 'DataStream', blend: 'add', opacity: 0.6 }] },
      lift: { layers: [{ v: 'Sorter', follow: 'all' }] },
      peak: { layers: [{ v: 'GlitchCollage' }, { v: 'WrongStride', follow: 'snare', blend: 'add', opacity: 0.6 }] },
      drive: { layers: [{ v: 'Databend' }] },
      hook: { layers: [{ v: 'Spectra', follow: 'all', opacity: 0.6 }, { v: 'DataPlot', clear: true }] },
    },
  },
  {
    // Electro funk on the night bus: holograms, LED grids and phasing scopes, in neon.
    cut: 'cobalt',
    palette: 'neon-fault', grade: 'night', finish: [0.65, 0.3, 0.25], turn: 2,

    looks: {
      calm: { layers: [{ v: 'Hologram', drift: 0.3 }] },
      rest: { layers: [{ v: 'NeonFault', opacity: 0.6, drift: 0.3 }, { v: 'EventHorizon', clear: true }] },
      groove: { layers: [{ v: 'LedGrid' }, { v: 'ScopeGrid', follow: 'snare', blend: 'add', opacity: 0.5 }] },
      bass: { layers: [{ v: 'Wobbulator' }] },
      lift: { layers: [{ v: 'VideoSynth', follow: 'all' }], fx: [['glitch', { glitchIntensity: 0.25 }]] },
      peak: { layers: [{ v: 'LedMonolith' }, { v: 'Shockwave', follow: 'snare', blend: 'add', opacity: 0.5 }], fx: [['rgbShift', { rgbShiftAmount: 0.006 }]] },
      drive: { layers: [{ v: 'Panels' }, { v: 'BeamBurn', blend: 'add', opacity: 0.6 }] },
      hook: { layers: [{ v: 'Scope', follow: 'all', opacity: 0.6, drift: 0.3 }, { v: 'DitherStorm', clear: true }] },
    },
  },
  {
    // Steppers dub at a red light: tape echo, frame-store throws and slow pressure, tungsten under sodium.
    cut: 'oxide',
    palette: 'tungsten', grade: 'sodium', finish: [0.5, 0.45, 0.4], turn: 2,

    looks: {
      calm: { layers: [{ v: 'Lightwell', drift: 0.3 }] },
      rest: { layers: [{ v: 'TapeLoop', drift: 0.3 }] },
      groove: { layers: [{ v: 'Slabs' }, { v: 'Pulsar', blend: 'add', opacity: 0.5 }] },
      bass: { layers: [{ v: 'Maelstrom', drift: 0.2 }], fx: [['twirl', { amount: 0.2 }]] },
      lift: { layers: [{ v: 'FrameStore', follow: 'all' }] },
      peak: { layers: [{ v: 'Inkwell' }, { v: 'ShardBreak', follow: 'snare', clear: true }] },
      drive: { layers: [{ v: 'PointCloud', opacity: 0.7, drift: 0.2 }, { v: 'RingedPlanet', clear: true }] },
      hook: { layers: [{ v: 'Scanner', follow: 'all', opacity: 0.55, drift: 0.3 }, { v: 'Glyphs', clear: true }] },
    },
  },
  {
    // Psychedelic dub: deep water, living forms and jewels.
    cut: 'moss',
    palette: 'deep-sea', grade: 'neutral', finish: [0.6, 0.55, 0.25], turn: 4,

    looks: {
      calm: { layers: [{ v: 'Nebula', drift: 0.3 }, { v: 'Medusa', clear: true }] },
      rest: { layers: [{ v: 'Shallows', drift: 0.3 }] },
      groove: { layers: [{ v: 'PlasmaCells', drift: 0.2 }] },
      bass: { layers: [{ v: 'Morphogen', opacity: 0.7, drift: 0.2 }, { v: 'BaitBall', clear: true }] },
      lift: { layers: [{ v: 'Hyperbolic', follow: 'all' }] },
      peak: { layers: [{ v: 'FractalCoral' }], fx: [['kaleidoscope', { kaleidoscopeSegments: 8 }]] },
      drive: { layers: [{ v: 'Swarm', drift: 0.2 }, { v: 'DoubleHelix', clear: true }] },
      hook: { layers: [{ v: 'Marbling', opacity: 0.45, drift: 0.3 }, { v: 'JuliaJewel', clear: true }] },
    },
  },
  {
    // Hard roots dub: the sound system itself, under a sodium street light.
    cut: 'current',
    palette: 'sodium-street', grade: 'sodium', finish: [0.5, 0.4, 0.45], turn: 2,

    looks: {
      calm: { layers: [{ v: 'Vinyl' }] },
      rest: { layers: [{ v: 'Smoke', drift: 0.3 }] },
      groove: { layers: [{ v: 'EchoRings' }, { v: 'SpeakerCone', clear: true }] },
      bass: { layers: [{ v: 'Undertow', drift: 0.2 }] },
      lift: { layers: [{ v: 'Spring', follow: 'all' }] },
      peak: { layers: [{ v: 'VHSTracking' }, { v: 'Cymatics', follow: 'snare', blend: 'add', opacity: 0.5 }] },
      drive: { layers: [{ v: 'Clockwork' }] },
      hook: { layers: [{ v: 'Interlace', follow: 'all', opacity: 0.5 }, { v: 'OscBank', clear: true }] },
    },
  },
  {
    // Smoky studio dub: ink, paisley and feedback, bone and ink.
    cut: 'tinroof',
    palette: 'bone-ink', grade: 'tungsten', finish: [0.45, 0.5, 0.5], turn: 4,

    looks: {
      calm: { layers: [{ v: 'InkBloom', drift: 0.3 }] },
      rest: { layers: [{ v: 'Moon' }] },
      groove: { layers: [{ v: 'LiquidSignal' }] },
      bass: { layers: [{ v: 'Caustic', drift: 0.2 }] },
      lift: { layers: [{ v: 'Paisley', follow: 'all' }] },
      peak: { layers: [{ v: 'Feedback' }, { v: 'Mandala', follow: 'snare', clear: true }] },
      drive: { layers: [{ v: 'MeltBow' }] },
      hook: { layers: [{ v: 'Plotter', follow: 'all', drift: 0.3 }, { v: 'TimeSlice', clear: true }] },
    },
  },
];

/** Every look the demo set uses, as shader file names (for checking them against the library). */
export function demoLooks(): string[] {
  return DEMOS.flatMap((d) => Object.values(d.looks).flatMap((look) => look.layers.map((l) => `VX-${l.v}.fs`)));
}

/** A small stable number from a string, for each layer's own drift. */
function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) % 2147483647;
}

function effects(id: string, defs: FxDef[] | undefined): Effect[] {
  return (defs ?? []).map(([type, params], i) => ({ id: `${id}:fx${i}`, type, enabled: true, params: { ...(params ?? {}) } }));
}

/** A clip's visuals from a look, each layer following its sound. A stack lists its top layer first. */
function stackFrom(id: string, look: LookDef, track: TrackId): ClipStack {
  const items = look.layers.map((layer, i): StackItem => {
    const item = voiceItem(`${id}:${i}`, `VX-${layer.v}.fs`, layer.follow ?? TRACK_FOLLOW[track]);
    return {
      ...item,
      voice: { ...item.voice!, ...(layer.clear ? { clear: true } : {}) },
      blend: layer.blend ?? 'normal',
      opacity: layer.opacity ?? 1,
      params: { ...(layer.params ?? {}) },
      effects: effects(`${id}:${i}`, layer.fx),
      ...(layer.drift ? { drift: { on: true, amount: layer.drift, speed: 0.25, seed: seedOf(`${id}:${i}`) } } : {}),
    };
  });
  return { items: items.reverse(), blend: 'screen', opacity: 1, effects: effects(id, look.fx) };
}

// ── Music ───────────────────────────────────────────────────────────────

export interface DemoSong {
  name: string;
  bpm: number;
  key: MusicKey;
  session: Session;
  sections: SongSection[];
  /** For the performer: what the song is and how it moves. */
  notes: string;
  /** How its visuals take turns, the palette they draw in and the finish over them. */
  look: SongLook;
}

const TRACK_LABEL: Record<TrackId, string> = { beats: 'Drums', bass: 'Bass', lead: 'Hook', chords: 'Chords', texture: 'Pad' };

/** One demo song: its rows, the order they play in, and its look. */
export function buildDemoSong(def: DemoDef, makeId: () => string): DemoSong {
  const c = cuts[def.cut];
  const dub = isDub(c);
  const session = Object.fromEntries((['beats', 'bass', 'lead', 'chords', 'texture'] as TrackId[]).map((t) => [t, ROWS.map(() => null)])) as Session;
  const rowName = (row: Row) => (dub && row === 'Drop' ? 'Dub' : row);

  ROWS.forEach((row, index) => {
    const name = rowName(row);
    const bars = barCount(row);
    const plan = PLAN[row];
    const pattern = breaks(c, row);
    if (pattern) {
      const id = makeId();
      const beat: BeatClip = { kind: 'beat', id, name: `${name} / ${TRACK_LABEL.beats}`, pattern, kit: `kit.${c.kit}` };
      if (plan.beats) beat.stack = stackFrom(id, def.looks[plan.beats], 'beats');
      session.beats[index] = beat;
    }
    const { parts, tones } = arrange(c, row);
    for (const role of ['bass', 'lead', 'chords', 'texture'] as const) {
      const notes = parts[role];
      if (!notes.length) continue;
      const id = makeId();
      const clip: NotesClip = { kind: 'notes', id, name: `${name} / ${TRACK_LABEL[role]}`, beats: bars * 4, notes, key: { ...c.key }, instrument: null, tone: tones[role] };
      const lookRole = plan[role];
      if (lookRole) clip.stack = stackFrom(id, def.looks[lookRole], role);
      session[role][index] = clip;
    }
  });

  const sections: SongSection[] = structure(c).map(row => ({ name: rowName(row), row: ROWS.indexOf(row), bars: barCount(row) }));
  const finish: StudioFinish = { glow: def.finish[0], trails: def.finish[1], grade: def.grade, grain: def.finish[2] };
  const look: SongLook = { mix: { mode: 'random', bars: def.turn, follow: true }, palette: def.palette, finish };
  return { name: c.name, bpm: c.bpm, key: { ...c.key }, session, sections, notes: `${c.cue} Adapted from Jamaican Song and Story (Walter Jekyll, 1907), no. ${c.source}.`, look };
}

/** The demo songs, in set order. */
export function buildDemoSongs(makeId: () => string): DemoSong[] {
  const order: DemoDef['cut'][] = ['magnet','moss','chrome','current','aurora','blacksteel','oxide','cobalt','velvet','tinroof'];
  return order.map(id => buildDemoSong(DEMOS.find(d=>d.cut===id)!,makeId));
}
