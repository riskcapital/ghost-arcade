/** Ten stage arrangements of the 1907 Jamaican tunes in soundSystem.ts.
 * Clip visuals use the same row plan as the performance grid.
 */
import { getShaderDef } from '../renderer/gpuShaderCatalog';
import { specterVoiceFile } from './specterVoices';
import type { VoiceSourceId } from './visualVoices';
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
  follow?: VoiceSourceId;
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

// Each row has a distinct visual phrase.
type LookRole = 'calm' | 'rest' | 'groove' | 'bass' | 'lift' | 'peak' | 'drive' | 'hook';

// Keep the stage on the rhythm track, or on the pad during the breakdown.
// The bass brings the sculpture. The keys carry an independent live overlay.
// These three faders can be ridden or muted individually in Visuals.
const PLAN: Record<Row, [LookRole, 'beats' | 'texture', VoiceSourceId]> = {
  Intro: ['calm', 'texture', 'pad'],
  Verse: ['groove', 'beats', 'kick'],
  Bridge: ['lift', 'beats', 'all'],
  Drop: ['drive', 'beats', 'bass'],
  Chorus: ['peak', 'beats', 'kick'],
  Break: ['hook', 'texture', 'lead'],
  'Verse 2': ['bass', 'beats', 'bass'],
  Outro: ['rest', 'texture', 'pad'],
};

interface Sculpture {
  id: string;
  scenes: Partial<Record<Row, {
    look?: string;
    follow: VoiceSourceId;
    swell: VoiceSourceId;
    hits: VoiceSourceId;
    params: Record<string, number>;
  }>>;
}

interface Show {
  keys: string;
  cue: string;
  sculpture?: Sculpture;
}

