import type { Tone } from './tones';
import type { TonePatch, Wave, Env, ToneFx } from './toneTypes';

const env = (a: number, d: number, s: number, r: number): Env => ({ a, d, s, r });
const ensemble: ToneFx = { chorus: { mode: 1, mix: 0.31 } };
const air: ToneFx = { ...ensemble, delay: { beats: 0.75, mix: 0.18, fb: 0.34, tone: 0.48 } };
const rotor: ToneFx = { phaser: { mix: 0.32, rate: 0.24, depth: 0.76, fb: 0.32 } };
const bank: Tone[] = [];
type Section = Tone['family'] | 'keys';

function voice(
  section: Section,
  slug: string,
  name: string,
  blurb: string,
  wave: Wave,
  cutoff: number,
  aenv: Env,
  settings: Partial<TonePatch>,
) {
  const bass = section === 'bass';
  bank.push({
    id: section + '.prism-' + slug,
    name,
    family: section === 'keys' ? 'lead' : section,
    blurb,
    patch: {
      osc1: { wave, level: 0.62 },
      filter: { mode: bass ? 'ladder' : 'lp', cutoff, res: 0.12, keyTrack: 0.48, vel: 0.65, env: bass ? 2 : 0.6 },
      fenv: env(0.003, 0.23, 0.06, 0.18),
      aenv,
      vel: 0.78,
      poly: bass ? 1 : 10,
      mono: bass,
      wheel: 'cutoff',
      gain: bass ? 0.83 : 0.48,
      ...settings,
    },
  });
}

function key(id: string, name: string, blurb: string, partials: TonePatch['partials'], aenv: Env, opts: Partial<TonePatch>) {
  voice('keys', id, name, blurb, 'sine', 6200, aenv, { partials, gain: 0.42, poly: 10, ...opts });
}
key(
  'umber',
  'Umber Felt',
  'A soft double string with stretched upper harmonics and a brief hammer knock',
  [
    [1.003, 0.21, 2.1],
    [2.001, 0.28, 1.2],
    [3.006, 0.15, 0.55],
    [4.014, 0.08, 0.27],
    [6.05, 0.09, 0.061],
    [10.2, 0.05, 0.018],
  ],
  env(0.006, 2.4, 0.04, 0.24),
  { gain: 0.53, osc1: { wave: 'tri', level: 0.44 }, filter: { mode: 'lp', cutoff: 1840, res: 0, vel: 1.6, keyTrack: 0.69 } },
);
key(
  'reed',
  'Copper Reed',
  'Dig in for the bright edge of a vibrating reed',
  [
    [2, 0.24, 0.72],
    [3.01, 0.16, 0.28],
    [5.08, 0.12, 0.1],
    [7.15, 0.08, 0.05],
  ],
  env(0.002, 1.65, 0.09, 0.16),
  { fm: { ratio: 1, index: 2.1, decay: 0.16, sustain: 0.036, vel: 0.97 }, fx: { ...rotor, drive: 0.13 } },
);
key(
  'tine',
  'Satellite Tines',
  'A long round body beneath a pair of beating steel tines',
  [
    [2.002, 0.13, 1.4],
    [3.98, 0.19, 0.37],
    [4.014, 0.16, 0.42],
    [10.7, 0.09, 0.07],
  ],
  env(0.002, 2.2, 0.08, 0.29),
  { fx: ensemble, lfo1: { shape: 'sine', rate: 4.3, amp: 0.21, delay: 0.31 } },
);
key(
  'clav',
  'Wire Clav',
  'Muted pulse with a hard pick and an auto wah',
  [
    [2, 0.19, 0.24],
    [4, 0.13, 0.083],
    [6, 0.17, 0.03],
  ],
  env(0.001, 0.46, 0.09, 0.072),
  { osc1: { wave: 'square', pw: 0.24, level: 0.4 }, gain: 0.54, fx: { wah: { amount: 0.43, base: 810, res: 0.42 } } },
);
key(
  'spinet',
  'Ink Spinet',
  'Thin brass strings with a fast falling pick transient',
  [
    [1.006, 0.2, 0.8],
    [2, 0.24, 0.49],
    [3, 0.23, 0.41],
    [5, 0.12, 0.31],
    [8, 0.14, 0.066],
  ],
  env(0.001, 0.94, 0.015, 0.09),
  { osc1: { wave: 'saw', level: 0.38 }, osc2: { wave: 'tri', oct: 1, level: 0.13, detune: -5 }, drift: 0.09 },
);
key(
  'pipe',
  'Vesper Pipes',
  'A hollow octave register with a soft chiff and slow tremulant',
  [
    [3, 0.22, 0.17],
    [5, 0.1, 0.06],
  ],
  env(0.036, 0.3, 0.92, 0.21),
  {
    osc2: { wave: 'sine', oct: 1, level: 0.32 },
    lfo1: { shape: 'sine', rate: 5.1, pitch: 4, amp: 0.08, delay: 0.45 },
    fx: rotor,
  },
);
key(
  'marimba',
  'Ember Wood',
  'Deep hollow bar with a vanishing high knock',
  [
    [3.99, 0.34, 0.085],
    [9.92, 0.21, 0.028],
    [15.2, 0.12, 0.011],
  ],
  env(0.001, 0.72, 0, 0.19),
  { pitchEnv: { cents: 24, time: 0.012 }, gain: 0.55 },
);
key(
  'bowl',
  'Porcelain Bowl',
  'A ceramic rim with two drifting resonances',
  [
    [1.008, 0.21, 1.7],
    [2.71, 0.24, 0.93],
    [4.19, 0.14, 0.53],
    [6.81, 0.11, 0.31],
  ],
  env(0.007, 3.2, 0, 1.1),
  { fx: air },
);
key(
  'bronze',
  'Split Bronze',
  'Paired bronze plates with a pulsing metallic tail',
  [
    [1.018, 0.29, 1.2],
    [2.38, 0.22, 0.81],
    [2.41, 0.17, 0.59],
    [4.66, 0.18, 0.25],
    [7.3, 0.14, 0.12],
  ],
  env(0.002, 1.75, 0, 0.44),
  { osc1: { wave: 'sine', level: 0.43 }, fx: rotor },
);
key(
  'ice',
  'Ice Pins',
  'A bright music box with a tiny detuned wire afterring',
  [
    [2, 0.19, 0.56],
    [4.82, 0.27, 0.32],
    [4.86, 0.21, 0.23],
    [9.14, 0.13, 0.056],
  ],
  env(0.001, 1.25, 0, 0.38),
  { osc1: { wave: 'sine', oct: 1, level: 0.47 }, fx: air },
);

