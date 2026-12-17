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
    kit: 'roller',
    bass: 'prism-seam',
    chords: 'prism-tine',
    lead: 'prism-bowl',
    texture: 'prism-vellum',
    harmony: '14514651',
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
    kit: 'breaks',
    bass: 'reese-wide',
    chords: 'stab',
    lead: 'prism-foil',
    texture: 'prism-fog',
    harmony: '11631451',
    line: ['1---..8.1-..5-..', '..1----.5.8-..7.', '1-..1.5-..1---..', '5-1---..8-..3.5.'],
    kicks: [
      [0, 10],
      [0, 3, 10],
      [0, 8, 10],
      [0, 7, 11],
    ],
    cue: 'Rolling D&B. The clipped FM call comes back over a broken second verse.',
  },
  aurora: {
    source: 189,
    name: 'Mountain / High Wire',
    feel: 'pocket',
    bpm: 103,
    swing: 0.19,
    key: { root: 4, scale: 'dorian' },
    kit: 'chopped-room',
    bass: 'slap-fm',
    chords: 'prism-clav',
    lead: 'prism-flute',
    texture: 'prism-warp',
    harmony: '1641242114112421',
    line: ['1-.8..5.1--.3.5.', '1..3.5-.8..5..3.', '1--..8.71-.5..8.', '..1.3-5..8.7.5..'],
    kicks: [
      [0, 3, 6, 10],
      [0, 7, 9, 14],
      [0, 3, 10, 13],
      [0, 6, 9, 11],
    ],
    cue: 'Pocket funk. Pull the flute down to expose the clav and slap exchanges.',
  },
  blacksteel: {
    source: 163,
    name: 'Jilly / Concrete',
    feel: 'tech',
    bpm: 176,
    swing: 0.012,
    key: { root: 4, scale: 'minor' },
    kit: 'roller',
    bass: 'prism-rift',
    chords: 'prism-spinet',
    lead: 'prism-ore',
    texture: 'prism-silt',
    harmony: '6151615114256451',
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
    kit: 'chopped-room',
    bass: 'sound-system',
    chords: 'skank-ep',
    lead: 'prism-marimba',
    texture: 'prism-halo',
    harmony: '1511414111411111',
    line: ['1----..58--.5...', '..1--.5.1-----..', '1--.5.8-..7.5-..', '1---..1..5.8-...'],
    kicks: [
      [0, 2, 10],
      [0, 7, 10, 15],
      [0, 5, 8, 11],
      [0, 2, 7, 10],
    ],
    cue: 'Ragga jungle. Listen for the cut-up snare answers and the low bass under the wood bars.',
  },
  cobalt: {
    source: 169,
    name: 'Cross Road / Night Bus',
    feel: 'boogie',
    bpm: 116,
    swing: 0.13,
    key: { root: 7, scale: 'major' },
    kit: 'club-pocket',
    bass: 'prism-rubber',
    chords: 'prism-reed',
    lead: 'prism-ribbon',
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
    kit: 'roots-session',
    bass: 'rockers-growl',
    chords: 'skank-piano',
    lead: 'prism-ribbon',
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
    key: { root: 2, scale: 'major' },
    kit: 'roots-session',
    bass: 'sound-system',
    chords: 'sound-chop',
    lead: 'prism-tine',
    texture: 'prism-snow',
    harmony: '11122551',
    line: ['..1---..5-8-..5.', '1----.3.5---....', '..1-..5.8---5-..', '1--.3.5...3-..5.'],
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
    kit: 'roots-session',
    bass: 'prism-seam',
    chords: 'skank-ep',
    lead: 'prism-flute',
    texture: 'prism-choir',
    harmony: '5155255151642551',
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
    kit: 'roots-session',
    bass: 'sound-system',
    chords: 'sound-chop',
    lead: 'pluck-delay',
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

// Each row is a playable phrase. Reprise the full hook after the contrasting
// second strain, or let the dub mix answer it in the second half.
export function structure(c: Cut): Row[] {
  if (isDub(c)) return ['Intro', 'Verse', 'Chorus', 'Bridge', 'Drop', 'Break', 'Verse 2', 'Chorus', 'Drop', 'Outro'];
  if (fast(c)) return ['Intro', 'Verse', 'Bridge', 'Drop', 'Chorus', 'Break', 'Verse 2', 'Bridge', 'Chorus', 'Drop', 'Outro'];
  return ['Intro', 'Verse', 'Chorus', 'Verse 2', 'Bridge', 'Drop', 'Break', 'Chorus', 'Outro'];
}
export function barCount(row: Row) {
  return row === 'Intro' || row === 'Bridge' || row === 'Outro' ? 4 : 8;
}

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
    const half = c.feel === 'tech' && row === 'Drop' && b >= 4;
    const cut = dub && row === 'Drop' && (b === 3 || b === 6);
    if (cut || (row === 'Outro' && last)) continue;
    const variation = (b + (row === 'Verse 2' ? 2 : row === 'Drop' ? 1 : 0)) % 4;
    if (!thin || (!dub && b > 1)) {
      for (const s of c.kicks[variation]) {
        if (half && s === 10) continue;
        if (row === 'Bridge' && last && s >= 8) continue;
        hit('kick', s, s % 4 === 0 ? 0.98 : s === 10 ? 0.91 : 0.74);
      }
    }
    for (let s = 0; s < 16; s += 2) {
      if ((thin && s % 4 === 0) || (row === 'Bridge' && last && s >= 8)) continue;
      const open = s === 14 && !turn && (peak || b % 2 === 1);
      hit(open ? 'hatOpen' : 'hatClosed', s, (s % 4 === 2 ? 0.68 : 0.43) * (thin ? 0.67 : 1) * (s === 6 ? 0.85 : 1));
      if (!thin && !half && ((s + b * 2) % 8 === 2 || (c.feel === 'jungle' && s === 10))) hit('hatClosed', s + 1, 0.23);
    }
    if (thin) continue;
    if (peak && !b && !dub) hit('crash', 0, 0.53);
    if (dub) {
      hit('rim', 8, 0.94);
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
    const splice = c.feel === 'jungle' && variation % 2 === 1;
    for (const s of half ? [8] : splice ? [4, 9, 14] : [4, 12]) {
      hit('snare', s, s === 9 ? 0.73 : 0.96);
      if (peak && !dnb) hit('clap', s + 0.5, 0.49);
    }
    if (!half) {
      hit('snare', variation === 1 ? 3 : 7, 0.26);
      if (!splice) hit('snare', variation === 2 ? 15 : 9, 0.31);
      if (!dnb) hit('rim', b % 2 ? 11 : 5, 0.36);
      if (splice) {
        hit('snare', 10.5, 0.33);
        hit('rim', 11, 0.58);
        hit('kick', 12, 0.83);
      }
    }
    if (turn) {
      if (last && (row === 'Verse' || row === 'Drop')) {
        for (const track of Object.values(p.tracks)) track.fill(0, b * 32 + 26, b * 32 + 32);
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
  const leadBase = c.source === 170 ? 60 : 48;
  const organ = dub && (row === 'Verse' || row === 'Verse 2');
  const echo = dub && ['Drop', 'Outro', 'Bridge'].includes(row);
  const leadIsKey = ['prism-bowl', 'prism-tine', 'prism-marimba'].includes(c.lead);
  const tones: Record<LoopRole, string> = {
    bass: 'bass.' + c.bass,
    chords: 'keys.' + (echo ? 'sound-return' : c.chords),
    lead: (leadIsKey ? 'keys.' : 'lead.') + c.lead,
    texture: organ ? 'keys.bubble-organ' : 'pad.' + c.texture,
  };
  for (let b = 0; b < bars; b++) {
    const start = row === 'Outro' ? score.length - 4 : second ? score.length / 2 : 0;
    const index = (b + start) % score.length;
    const root = Number(c.harmony[index]) - 1;
    const add = (role: LoopRole, t: number, dur: number, note: number, velocity: number) => {
      const beat = 4 * b + swingBeat(t, c.swing);
      parts[role].push({ beat, dur: Math.min(dur, 4 * (b + 1) - beat), note, velocity });
    };
    const melody = theme(score[index]);
    const send = dub && row === 'Break' ? melody.filter((n) => n.at < 2.5).at(-1) : undefined;
    // The printed melody is exposed in the chorus. Elsewhere leave the tail
    // of each call free for a response, or isolate a pickup before the cut.
    if (['Chorus', 'Verse 2', 'Bridge', 'Break'].includes(row)) {
      for (const n of melody) {
        if (row === 'Bridge' && (b % 2 === 0 || n.at >= 2)) continue;
        if (row === 'Break' && (b % 2 === 1 || n.at >= 2.5)) continue;
        if (row === 'Verse 2' && score.length === 8 && b % 2 === 1) continue;
        const key = leadBase + pitch(n.degree);
        add('lead', n.at, n.length * (dub ? 0.64 : 0.79), key, (n.at === 0 ? 0.92 : 0.79) * (row === 'Break' ? 0.68 : 1));
        // Two selective, decaying dotted-eighth returns in the negative space.
        if (n === send) {
          add('lead', n.at + 0.75, 0.21, key, 0.41);
          add('lead', n.at + 1.5, 0.17, key, 0.23);
        }
      }
    }
    if (
      !['Intro', 'Break'].includes(row) &&
      !(row === 'Bridge' && b === 3) &&
      !(row === 'Outro' && b > 0) &&
      !(dub && row === 'Drop' && b === 6)
    ) {
      const line = c.line[(b + (row === 'Verse 2' ? 2 : row === 'Drop' ? 1 : 0)) % 4];
      const low = fold(pitch(root), dnb ? 29 : 31);
      for (const m of line.matchAll(/([13578])(-*)/g)) {
        const pos = m.index!;
        if ((row === 'Bridge' && pos >= 7) || (row === 'Outro' && pos >= 4) || (row === 'Verse' && b % 2 === 0 && pos >= 12))
          continue;
        const degree = Number(m[1]) - 1;
        const note = low + pitch(root + degree) - pitch(root);
        const length = (1 + m[2].length) * 0.25;
        const gate = Math.min(
          length * (dub ? 0.91 : dnb ? 0.95 : 0.73),
          swingBeat(pos / 4 + length, c.swing) - swingBeat(pos / 4, c.swing) - 0.012,
        );
        add('bass', pos / 4, gate, note, pos === 0 ? 0.95 : degree === 0 ? 0.88 : 0.77);
      }
    }
    // Compact inversions keep the offbeats out of the sub register.
    const chord = (at: number, dur: number, vel: number) => {
      const degrees = dub ? [0, 2, 4] : [0, 2, 4, 6];
      for (const d of degrees) add('chords', at, dur, fold(pitch(root + d), 53), vel * (d === 6 ? 0.75 : 1));
    };
    if (echo) {
      if (b === 0 || b === bars - 2 || (row === 'Drop' && b === 3)) chord(b === 3 ? 2.52 : 0.52, 0.135, 0.91);
    } else if (row === 'Break' || row === 'Intro') {
      chord(0, dub ? 0.16 : 2.76, 0.56);
      if (dub && b % 2 === 0) chord(2.52, 0.13, 0.68);
    } else if (dub) {
      for (const s of [2, 6, 10, 14]) {
        if ((b % 4 === 3 && s >= 10) || (row === 'Verse 2' && s === 6)) continue;
        chord(s / 4 + 0.024, 0.12, s === 6 || s === 14 ? 0.76 : 0.61);
        if (organ)
          for (const side of [-1, 1])
            add('texture', (s + side) / 4, 0.083, fold(pitch(root + (side < 0 ? 2 : 4)), 60), side < 0 ? 0.38 : 0.46);
      }
    } else if (row !== 'Drop' || b % 4 === 3) {
      const placements = dnb ? (b % 2 ? [3, 10] : [0, 7, 14]) : b % 2 ? [2, 5, 10, 15] : [1, 6, 9, 14];
      for (const s of placements) chord(s / 4, dnb ? 0.33 : 0.16, s === 0 || s === 6 ? 0.81 : 0.67);
    }
    if (['Intro', 'Bridge', 'Chorus', 'Break', 'Outro'].includes(row)) {
      for (const d of [0, 4])
        add('texture', 0, row === 'Bridge' && b === 3 ? 1.25 : 3.65, fold(pitch(root + d), 48), row === 'Chorus' ? 0.32 : 0.5);
    }
  }
  for (const notes of Object.values(parts)) notes.sort((a, b) => a.beat - b.beat || a.note - b.note);
  return { parts, tones };
}
