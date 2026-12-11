// Test-only: synthetic drum audio and an AnalyserNode stand-in, so the real
// analysis code can be fed the frames a browser would hand it for a kick,
// a snare and a full mix, at any input level.

export const SAMPLE_RATE = 48000;
export const FFT_SIZE = 2048;

/** Deterministic noise, so a test reads the same every run. */
function noiseSource(seed = 12345): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

/** A 1 ms attack and a 20 ms fade at the end of a hit: no clicks that a
 *  real drum wouldn't make. */
function edges(i: number, len: number): number {
  const attack = SAMPLE_RATE / 1000;
  const fade = SAMPLE_RATE / 50;
  return Math.min(1, i / attack, (len - i) / fade);
}

export interface DrumPattern {
  bpm: number;
  seconds: number;
  /** Linear gain on the whole mix (0.1 = -20 dB, a quiet loopback input). */
  gain?: number;
  /** Kicks on every beat. */
  kick?: boolean;
  /** Snares on beats 2 and 4. */
  snare?: boolean;
  /** A held bass note, pad and hats under the drums, as in a finished track. */
  bed?: boolean;
}

export interface RenderedPattern {
  samples: Float32Array;
  kickTimesMs: number[];
  snareTimesMs: number[];
}

/** Render a drum pattern to mono PCM. */
export function renderPattern(p: DrumPattern): RenderedPattern {
  const n = Math.floor(p.seconds * SAMPLE_RATE);
  const out = new Float32Array(n);
  const rnd = noiseSource();
  const beatSec = 60 / p.bpm;
  const kickTimesMs: number[] = [];
  const snareTimesMs: number[] = [];
  const gain = p.gain ?? 1;

  for (let beat = 0; beat * beatSec < p.seconds; beat++) {
    const t0 = beat * beatSec;
    const start = Math.floor(t0 * SAMPLE_RATE);
    if (p.kick) {
      kickTimesMs.push(t0 * 1000);
      // Pitch-swept sine, 150 -> 50 Hz, ~250 ms.
      let phase = 0;
      const len = 0.45 * SAMPLE_RATE;
      for (let i = 0; i < len && start + i < n; i++) {
        const t = i / SAMPLE_RATE;
        const f = 50 + 100 * Math.exp(-t * 30);
        phase += (2 * Math.PI * f) / SAMPLE_RATE;
        out[start + i] += 0.9 * Math.sin(phase) * Math.exp(-t * 9) * edges(i, len);
      }
    }
    if (p.snare && beat % 2 === 1) {
      snareTimesMs.push(t0 * 1000);
      // 190 Hz body + bright noise, ~180 ms.
      let hp = 0;
      let prev = 0;
      const len = 0.3 * SAMPLE_RATE;
      for (let i = 0; i < len && start + i < n; i++) {
        const t = i / SAMPLE_RATE;
        const w = rnd();
        hp = 0.85 * (hp + w - prev); // simple high-pass so the snap sits up top
        prev = w;
        const body = 0.35 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 25);
        out[start + i] += (body + 0.55 * hp * Math.exp(-t * 18)) * edges(i, len);
      }
    }
  }

  if (p.bed) {
    // Three one-pole high-passes put the hats up around 6 kHz and above,
    // where real hats sit.
    const hpState = [0, 0, 0];
    const hpPrev = [0, 0, 0];
    const hpA = 0.45;
    for (let i = 0; i < n; i++) {
      const t = i / SAMPLE_RATE;
      // Held bass (55 Hz + harmonics), a mid pad, and steady 8th-note hats.
      const bass = 0.32 * (Math.sin(2 * Math.PI * 55 * t) + 0.5 * Math.sin(2 * Math.PI * 110 * t) + 0.25 * Math.sin(2 * Math.PI * 165 * t));
      const pad = 0.12 * (Math.sin(2 * Math.PI * 330 * t) + Math.sin(2 * Math.PI * 415 * t) + Math.sin(2 * Math.PI * 660 * t) + 0.6 * Math.sin(2 * Math.PI * 1320 * t));
      const hatPos = (t % (beatSec / 2)) / (beatSec / 2);
      let x = rnd();
      for (let k = 0; k < 3; k++) {
        hpState[k] = hpA * (hpState[k] + x - hpPrev[k]);
        hpPrev[k] = x;
        x = hpState[k];
      }
      const hat = 0.5 * x * Math.exp(-hatPos * 40);
      const vox = 0.08 * Math.sin(2 * Math.PI * 880 * t + 3 * Math.sin(2 * Math.PI * 5 * t));
      out[i] += bass + pad + hat + vox;
    }
  }

  for (let i = 0; i < n; i++) out[i] = Math.max(-1, Math.min(1, out[i] * gain));
  return { samples: out, kickTimesMs, snareTimesMs };
}

function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

export interface AnalyserFrame {
  fft: Float32Array;
  waveform: Float32Array;
  nowMs: number;
}

/**
 * What an AnalyserNode (fftSize 2048, smoothingTimeConstant `smoothing`)
 * returns from getFloatFrequencyData / getFloatTimeDomainData when it is
 * read once per display frame: Blackman window, |X|/N, the node's own
 * magnitude smoothing across reads, then dB.
 */
export function analyserFrames(samples: Float32Array, fps = 60, smoothing = 0.8): AnalyserFrame[] {
  const hop = Math.round(SAMPLE_RATE / fps);
  const bins = FFT_SIZE / 2;
  const window = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    const x = i / FFT_SIZE;
    window[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
  }
  const smoothed = new Float64Array(bins);
  const frames: AnalyserFrame[] = [];
  for (let end = FFT_SIZE; end <= samples.length; end += hop) {
    const re = new Float64Array(FFT_SIZE);
    const im = new Float64Array(FFT_SIZE);
    for (let i = 0; i < FFT_SIZE; i++) re[i] = samples[end - FFT_SIZE + i] * window[i];
    fftInPlace(re, im);
    const fft = new Float32Array(bins);
    for (let k = 0; k < bins; k++) {
      const mag = Math.hypot(re[k], im[k]) / FFT_SIZE;
      smoothed[k] = smoothing * smoothed[k] + (1 - smoothing) * mag;
      fft[k] = smoothed[k] > 0 ? 20 * Math.log10(smoothed[k]) : -Infinity;
    }
    frames.push({
      fft,
      waveform: samples.slice(end - FFT_SIZE, end),
      nowMs: (end / SAMPLE_RATE) * 1000,
    });
  }
  return frames;
}

/** How many of `expectedMs` have a detection within `windowMs` after them. */
export function hitsFound(expectedMs: number[], detectedMs: number[], windowMs = 120): number {
  return expectedMs.filter((t) => detectedMs.some((d) => d >= t - 10 && d <= t + windowMs)).length;
}
