/**
 * Modal arrangements of the 1907 tunes in Walter Jekyll, Jamaican Song and Story.
 * Historical melody only, no recordings. Numbers refer to Jekyll's printed entries.
 * https://www.gutenberg.org/files/35410/35410-h/35410-h.htm
 *
 * C..B stand for scale degrees, lower case above the staff, ! below, - rest.
 * Durations in source sixteenths (default one, t = triplet eighth). Rebarred in
 * four, pickups folded into turnarounds. 166 and 172 pair two measures per bar.
 */
import { createPattern } from './drumPattern';
import { swingBeat } from './grid';
import type { RecordedNote } from './loopRecorder';
import type { LoopRole } from './loops';
import type { DrumVoice } from './noteEvents';
import { SCALES, type MusicKey } from './studioSets';

const melodies = {
  156: 'C2E2D2D2 F2A2G2G2 c2BAG2E2 D2E2C2C2 G2ABc2G2 G2ABc2G2 G2ABc2E2 D2D2C2C2',
  163: 'G4F2G2 E4-2GG FFE2F2D2 C2C2-4 G4F2G2 E4-2GG FFF2D2B!2 C2C2-2EE E2E2A2G2 FF-2-2FF F2F2B2A2 G4-2EE E2E2A2G2 F4-2AA GGF2D2B!2 C2C2-4',
  165: 'E4E2E2 E4E2E2 F2E2D2E2 C4-4 G4G2G2 G4G2G2 A2G2F2G2 E4-4 E4E2E2 E4E2E2 F2E2D2E2 C2-2C2D2 E4D2C2 E4D4 C2C2E2D2 C4-4',
  166: 'GG-2AA-2GG-2-2E2 G2F2D2B!2CC-2-2E2 GGG2E2GGAAAAE2G2 EG2FD2B!2CC-2-4 cc-2-4AAF6 DDD2G2G2EE-2-4 cc-2-4AAF6 DDD2G2G2CC-2-2E2 GGG2GGG2AAAAGGGG EGF2D2B!2CC-2-2G2 c2c2c2ccAADFA2A2 EG2FD2B!2CC-2-4 G2GGGGG2A2AAGGGG EG2FD2B!2CC-2-4 G2GGGGG2A2AAGGGG EG2FD2B!2CC-2-4',
  169: 'G2E2C2C2 D4F4 G2E2F2D2 E2E2-2E2 G2E2C2C2 D2E2F2EF G2ECD2B!2 C2C2-4 C2D2F4 E2G2c2Bc d2dcB2A2 GGG2-4 C2D2F3F E2G2c2GG B2BAG2B!2 CCC2-4',
  170: 'C2E2C2E2 C2E2C2-2 G!tCtEtG2E2 F2E2D4 D2F2D2-2 D2F2D2-2 G!tB!tDtE2D2 C2E2C2-2',
  172: 'C2C2C2C2C2C2-4 E2E2G2GEF2F2-2F2 F2F2F2F2F2A2-2FF G2G2F2DB!C2C2-4 C2-2A!2F!2G!2C2-4 D2D2B!2B!2C4-4 C2CCA!A!A!A!G!2C2-2C2 D2D2B!2B!2C4-2C2 C2C2C2C2C2C2-2C2 E2E2G2E2F4-2F2 F2F2F2F2F2A2-4 G2G2F2D2C4-4 C2-2A!2F!2G!2C2-4 D2D2B!2B!2C4-4 C2CCA!A!A!A!G!2C2-2C2 D2D2B!2B!2C4-4',
  189: 'C2CEG2G2 A2AAG2G2 F2FFE2EE D2A!B!C2C2 CEECA!2F2 D2B!B!C2C2 CEECA!2F2 D2B!B!C2C2 C2CEG2G2 A2FFG2G2 C2CEG2EC D2B!B!C2C2 CEECA!2F2 D2B!B!C2C2 CEECA!2F2 D2B!B!C2C2',
  192: 'G!2C2B!2D2 C4-2G!2 G!2C2G!2C2 B!4-2B!2 D2DCB!2CC D2DCB!2B!C D2E2D2B!2 C4-4 G!2G!2G!2CD E2C2C2B!2 A!2A!2A!2G!2 A!4-2B!C D2DCB!2C2 D2DCB!2C2 D2E2D2B!2 C4-4',
  195: 'GccBc4 GccBc4 EAG2F2DD G2G2E4 C4E2E2 D4F2AA G2E2F2G2 E4C2C2',
};