// Look names survive reordering in the Forge catalog. Only the saved clip
// stores the numeric choice used by the ordinary voice editor.
const SHOWS: Record<keyof typeof cuts, Show> = {
  magnet: {
    keys: 'WireCorrupt',
    cue: 'Ride the bass visual to peel the steel away. Play keys to scramble the wire cage.',
    sculpture: { id: 'forge-mill', scenes: {
      Chorus: { look: 'mercury', follow: 'lead', swell: 'bass', hits: 'snare', params: { memory: 0.74, pressure: 0.32 } },
      Drop: { look: 'razor', follow: 'bass', swell: 'bass', hits: 'kick', params: { sweep: 1.58, fracture: 0.82 } },
      'Verse 2': { look: 'ecdysis', follow: 'lead', swell: 'chords', hits: 'snare', params: { regrowth: 0.38, cohesion: 0.62 } },
    } },
  },
  moss: {
    keys: 'SpiralGalaxy',
    cue: 'The low end opens the flower. Let the rim light the petals and play keys for a spiral of stars.',
    sculpture: { id: 'forge-bloom', scenes: {
      Verse: { look: 'bud', follow: 'chords', swell: 'bass', hits: 'snare', params: { petals: 19, breath: 0.33 } },
      Chorus: { look: 'abyss', follow: 'lead', swell: 'bass', hits: 'snare', params: { petals: 34, curl: 0.64, cilia: 1.45 } },
      Drop: { look: 'spore', follow: 'bass', swell: 'bass', hits: 'snare', params: { breath: 0.71, open: 0.2 } },
    } },
  },
  aurora: {
    keys: 'LightLines',
    cue: 'Watch the clav pluck the strings, then the flute take over. Play keys to send light down the corridor.',
    sculpture: { id: 'forge-loom', scenes: {
      Verse: { look: 'wire', follow: 'chords', swell: 'bass', hits: 'snare', params: { mode: 3, amplitude: 1.23 } },
      Chorus: { look: 'hammer', follow: 'lead', swell: 'bass', hits: 'kick', params: { mode: 5, gauge: 1.8, audio: 2.4 } },
      'Verse 2': { look: 'vespers', follow: 'chords', swell: 'lead', hits: 'snare', params: { memory: 0.76, mode: 2 } },
    } },
  },
  velvet: {
    keys: 'MeteorShower',
    cue: 'Play keys for falling sparks over the jets. The snare turns the current in the chorus.',
    sculpture: { id: 'fluid-riders', scenes: {
      Verse: { follow: 'chords', swell: 'bass', hits: 'kick', params: { flowSpeed: 0.32, vorticity: 2.6, exposure: 1.04 } },
      Chorus: { follow: 'lead', swell: 'bass', hits: 'snare', params: { circulation: -1.28, vorticity: 5.3, flowSpeed: 0.63 } },
      Drop: { follow: 'bass', swell: 'bass', hits: 'kick', params: { circulation: 1.66, flowSpeed: 0.76, intensity: 1.28 } },
    } },
  },
  chrome: {
    keys: 'Circuit',
    cue: 'Pull down the drums visual to isolate the liquid glass. Keys trace a circuit over the surface.',
    sculpture: { id: 'forge-matter', scenes: {
      Verse: { follow: 'bass', swell: 'bass', hits: 'snare', params: { deform: 0.33, twist: -0.8, drift: 0.69 } },
      Drop: { follow: 'bass', swell: 'bass', hits: 'kick', params: { size: 1.19, detail: 3.1, deform: 0.69, twist: 2.3 } },
      Chorus: { follow: 'lead', swell: 'bass', hits: 'snare', params: { size: 0.94, detail: 2.8, drift: 1.32, goo: 1.7 } },
    } },
  },
  current: {
    keys: 'Stairs',
    cue: 'Cross-stick steps the clock in the chorus. The kick takes over in Dub. Keys add concentric steps.',
    sculpture: { id: 'forge-orrery', scenes: {
      Chorus: { look: 'hour', follow: 'lead', swell: 'bass', hits: 'snare', params: { rings: 9, metal: 0.88 } },
      Drop: { look: 'kiln', follow: 'bass', swell: 'bass', hits: 'kick', params: { rings: 5, glaze: 0.77 } },
      'Verse 2': { look: 'tide', follow: 'chords', swell: 'bass', hits: 'snare', params: { rings: 7, rough: 0.19 } },
    } },
  },
  blacksteel: {
    keys: 'TileFlip',
    cue: 'Let the half-time snare open the vault. Play keys across the tiled wall as the bass returns.',
    sculpture: { id: 'forge-tectonic', scenes: {
      Bridge: { look: 'masonry', follow: 'chords', swell: 'bass', hits: 'kick', params: { columns: 7, rows: 3 } },
      Drop: { look: 'vault', follow: 'bass', swell: 'bass', hits: 'snare', params: { tiles: 5, width: 1.18 } },
      Chorus: { look: 'aftershock', follow: 'lead', swell: 'bass', hits: 'kick', params: { columns: 6, rows: 9 } },
    } },
  },
  cobalt: {
    keys: 'LedWall',
    cue: 'Play keys to light the LED wall. Switch between the chorus tower and the split panels in Drop.',
  },
  oxide: {
    keys: 'SignalTear',
    cue: 'Ride the smoke against the bass. Play keys for horizontal tears while the rim echoes.',
    sculpture: { id: 'smoke-riders', scenes: {
      Verse: { follow: 'chords', swell: 'bass', hits: 'kick', params: { smokeDensity: 4.2, flowSpeed: 0.29 } },
      Drop: { follow: 'bass', swell: 'bass', hits: 'snare', params: { smokeDensity: 6.1, vorticity: 5.7, circulation: -1.26 } },
      Chorus: { follow: 'lead', swell: 'bass', hits: 'kick', params: { smokeGlow: 1.18, circulation: 1.5, flowSpeed: 0.58 } },
    } },
  },
  tinroof: {
    keys: 'SyncRoll',
    cue: 'Let the picture feed back into itself in the chorus. Hold a key to roll the frame through the tape return.',
  },
};