const low = env(0.004, 0.38, 0.76, 0.105);
voice('bass', 'seam', 'Fault Line', 'Clean low centre with a pitch scoop on attack', 'sine', 460, low, {
  gain: 0.66,
  pitchEnv: { cents: 310, time: 0.024 },
  fm: { ratio: 1, index: 1.8, decay: 0.13, sustain: 0.09, vel: 0.9 },
  fx: { drive: 0.21 },
});
voice('bass', 'rubber', 'Latex', 'Legato pulse slides and a narrow resonant bite', 'square', 280, low, {
  glide: 0.085,
  legato: true,
  filter: { mode: 'ladder', cutoff: 235, res: 0.53, env: 3.6, drive: 0.28, vel: 1 },
  sub: 0.15,
});
voice('bass', 'oak', 'Oak Finger', 'Fast woody pluck with a rounded low tail', 'tri', 1120, env(0.002, 0.67, 0.08, 0.075), {
  partials: [
    [2.01, 0.19, 0.34],
    [3, 0.24, 0.16],
    [5.1, 0.18, 0.028],
  ],
  pitchEnv: { cents: 43, time: 0.032 },
  fx: { drive: 0.11 },
});
voice('bass', 'rift', 'Continental Drift', 'Slow beating saws over a steady square sub', 'saw', 620, low, {
  osc2: { wave: 'saw', detune: -13, level: 0.41 },
  sub: 0.17,
  lfo1: { shape: 'sine', rate: 0.28, cutoff: 0.93 },
  gain: 0.68,
});
voice('bass', 'jaw', 'Jaw Motor', 'Vocal growl with a wheel controlled mouth', 'saw', 710, low, {
  filter: { mode: 'formant', cutoff: 710, res: 0.2, vowel: 0.14, vowelEnv: 0.65 },
  wheel: 'vowel',
  osc2: { wave: 'square', level: 0.31 },
  fx: { drive: 0.26 },
});
voice('bass', 'rail', 'Rail Current', 'Short hard sync with a falling filter', 'saw', 330, env(0.001, 0.25, 0.24, 0.064), {
  sync: true,
  osc2: { wave: 'square', semi: 19, level: 0.47 },
  fenv: env(0.001, 0.088, 0.03, 0.06),
  fx: { drive: 0.32 },
});