export const rows = ['Intro', 'Verse', 'Bridge', 'Drop', 'Chorus', 'Break', 'Verse 2', 'Outro'] as const;
export type Row = (typeof rows)[number];
type Feel = 'liquid' | 'roller' | 'jungle' | 'tech' | 'pocket' | 'boogie' | 'one drop' | 'rockers' | 'steppers' | 'dub';
interface Cut {
  source: keyof typeof melodies;
  name: string;
  feel: Feel;
  bpm: number;
  swing: number;
  key: MusicKey;
  kit: string;
  bass: string;
  chords: string;
  lead: string;
  texture: string;
  // One diatonic root per bar of the printed theme, plus a second pass.
  harmony: string;
  // Four bass articulations. Positions are sixteenths, digits are chord degrees.
  line: string[];
  kicks: number[][];
  cue: string;
}

export const cuts = {
  velvet: {
    source: 156,
    name: 'Birdyzeena / After Rain',
    feel: 'liquid',
    bpm: 172,
    swing: 0.055,
    key: { root: 2, scale: 'dorian' },
    kit: 'splice',
    bass: 'sound-system',
    chords: 'prism-tine',
    lead: 'keys.prism-bowl',
    texture: 'prism-vellum',
    harmony: '64116451',
    line: ['1-----..5.8---..', '1---..3.5----.3.', '1------...8-.5-.', '1--.5-..3---..5.'],
    kicks: [
      [0, 10],
      [0, 7, 10],
      [0, 10, 15],
      [0, 6, 10],
    ],
    cue: 'Liquid D&B. Let the porcelain notes ring into the string break.',
  },
  chrome: {
    source: 195,
    name: 'Quatty / Chrome Teeth',
    feel: 'roller',
    bpm: 174,
    swing: 0.028,
    key: { root: 5, scale: 'minor' },
    kit: 'splice',
    bass: 'below',
    chords: 'prism-reed',
    lead: 'lead.pluck-delay',
    texture: 'prism-fog',
    harmony: '11161451',
    line: ['1---..8.1-..5-..', '..1----.5.8-..7.', '1-..1.5-..1---..', '5-1---..8-..3.5.'],
    kicks: [
      [0, 10],
      [0, 3, 10],
      [0, 8, 10],
      [0, 7, 11],
    ],
    cue: 'Rolling D&B. The delayed pluck comes back over a broken second verse.',
  },
  aurora: {
    source: 189,
    name: 'Mountain / High Wire',
    feel: 'pocket',
    bpm: 103,
    swing: 0.19,
    key: { root: 4, scale: 'dorian' },
    kit: 'baffle',
    bass: 'flatwound',
    chords: 'prism-clav',
    lead: 'lead.prism-flute',
    texture: 'prism-warp',
    harmony: '1141225114112451',
    line: ['1-.8..5.1--.3.5.', '1..3.5-.8..5..3.', '1--..8.71-.5..8.', '..1.3-5..8.7.5..'],
    kicks: [
      [0, 3, 6, 10],
      [0, 7, 9, 14],
      [0, 3, 10, 13],
      [0, 6, 9, 11],
    ],
    cue: 'Pocket funk. Pull the flute down to expose the clav and muted string exchanges.',
  },
  blacksteel: {
    source: 163,
    name: 'Jilly / Concrete',
    feel: 'tech',
    bpm: 176,
    swing: 0.012,
    key: { root: 4, scale: 'minor' },
    kit: 'splice',
    bass: 'below',
    chords: 'prism-clav',
    lead: 'lead.prism-foil',
    texture: 'prism-silt',
    harmony: '1161115114416451',
    line: ['1------.1.8-..5.', '1-..8.7...1----.', '..1--.5.1---..8.', '1-.1-.1...5--.7.'],
    kicks: [
      [0, 10],
      [0, 6, 10, 13],
      [0, 10],
      [0, 3, 7, 10],
    ],
    cue: 'Techstep. The second half of the drop switches to half-time under the detuned bass.',
  },
  magnet: {
    source: 166,
    name: 'Feather / Splice',
    feel: 'jungle',
    bpm: 168,
    swing: 0.105,
    key: { root: 5, scale: 'dorian' },
    kit: 'splice',
    bass: 'below',
    chords: 'prism-reed',
    lead: 'lead.reed-throw',
    texture: 'prism-halo',
    harmony: '1511414111411141',
    line: ['1----..58--.5...', '..1--.5.1-----..', '1--.5.8-..7.5-..', '1---..1..5.8-...'],
    kicks: [
      [0, 2, 10],
      [0, 7, 10, 15],
      [0, 5, 8, 11],
      [0, 2, 7, 10],
    ],
    cue: 'Ragga jungle. Listen for the cut-up snare answers and the octave saws under the reed.',
  },
  cobalt: {
    source: 169,
    name: 'Cross Road / Night Bus',
    feel: 'boogie',
    bpm: 116,
    swing: 0.13,
    key: { root: 7, scale: 'major' },
    kit: 'baffle',
    bass: 'prism-rubber',
    chords: 'prism-reed',
    lead: 'lead.prism-ribbon',
    texture: 'prism-orbit',
    harmony: '1251125121552151',
    line: ['1..5..8.1-.3.5..', '1-..8..75-.3..5.', '1..8.5..1..8..7.', '1-.35..8.7.5..3.'],
    kicks: [
      [0, 6, 8, 14],
      [0, 4, 8, 11],
      [0, 3, 8, 10],
      [0, 6, 8, 13],
    ],
    cue: 'Electro funk. Ride the pulse lead above the phasing reeds.',
  },
  oxide: {
    source: 172,
    name: 'Traveller / Red Light',
    feel: 'steppers',
    bpm: 82,
    swing: 0.103,
    key: { root: 7, scale: 'minor' },
    kit: 'veranda',
    bass: 'flatwound',
    chords: 'skank-piano',
    lead: 'lead.reed-throw',
    texture: 'prism-fog',
    harmony: '1141454111414541',
    line: ['1---..5.8-..5-..', '1-..3-.51----...', '..1--.3.5-.8..5.', '1---5..83-..5...'],
    kicks: [
      [0, 4, 8, 12],
      [0, 4, 8, 12],
      [0, 4, 8, 12],
      [0, 4, 8, 12, 15],
    ],
    cue: 'Steppers dub. Four kicks give way to bare rim and a single echo throw.',
  },
  moss: {
    source: 170,
    name: 'Moonshine / Black River',
    feel: 'one drop',
    bpm: 73,
    swing: 0.16,
    key: { root: 5, scale: 'dorian' },
    kit: 'veranda',
    bass: 'flatwound',
    chords: 'sound-chop',
    lead: 'lead.reed-throw',
    texture: 'prism-snow',
    harmony: '11145551',
    line: ['..1----.5--3---.', '1------.3-5---..', '..1---1.5--.8--.', '5---3--.1----.5.'],
    kicks: [[8], [8], [8], [8]],
    cue: 'One drop. The bass arrives before the kick. Punch the guitar back in after the organ drops out.',
  },
  current: {
    source: 192,
    name: 'Dundooze / Pressure Cut',
    feel: 'rockers',
    bpm: 77,
    swing: 0.115,
    key: { root: 9, scale: 'dorian' },
    kit: 'veranda',
    bass: 'sound-system',
    chords: 'skank-ep',
    lead: 'lead.prism-flute',
    texture: 'prism-choir',
    harmony: '1155255111642551',
    line: ['1--..35.8---..5.', '1-----..5.3-..5.', '..1-.5..1---.3..', '5.1---..8-5...3.'],
    kicks: [
      [0, 8],
      [0, 8, 14],
      [0, 7, 8],
      [0, 8],
    ],
    cue: 'Rockers. Follow the cross-stick into the empty bar, then bring back the bass.',
  },
  tinroof: {
    source: 165,
    name: 'Home / Tape Return',
    feel: 'dub',
    bpm: 69,
    swing: 0.18,
    key: { root: 5, scale: 'major' },
    kit: 'veranda',
    bass: 'sound-system',
    chords: 'sound-chop',
    lead: 'keys.prism-tine',
    texture: 'prism-vellum',
    harmony: '1151114111516511',
    line: ['1-----..3-5-....', '..1---..8-..5...', '1---3.5...1---..', '..5.1---..3.5...'],
    kicks: [[8], [8], [8], [8, 15]],
    cue: 'Slow dub. The final guitar chop falls into tape repeats while the low end disappears.',
  },
} satisfies Record<string, Cut>;