interface DemoDef {
  cut: keyof typeof cuts;
  /** The studio palette its looks draw in. */
  palette: string;
  grade: StudioGrade;
  /** Glow, trails, grain (0-1). */
  finish: [number, number, number];
  /** Change interval if the performer switches to auto-mix. */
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
      groove: { layers: [{ v: 'RippleTank' }] },
      bass: { layers: [{ v: 'Caustics', opacity: 0.7, drift: 0.3 }, { v: 'LiquidLight', clear: true }] },
      lift: { layers: [{ v: 'Waterfall', follow: 'all' }], fx: [['zoomBlur', { amount: 0.25 }]] },
      peak: { layers: [{ v: 'LiquidGlass' }] },
      drive: { layers: [{ v: 'Riverlight', opacity: 0.7, drift: 0.3 }] },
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
      groove: { layers: [{ v: 'OpBands' }] },
      bass: { layers: [{ v: 'TunnelLines', opacity: 0.6 }, { v: 'Quicksilver', clear: true }] },
      lift: { layers: [{ v: 'DrosteFrames', follow: 'all' }], fx: [['zoomBlur', { amount: 0.25 }]] },
      peak: { layers: [{ v: 'Stack' }] },
      drive: { layers: [{ v: 'Ferrofluid' }] },
      hook: { layers: [{ v: 'GlassBlocks', follow: 'all', opacity: 0.5, drift: 0.3 }, { v: 'Kaleidobloom', clear: true }] },
    },
  },
  {
    // Pocket funk on a high wire: ridgelines, slats and curves, rose gold under tungsten.
    cut: 'aurora',
    palette: 'rose-gold', grade: 'tungsten', finish: [0.55, 0.3, 0.3], turn: 2,

    looks: {
      calm: { layers: [{ v: 'Ridgelines', drift: 0.3 }], fx: [['godRays']] },
      rest: { layers: [{ v: 'SoapFilm', drift: 0.3 }, { v: 'Starfield', follow: 'hats', blend: 'add', opacity: 0.6 }] },
      groove: { layers: [{ v: 'Louvers' }] },
      bass: { layers: [{ v: 'RoseCurves' }] },
      lift: { layers: [{ v: 'KineticLights', follow: 'all' }], fx: [['zoomBlur', { amount: 0.3 }]] },
      peak: { layers: [{ v: 'InfinityRoom' }] },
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
      lift: { layers: [{ v: 'TestPattern', follow: 'all' }] },
      peak: { layers: [{ v: 'Megastructure' }] },
      drive: { layers: [{ v: 'Survey', drift: 0.2 }] },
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
      bass: { layers: [{ v: 'Datamosh' }] },
      lift: { layers: [{ v: 'Sorter', follow: 'all' }] },
      peak: { layers: [{ v: 'GlitchCollage' }] },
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
      peak: { layers: [{ v: 'LedMonolith', params: { diodes: 0.46, turn: 0.26, gloss: 0.85 } }, { v: 'Shockwave', follow: 'snare', blend: 'add', opacity: 0.5 }], fx: [['rgbShift', { rgbShiftAmount: 0.006 }]] },
      drive: { layers: [{ v: 'Panels', params: { splits: 4, panels: 3, gap: 0.16, decay: 0.72 } }, { v: 'BeamBurn', blend: 'add', opacity: 0.6 }] },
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
      groove: { layers: [{ v: 'Slabs' }] },
      bass: { layers: [{ v: 'Maelstrom', drift: 0.2 }], fx: [['twirl', { amount: 0.2 }]] },
      lift: { layers: [{ v: 'FrameStore', follow: 'all' }] },
      peak: { layers: [{ v: 'Inkwell' }] },
      drive: { layers: [{ v: 'PointCloud', opacity: 0.7, drift: 0.2 }] },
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
      peak: { layers: [{ v: 'FractalCoral' }] },
      drive: { layers: [{ v: 'Swarm', drift: 0.2 }] },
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
      peak: { layers: [{ v: 'VHSTracking' }] },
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
      peak: { layers: [{ v: 'Feedback', follow: 'chords', params: { zoom: -0.21, rotate: 0.14, gain: 0.71, shift: 0.23 } }, { v: 'Mandala', follow: 'snare', clear: true }] },
      drive: { layers: [{ v: 'MeltBow' }] },
      hook: { layers: [{ v: 'Plotter', follow: 'all', drift: 0.3 }, { v: 'TimeSlice', follow: 'chords', clear: true, params: { twist: 0.32, cuts: 0.64, glow: 0.39 } }] },
    },
  },
];