function pad(
  id: string,
  name: string,
  blurb: string,
  wave: Wave,
  hz: number,
  rise: number,
  release: number,
  p: Partial<TonePatch>,
) {
  voice('pad', id, name, blurb, wave, hz, env(rise, 1.4, 0.78, release), {
    fenv: env(rise * 1.8, 2.4, 0.36, release),
    unison: { voices: 3, detune: 15, spread: 0.9 },
    drift: 0.32,
    lfo1: { shape: 'sine', rate: 0.13, cutoff: 0.68 },
    fx: air,
    gain: 0.43,
    ...p,
  });
}
pad('vellum', 'Vellum', 'Warm bowed layers with a thin octave sheen', 'saw', 1120, 0.52, 1.8, {
  osc2: { wave: 'tri', oct: 1, level: 0.22, detune: 6 },
  fx: ensemble,
});
pad('choir', 'Salt Choir', 'A breathy shifting vowel cloud', 'square', 980, 0.38, 2.2, {
  // Three-voice unison through a formant filter per voice: six voices keep a laptop's audio thread clear.
  poly: 6,
  filter: { mode: 'formant', cutoff: 980, res: 0.11, vowel: 0.29, vowelEnv: 0.27 },
  noise: 0.026,
  lfo2: { shape: 'tri', rate: 0.064, vowel: 0.21 },
  wheel: 'vowel',
});
pad('fog', 'Low Weather', 'An octave below with slow phase cancellations', 'tri', 740, 0.82, 2.7, {
  osc2: { wave: 'saw', oct: -1, level: 0.32 },
  fx: { ...rotor, ...ensemble },
});
pad('halo', 'Bismuth Halo', 'A glass attack dissolving into a sine cloud', 'sine', 4600, 0.14, 2, {
  partials: [
    [2.003, 0.27, 1.7],
    [3.99, 0.17, 1.1],
    [6.73, 0.12, 0.48],
  ],
  fm: { ratio: 2, index: 1.35, decay: 0.8, sustain: 0.06 },
});
pad('warp', 'Warp Silk', 'Wide pulse widths moving against a narrow notch', 'square', 1750, 0.47, 1.3, {
  gain: 0.33,
  filter: { mode: 'notch', cutoff: 1750, res: 0.38, env: 1.8 },
  lfo2: { shape: 'sine', rate: 0.21, pw: 0.85 },
  fx: ensemble,
});
pad('snow', 'Snow Receiver', 'Filtered air and a distant pitched core', 'saw', 1360, 0.64, 2.4, {
  noise: 0.25,
  filter: { mode: 'bp', cutoff: 1360, res: 0.39, keyTrack: 0.65, env: 1.4 },
  osc2: { wave: 'sine', oct: 1, level: 0.24 },
  gain: 0.67,
});
pad('silt', 'Silt Light', 'Soft slow opening ladder strings', 'saw', 410, 0.22, 1.7, {
  filter: { mode: 'ladder', cutoff: 410, res: 0.26, env: 3.4, keyTrack: 0.5 },
  gain: 0.57,
  fenv: env(2.8, 1.6, 0.18, 2),
  fx: rotor,
});
pad('orbit', 'Binary Mist', 'Two shifting modulation speeds on a hollow core', 'tri', 2310, 0.34, 2.1, {
  osc2: { wave: 'square', pw: 0.13, level: 0.15, detune: -4 },
  lfo2: { shape: 'sine', rate: 0.62, amp: 0.29, pitch: 5 },
});