export function isDub(c: Cut) {
  return ['steppers', 'one drop', 'rockers', 'dub'].includes(c.feel);
}
function fast(c: Cut) {
  return ['liquid', 'roller', 'tech', 'jungle'].includes(c.feel);
}

// The eight launchable scenes stay in the same places on the controller.
// Reprises share a row, so an edit to a phrase comes back later in the set.
const runningOrders: Record<Feel, Row[]> = {
  jungle:     ['Chorus', 'Verse', 'Drop', 'Intro', 'Break', 'Verse 2', 'Bridge', 'Drop', 'Chorus', 'Outro'],
  'one drop': ['Verse', 'Chorus', 'Drop', 'Intro', 'Verse 2', 'Break', 'Bridge', 'Chorus', 'Outro'],
  pocket:     ['Verse', 'Chorus', 'Bridge', 'Drop', 'Intro', 'Verse 2', 'Break', 'Verse', 'Chorus', 'Outro'],
  liquid:     ['Verse', 'Chorus', 'Break', 'Intro', 'Bridge', 'Drop', 'Verse 2', 'Bridge', 'Chorus', 'Outro'],
  roller:     ['Verse', 'Bridge', 'Drop', 'Chorus', 'Intro', 'Verse 2', 'Break', 'Bridge', 'Drop', 'Chorus', 'Outro'],
  rockers:    ['Chorus', 'Drop', 'Verse', 'Bridge', 'Verse 2', 'Intro', 'Break', 'Chorus', 'Drop', 'Outro'],
  tech:       ['Bridge', 'Drop', 'Verse', 'Chorus', 'Intro', 'Break', 'Verse 2', 'Bridge', 'Drop', 'Outro'],
  boogie:     ['Chorus', 'Verse', 'Verse 2', 'Bridge', 'Drop', 'Intro', 'Break', 'Chorus', 'Drop', 'Outro'],
  steppers:   ['Verse', 'Drop', 'Bridge', 'Chorus', 'Intro', 'Verse 2', 'Break', 'Drop', 'Outro'],
  dub:        ['Intro', 'Chorus', 'Drop', 'Verse', 'Break', 'Verse 2', 'Bridge', 'Drop', 'Outro'],
};
export function structure(c: Cut): Row[] {
  return [...runningOrders[c.feel]];
}