/** Every look the demo set uses, as shader file names (for checking them against the library). */
export function demoLooks(): string[] {
  return DEMOS.flatMap((d) => {
    const show = SHOWS[d.cut];
    return [
      ...Object.values(d.looks).flatMap((look) => look.layers.map((l) => `VX-${l.v}.fs`)),
      `VX-${show.keys}.fs`,
      ...(show.sculpture ? [specterVoiceFile(show.sculpture.id)] : []),
    ];
  });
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
function stackFrom(id: string, look: LookDef, follow: VoiceSourceId): ClipStack {
  const items = look.layers.map((layer, i): StackItem => {
    const item = voiceItem(`${id}:${i}`, `VX-${layer.v}.fs`, layer.follow ?? follow);
    return {
      ...item,
      voice: { ...item.voice!, ...(layer.clear ? { clear: true } : {}) },
      blend: layer.blend ?? 'normal',
      opacity: layer.opacity ?? 1,
      params: { ...(layer.params ?? {}) },
      effects: effects(`${id}:${i}`, layer.fx),
      ...(layer.drift ? { drift: { on: true, amount: layer.drift, speed: 0.25, seed: seedOf(layer.v) } } : {}),
    };
  });
  return { items: items.reverse(), blend: 'screen', opacity: 1, effects: effects(id, look.fx) };
}

function stageRow(def: DemoDef, session: Session, row: Row, index: number) {
  const show = SHOWS[def.cut];
  const [look, track, follow] = PLAN[row];
  const backdrop = session[track][index]!;
  const stack = stackFrom(backdrop.id, def.looks[look], follow);
  backdrop.stack = stack;
  const sculpture = show.sculpture;
  const scene = sculpture?.scenes[row];
  if (sculpture && scene) {
    const bass = session.bass[index]!;
    const file = specterVoiceFile(sculpture.id);
    const item = voiceItem(bass.id + ':form', file, scene.follow);
    const looks = getShaderDef(sculpture.id)?.looks;
    const selection = scene.look ? (looks?.findIndex((l) => l.id === scene.look) ?? -1) + 1 : 0;
    item.params = { ...scene.params, ...(selection ? { look: selection } : {}) };
    item.voice!.bind = { swell: scene.swell, hits: scene.hits };
    bass.stack = { items: [item], opacity: 1, blend: 'screen', effects: [] };
    // One quiet moving plate behind the native sculpture. Keep it visible
    // even on a machine where the 3D renderer is unavailable.
    stack.opacity = 0.42;
  }
  const keys = session.chords[index]!;
  const live = voiceItem(keys.id + ':live', `VX-${show.keys}.fs`, 'played');
  live.voice!.auto = true;
  keys.stack = { items: [live], blend: 'screen', opacity: 0.64, effects: [] };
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
  /** The mix, palette and finish of the stage. */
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
    const pattern = breaks(c, row);
    if (pattern) {
      const id = makeId();
      const beat: BeatClip = { kind: 'beat', id, name: `${name} / ${TRACK_LABEL.beats}`, pattern, kit: `kit.${c.kit}` };
      session.beats[index] = beat;
    }
    const { parts, tones } = arrange(c, row);
    for (const role of ['bass', 'lead', 'chords', 'texture'] as const) {
      const notes = parts[role];
      if (!notes.length) continue;
      const id = makeId();
      const clip: NotesClip = { kind: 'notes', id, name: `${name} / ${TRACK_LABEL[role]}`, beats: bars * 4, notes, key: { ...c.key }, instrument: null, tone: tones[role] };
      session[role][index] = clip;
    }
    stageRow(def, session, row, index);
  });

  const sections: SongSection[] = structure(c).map(row => ({ name: rowName(row), row: ROWS.indexOf(row), bars: barCount(row) }));
  const finish: StudioFinish = { glow: def.finish[0], trails: def.finish[1], grade: def.grade, grain: def.finish[2] };
  const look: SongLook = { mix: { mode: 'all', bars: def.turn, follow: false }, palette: def.palette, finish };
  return { name: c.name, bpm: c.bpm, key: { ...c.key }, session, sections, notes: `${c.cue} ${SHOWS[def.cut].cue} Adapted from Jamaican Song and Story (Walter Jekyll, 1907), no. ${c.source}.`, look };
}

/** The demo songs, in set order. */
export function buildDemoSongs(makeId: () => string): DemoSong[] {
  const order: DemoDef['cut'][] = ['magnet', 'moss', 'aurora', 'velvet', 'chrome', 'current', 'blacksteel', 'cobalt', 'oxide', 'tinroof'];
  return order.map(id => buildDemoSong(DEMOS.find(d=>d.cut===id)!,makeId));
}