const solo = { mono: true, legato: true, glide: 0.052, wheel: 'vibrato', gain: 0.49 } as const;
const sing = env(0.014, 0.34, 0.73, 0.18);
voice('lead', 'ribbon', 'Ribbon Wire', 'A focused singing pulse with delayed vibrato', 'square', 1850, sing, {
  ...solo,
  lfo1: { shape: 'sine', rate: 5.7, delay: 0.45, pitch: 13, pw: 0.14 },
  fx: air,
});
voice('lead', 'ore', 'Ore Torch', 'Hard sync brass with a swelling bite', 'saw', 1220, sing, {
  ...solo,
  osc2: { wave: 'saw', semi: 16, level: 0.36 },
  sync: true,
  fenv: env(0.095, 0.24, 0.3, 0.11),
  fx: { drive: 0.24 },
});
voice('lead', 'flute', 'Borealis', 'Airy flute with a soft overblown edge', 'sine', 3280, env(0.06, 0.42, 0.82, 0.24), {
  ...solo,
  noise: 0.039,
  fm: { ratio: 2, index: 0.76, decay: 0.11, sustain: 0.16 },
  pitchEnv: { cents: -47, time: 0.064 },
  fx: air,
});
voice('lead', 'foil', 'Cut Foil', 'Tight digital edge with a clipped tail', 'tri', 4800, env(0.001, 0.23, 0.36, 0.064), {
  fm: { ratio: 3.01, index: 3.1, decay: 0.19, sustain: 0.19 },
  fx: { crush: { bits: 9, hold: 3 } },
});
voice('lead', 'neon', 'Neon Resin', 'Wide detuned festival brass', 'saw', 2480, sing, {
  // Five-voice unison: six held notes at most.
  poly: 6,
  unison: { voices: 5, detune: 32, spread: 0.93 },
  osc2: { wave: 'square', level: 0.18 },
  fx: ensemble,
  gain: 0.38,
});
voice('lead', 'quill', 'Quill', 'Double reed with an expressive filter wheel', 'square', 950, sing, {
  osc2: { wave: 'saw', detune: 7, level: 0.21 },
  filter: { mode: 'bp', cutoff: 950, keyTrack: 0.8, res: 0.43, env: 0.65 },
  fx: rotor,
  gain: 0.75,
});

function arp(
  id: string,
  name: string,
  blurb: string,
  wave: Wave,
  hz: number,
  decay: number,
  arp: NonNullable<TonePatch['arp']>,
  p: Partial<TonePatch>,
) {
  voice('arp', id, name, blurb, wave, hz, env(0.002, decay, 0.1, decay * 0.47), {
    arp,
    filter: { mode: 'lp', cutoff: hz, res: 0.26, env: 2.3, keyTrack: 0.51, vel: 0.8 },
    fenv: env(0.001, decay * 0.62, 0, 0.04),
    gain: 0.68,
    ...p,
  });
}
arp(
  'rain',
  'Quartz Rain',
  'Small glass strikes with a receding echo',
  'sine',
  4900,
  0.21,
  { mode: 'random', rate: 0.25, octaves: 2, gate: 0.53 },
  {
    partials: [
      [2.72, 0.25, 0.076],
      [5.42, 0.19, 0.031],
    ],
    fx: air,
  },
);
arp(
  'tooth',
  'Ratchet',
  'Dry short sync pulses',
  'saw',
  790,
  0.11,
  { mode: 'played', rate: 0.25, gate: 0.38 },
  { sync: true, osc2: { wave: 'square', semi: 15, level: 0.23 } },
);
arp(
  'fibre',
  'Optic Fibre',
  'Soft triangle rolls with a widening stereo tail',
  'tri',
  1650,
  0.32,
  { mode: 'updown', rate: 0.5, octaves: 2, gate: 0.78 },
  { fx: air, osc2: { wave: 'sine', oct: 1, level: 0.21 } },
);
arp(
  'carbon',
  'Carbon Steps',
  'A dark low register ladder pluck',
  'square',
  320,
  0.18,
  { mode: 'down', rate: 0.25, gate: 0.64 },
  { filter: { mode: 'ladder', cutoff: 320, res: 0.39, env: 3.2, drive: 0.24 }, sub: 0.13 },
);
arp(
  'coil',
  'Coil Bloom',
  'Bright expanding FM droplets',
  'sine',
  3800,
  0.24,
  { mode: 'up', rate: 0.25, octaves: 3, gate: 0.57 },
  { fm: { ratio: 2, index: 2.3, decay: 0.063, sustain: 0.07 }, fx: rotor },
);
arp(
  'lace',
  'Static Lace',
  'Thin noise tipped pulses with a drifting width',
  'square',
  1280,
  0.14,
  { mode: 'updown', rate: 0.25, octaves: 2, gate: 0.42 },
  { noise: 0.082, lfo1: { shape: 'sine', rate: 0.34, pw: 0.78 }, fx: ensemble },
);

export const PRISM_TONES = bank;