// Orchestrate the printed second strain twice. In the breakdown the lead and
// keys trade complete measures. In the reprise the missing calls leave space
// for the bass replies. Indices are local to the eight-bar phrase.
interface Exchange {
  solo: string;
  answer: string;
  soloBars: number[];
  reprise: number[];
  low: string;
}

const exchanges: Record<Feel, Exchange> = {
  jungle:     { solo: 'keys.prism-reed', answer: 'lead.reed-throw', soloBars: [0, 2, 4, 6], reprise: [0, 2, 3, 6], low: 'bass.below' },
  'one drop': { solo: 'keys.prism-tine', answer: 'keys.sound-return', soloBars: [0, 1, 4, 5, 6], reprise: [0, 3, 4, 6], low: 'bass.flatwound' },
  pocket:     { solo: 'lead.prism-flute', answer: 'keys.prism-clav', soloBars: [0, 1, 4, 6], reprise: [1, 2, 4, 5, 6], low: 'bass.prism-rubber' },
  liquid:     { solo: 'keys.prism-bowl', answer: 'keys.prism-tine', soloBars: [0, 1, 2, 6, 7], reprise: [1, 2, 3, 5], low: 'bass.below' },
  roller:     { solo: 'lead.pluck-delay', answer: 'keys.prism-bowl', soloBars: [0, 2, 3, 7], reprise: [0, 1, 4, 6], low: 'bass.reese-wide' },
  rockers:    { solo: 'lead.prism-flute', answer: 'keys.sound-return', soloBars: [0, 2, 4, 5], reprise: [0, 2, 5, 6], low: 'bass.flatwound' },
  tech:       { solo: 'lead.prism-foil', answer: 'keys.prism-reed', soloBars: [0, 1, 2, 4, 7], reprise: [0, 2, 4, 5], low: 'bass.growl-sub' },
  boogie:     { solo: 'lead.prism-ribbon', answer: 'keys.prism-clav', soloBars: [1, 3, 5, 6], reprise: [0, 1, 3, 5, 6], low: 'bass.flatwound' },
  steppers:   { solo: 'lead.reed-throw', answer: 'keys.skank-piano', soloBars: [1, 3, 4, 6], reprise: [1, 3, 5, 6], low: 'bass.sound-system' },
  dub:        { solo: 'keys.prism-bowl', answer: 'keys.sound-return', soloBars: [0, 2, 3, 6], reprise: [0, 1, 3, 6], low: 'bass.dub-round' },
};

export function barCount(row: Row) {
  return row === 'Intro' || row === 'Bridge' || row === 'Outro' ? 4 : 8;
}

// Velocity contours for the right hand. The soft notes between accents
// excite the brass differently. A zero leaves the other hand in the clear.
const hats: Record<Feel, string> = {
  liquid: '5070306440703060',
  roller: '7054605370546053',
  jungle: '8053604570356052',
  tech: '6070607060706070',
  pocket: '7053604070256043',
  boogie: '5080407350804070',
  'one drop': '3060407350603073',
  rockers: '4073407060734070',
  steppers: '4060407240604072',
  dub: '3050006040500070',
};

export function breaks(c: Cut, row: Row) {
  if (row === 'Break') return null;
  const bars = barCount(row);
  const p = createPattern(bars === 4 ? 128 : 256, 32);
  p.swing = c.swing;
  const dub = isDub(c),
    dnb = fast(c),
    peak = row === 'Drop' || row === 'Chorus';
  for (let b = 0; b < bars; b++) {
    const last = b === bars - 1,
      turn = b % 4 === 3;
    const hit = (v: DrumVoice, step: number, vel: number) => {
      p.tracks[v][32 * b + step * 2] = vel;
    };
    const thin = row === 'Intro' || row === 'Outro';
    // The rhythm section steps out under particular calls of the tune.
    if (row === 'Verse 2') {
      if (c.feel === 'roller' && (b === 1 || b === 4)) continue;
      if (c.feel === 'pocket' && b === 3) continue;
      if (c.feel === 'dub' && b % 4 === 2) continue;
    }
    const half = c.feel === 'tech' && row === 'Drop' && b >= 4;
    const cut = dub && row === 'Drop' && (b === 3 || b === 6);
    if (cut || (row === 'Outro' && last)) continue;
    const variation = (b + (row === 'Verse 2' ? 2 : row === 'Drop' ? 1 : 0)) % 4;
    const rimOnly = row === 'Drop' && c.feel === 'steppers' && (b === 2 || b === 5);
    if ((!thin || (!dub && b > 1)) && !rimOnly) {
      for (const s of c.kicks[variation]) {
        if (half && s === 10) continue;
        if (row === 'Bridge' && last && s >= 8) continue;
        hit('kick', s, s % 4 === 0 ? 0.98 : s === 10 ? 0.91 : 0.74);
      }
    }
    if (rimOnly) {
      hit('rim', 8, 1);
      continue;
    }
    for (let s = 0; s < 16; s++) {
      if ((thin && s % 4 !== 2) || (half && s % 4 !== 0) || (row === 'Bridge' && last && s >= 8)) continue;
      if ((turn && s > 12) || (row === 'Drop' && dub && b % 2 && s >= 8)) continue;
      const index = (s + (b % 2 && c.feel !== 'tech' ? 8 : 0)) % 16;
      const strength = Number(hats[c.feel][index]);
      if (!strength) continue;
      const open = !thin && ((s === 14 && b % 2 === 1) || (s === 6 && b === 4 && !dub));
      hit(open ? 'hatOpen' : 'hatClosed', s, strength * 0.105 * (thin ? 0.71 : 1) * (peak ? 1 : 0.91));
    }
    if (thin && row === 'Intro' && last) {
      hit('tom', 10, 0.57);
      hit('snare', 12, 0.74);
      hit('rim', 14, 0.59);
      hit('snare', 15, 0.35);
    }
    if (thin) continue;
    if (dub && row === 'Drop' && (b === 1 || b === 5)) {
      hit('hatOpen', 6, .64);
      hit('rim', 11, .42);
      hit('tom', 13, .65);
    }
    if (peak && !b && !dub) hit('crash', 0, 0.53);
    if (dub) {
      const send = (row === 'Drop' && (b === 2 || b === 5)) || (row === 'Bridge' && b === 2);
      hit('rim', 8, send ? 1 : [0.84, 0.76, 0.88, 0.81][b % 4]);
      if (row === 'Drop' && b === 2) hit('tom', 14, 0.78);
      if (row === 'Verse 2' && b % 2) hit('rim', 5, 0.38);
      if (c.feel === 'steppers' || (c.feel === 'rockers' && peak)) hit('snare', 8, 0.64);
      if (b % 2 === 1 && row !== 'Drop') hit('rim', 14, 0.28);
      if (turn && row !== 'Drop') {
        hit('tom', 11, 0.54);
        hit('tom', 13, 0.79);
        if (!last) hit('rim', 15, 0.43);
      }
      if (row === 'Drop' && b === 4) hit('crash', 0, 0.43);
      continue;
    }
    if (row === 'Bridge' && last) {
      hit('snare', 4, 0.85);
      hit('snare', 6, 0.48);
      hit('tom', 7, 0.72);
      hit('kick', 8, 1);
      continue;
    }
    const splice = c.feel === 'jungle' && [1, 3, 6].includes(b) && row !== 'Verse';
    for (const s of half ? [8] : splice ? [4, 9, 14] : [4, 12]) {
      hit('snare', s, s === 9 ? 0.73 : s === 4 ? 0.98 : 0.91);
      if (peak && !dnb) hit('clap', s + 0.5, 0.49);
    }
    if (!half) {
      hit('snare', [7, 3, 7, 6][variation], [0.37, 0.31, 0.41, 0.36][variation]);
      if (dnb && b % 4 === 2 && peak) {
        hit('snare', 6.5, 0.29);
        hit('hatOpen', 8, 0.64);
        if (c.feel === 'jungle') hit('snare', 11.5, 0.38);
      }
      if (!splice) hit('snare', variation === 2 ? 15 : 9, 0.31);
      if (!dnb) hit('rim', b % 2 ? 11 : 5, 0.36);
      if (splice) {
        hit('snare', 10.5, 0.33);
        hit('rim', 11, 0.58);
        hit('kick', 12, 0.83);
      }
    }
    if (row === 'Drop' && c.feel === 'boogie' && turn) {
      // Leave the last beat to the bass pickup and the keys.
      for (const track of Object.values(p.tracks)) track.fill(0, b * 32 + 24, b * 32 + 32);
      continue;
    }
    if (turn) {
      if (last && (row === 'Verse' || row === 'Drop')) {
        for (const track of Object.values(p.tracks)) track.fill(0, b * 32 + 26, b * 32 + 32);
      } else if (dnb && !last && peak) {
        hit('snare', 12, 0.87);
        hit('snare', 12.5, 0.28);
        hit('kick', 13, 0.75);
        hit('snare', 14, 0.68);
        hit('kick', 15, 0.88);
      } else {
        hit('tom', 13, 0.57);
        hit('snare', 14, 0.72);
        hit('snare', 14.5, 0.28);
        hit(dnb ? 'snare' : 'tom', 15.5, 0.52);
      }
    }
  }
  return p;
}

function theme(bar: string) {
  const events = [];
  let offset = 0;
  for (const m of bar.matchAll(/([A-Ga-g-])(!?)([2346t]?)/g)) {
    const dur = m[3] === 't' ? 4 / 3 : Number(m[3] || 1);
    if (m[1] !== '-') {
      const degree = 'CDEFGAB'.indexOf(m[1].toUpperCase()) + (m[2] ? -7 : m[1] === m[1].toLowerCase() ? 7 : 0);
      events.push({ degree, offset, dur });
    }
    offset += dur;
  }
  if (Math.abs(offset - 8) > 0.001 && Math.abs(offset - 16) > 0.001) throw new Error('Invalid source measure ' + bar);
  return events.map((n) => ({ degree: n.degree, at: (4 * n.offset) / offset, length: (4 * n.dur) / offset }));
}

const hooks: Partial<Record<Feel, number[]>> = {
  roller: [0, 1, 3, 5, 6], tech: [0, 2, 3, 6, 7], boogie: [0, 1, 2, 5, 6, 7],
  rockers: [0, 1, 4, 5, 6], steppers: [1, 2, 3, 5, 7], dub: [0, 2, 4, 6],
};

export function arrange(c: Cut, row: Row) {
  const dub = isDub(c),
    dnb = fast(c),
    bars = barCount(row);
  const score = melodies[c.source].split(' ');
  const second = row === 'Verse 2' || row === 'Break' || row === 'Bridge' || row === 'Outro';
  const parts: Record<LoopRole, RecordedNote[]> = { bass: [], chords: [], lead: [], texture: [] };
  const scale = SCALES[c.key.scale].steps;
  const pitch = (d: number) => c.key.root + scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const fold = (n: number, low: number) => low + ((((n - low) % 12) + 12) % 12);
  const leadBase = Math.max(...score.flatMap((bar) => theme(bar).map((n) => pitch(n.degree)))) <= 12 ? 60 : 48;
  const organ = dub && (row === 'Verse' || row === 'Verse 2');
  const echo = dub && ['Drop', 'Outro', 'Bridge'].includes(row);
  const dark = c.feel === 'tech' || c.feel === 'jungle' || c.feel === 'roller';
  const exchange = exchanges[c.feel];
  const chorus = hooks[c.feel] ?? (dub ? [0, 2, 3, 5, 6] : dark ? [0, 1, 4, 6] : [0, 1, 2, 4, 5, 6]);
  const tones: Record<LoopRole, string> = {
    bass: 'bass.' + (dark && row === 'Verse' ? 'sound-system' : c.bass),
    chords: 'keys.' + (echo ? 'sound-return' : c.chords),
    lead: c.lead,
    texture: organ ? 'keys.bubble-organ' : 'pad.' + c.texture,
  };
  if (row === 'Break') {
    tones.lead = exchange.solo;
    tones.chords = exchange.answer;
  }
  if (row === 'Verse 2') tones.bass = exchange.low;
  if (row === 'Bridge' && c.feel === 'tech') tones.chords = 'keys.prism-reed';
  if (row === 'Drop' && c.feel === 'boogie') tones.chords = 'keys.prism-clav';

  for (let b = 0; b < bars; b++) {
    const start = row === 'Outro' ? score.length - 4 : second ? score.length / 2 : 0;
    const index = (b + start) % score.length;
    const root = Number(c.harmony[index]) - 1;
    const add = (role: LoopRole, t: number, dur: number, note: number, velocity: number) => {
      const beat = 4 * b + swingBeat(t, c.swing);
      parts[role].push({ beat, dur: Math.min(dur, 4 * (b + 1) - beat), note, velocity });
    };
    const melody = theme(score[index]);
    if (row === 'Break') {
      // One continuous statement of the score, including its rests. Keep
      // attacks in their printed positions and shorten the echo returns.
      const solo = exchange.soloBars.includes(b);
      const gate = !solo && dub ? 0.34 : solo ? 0.91 : 0.65;
      for (const n of melody) {
        const voice = leadBase + pitch(n.degree);
        const velocity = (n.at === 0 ? 0.7 : n.at % 1 ? 0.43 : 0.57) * (solo ? 1 : 0.85);
        add(solo ? 'lead' : 'chords', n.at, n.length * gate, voice, velocity);
      }
    } else if (row === 'Chorus' || row === 'Verse 2' || row === 'Bridge') {
      const play = row === 'Bridge' ? b === 1 || b === 2
        : row === 'Verse 2' ? exchange.reprise.includes(b)
        : chorus.includes(b);
      if (play) {
        const cut = row === 'Bridge' ? 2 : dark ? 2.5 : dub ? 3 : 4;
        const call = melody.filter((n) => n.at < cut);
        const pickup = dark ? (b % 2 ? 0.25 : 0.75) : dub ? 0.52 : 0.25;
        for (const [i, n] of call.entries()) {
          const at = pickup + n.at * (dub ? 0.875 : 0.75);
          const length = n.length * (i === call.length - 1 ? 0.74 : 0.56);
          add('lead', at, length, leadBase + pitch(n.degree), i === 0 ? 0.82 : i % 2 ? 0.54 : 0.69);
        }
      }
    }
    if (
      !['Intro', 'Break'].includes(row) &&
      !(row === 'Bridge' && b === 3) &&
      !(row === 'Outro' && b > 0) &&
      !(row === 'Drop' && c.feel === 'rockers' && b === 3) &&
      !(row === 'Drop' && c.feel === 'dub' && b >= 5) &&
      !(dub && row === 'Drop' && b === 6)
    ) {
      const line = c.line[(b + (row === 'Verse 2' ? 2 : row === 'Drop' ? 1 : 0)) % 4];
      const low = fold(pitch(root), dnb || dub ? 29 : 31);
      // Let the tune answer from the low register in the second four bars.
      // These are the original figure's pitches in the bass player's pocket.
      const reply = b >= 4 && b % 2 === 1 && row !== 'Drop';
      const slide = dark && (row === 'Drop' || row === 'Chorus') && b % 4 === 2;
      for (const m of line.matchAll(/([13578])(-*)/g)) {
        const pos = m.index!;
        if ((row === 'Bridge' && pos >= 7) || (row === 'Outro' && pos >= 4) || (row === 'Verse' && b % 2 === 0 && pos >= 12))
          continue;
        const degree = Number(m[1]) - 1;
        if (slide && pos >= 7) continue;
        if (reply && pos >= 8) continue;
        const note = low + pitch(root + degree) - pitch(root);
        const length = (1 + m[2].length) * 0.25;
        const gate = Math.min(
          length * (dub ? 0.98 : dnb ? 0.95 : 0.73),
          swingBeat(pos / 4 + length, c.swing) - swingBeat(pos / 4, c.swing) - 0.012,
        );
        const lag = dub && pos % 4 ? 0.022 : 0;
        add('bass', pos / 4 + lag, Math.max(0.05, gate - lag), note, pos === 0 ? 0.9 : degree === 0 ? 0.83 : 0.71);
      }
      if (reply) {
        const tail = melody.slice(-3);
        for (const [i, n] of tail.entries()) {
          const note = fold(pitch(n.degree), dnb ? 32 : 35);
          add('bass', [2.018, 2.75, 3.5][i], [0.48, 0.33, 0.384][i], note, [0.87, 0.6, 0.76][i]);
        }
      }
      if (slide) {
        add('bass', 2, 0.84, low + 12, 0.76);
        add('bass', 2.75, 1.12, low, 0.92);
      }
    }
    // Compact inversions keep the offbeats out of the sub register.
    const chord = (at: number, dur: number, vel: number) => {
      const degrees = dub ? [0, 2, 4] : dark ? [2, 6, 8] : [2, 4, 6, 8];
      const voicing = degrees.map((d) => fold(pitch(root + d), dub ? 59 : 54)).sort((a, b) => b - a);
      // Brush from the top string down. Stop the whole hand together.
      for (const [i, note] of voicing.entries()) {
        const rake = i * (dub ? 0.01 : 0.006);
        add('chords', at + rake, dur - rake, note, vel * (1 - i * 0.075));
      }
    };
    if (echo) {
      if (b === 0 || b === bars - 2 || (row === 'Drop' && b === 3)) chord(b === 3 ? 2.52 : 0.52, 0.15, 0.82);
    } else if (row === 'Intro') {
      if (!dub || b % 2 === 0) chord(dub ? 0.53 : 0, dub ? 0.13 : dark ? 0.23 : 1.6, 0.55);
      if (dub && b % 2 === 0) chord(2.52, 0.13, 0.68);
    } else if (row !== 'Break' && dub) {
      for (const s of [2, 6, 10, 14]) {
        if ((b % 4 === 3 && s >= 10) || (row === 'Verse 2' && s === 6)) continue;
        chord(s / 4 + 0.024, 0.12, s === 6 || s === 14 ? 0.77 : 0.63);
        if (organ) {
          // Left hand before the chop, a lighter right-hand reply after it.
          add('texture', (s - 1) / 4, 0.152, fold(pitch(root), 48), .55);
          if ((s === 6 || s === 14) && b % 4 !== 2) {
            for (const d of [2, 4]) add('texture', (s + 1) / 4, 0.113, fold(pitch(root + d), 59), 0.37);
          }
        }
      }
    } else if (row !== 'Break' && (row !== 'Drop' || b % 4 === 3)) {
      const placements = dark
        ? [[6], [3, 14], [], [7, 10]][b % 4]
        : dnb
          ? [[0, 10], [3], [0, 7], [6, 14]][b % 4]
          : [
              [1, 6, 9, 14],
              [2, 5, 10, 15],
              [1, 3, 6, 11],
              [2, 7, 10],
            ][b % 4];
      for (const s of placements) chord(s / 4, dark ? 0.22 : dnb ? 0.76 : 0.154, s === 0 || s === 6 ? 0.77 : 0.59);
    }
    if (['Intro', 'Bridge', 'Chorus', 'Break', 'Outro'].includes(row)) {
      // Clear the floor for the bass and let the upper voices hang in the gaps.
      if ((row !== 'Chorus' || b % 4 === 2) && (row !== 'Outro' || b < 3)) {
        for (const d of [2, 6])
          add(
            'texture',
            0.03,
            row === 'Bridge' && b === 3 ? 0.87 : 2.8,
            fold(pitch(root + d), 57),
            row === 'Chorus' ? 0.29 : 0.43,
          );
      }
    }
  }
  for (const notes of Object.values(parts)) notes.sort((a, b) => a.beat - b.beat || a.note - b.note);
  return { parts, tones };
}
