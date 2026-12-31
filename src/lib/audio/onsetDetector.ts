// Kick / snare / beat hit detection.
//
// The analyser hands us one spectrum per display frame in dB. A drum hit
// is a sudden RISE of the level in its frequency range. The old detector
// fired when a band's 0..1 value went above 1.7x its own running average,
// but those values are averages of dB bins, already on a log scale: in a
// finished track a held bass note, the kick's own tail and the
// AnalyserNode's magnitude smoothing keep the band near its peak between
// hits, so "1.7x the average" needed a ~30 dB jump and only fired out of
// near-silence. Over a real mix the kick, the snare and the beat never
// fired, and every modulation, shader and page reading them sat still.
//
// Here a hit is spectral flux: the mean per-bin rise in dB over the hit's
// frequency range, compared with how much that range usually rises. Per
// bin, so a kick still shows on top of a bass note that fills a few of the
// range's bins; in dB, so it doesn't depend on the input level.

/** The analyser's dB range (minDecibels / maxDecibels). Bins below the
 *  floor count as the floor, so the noise of a silent input doesn't flicker
 *  through -Infinity. */
const DB_FLOOR = -90;
const DB_CEIL = -10;

/** The ranges the hits are read from. The kick sits under ~150 Hz (the
 *  analyser's bass band runs to 250 Hz, where a snare's body reads as a
 *  kick). The snare is read from its noise "snap", above the vocal range and
 *  under most hats. */
export const KICK_RANGE_HZ: readonly [number, number] = [35, 150];
export const SNARE_RANGE_HZ: readonly [number, number] = [1500, 5000];
/** Just above the kick, where a snare's body sits. A kick's loudest bin is
 *  in its own range; a snare whose attack leaks into the kick's bins has its
 *  loudest bin here. */
export const KICK_NEIGHBOUR_HZ: readonly [number, number] = [180, 400];

export interface OnsetOptions {
  /** Least mean rise per bin (dB) that can count as a hit. */
  minFluxDb: number;
  /** How many standard deviations above the range's usual rise a hit must be. */
  sensitivity: number;
  /** No new hit for this long after one. */
  refractoryMs: number;
  /** The range must be at least this loud (dBFS, mean power) to count. */
  gateDb: number;
  /** A neighbouring range whose loudest bin this range's loudest bin must
   *  match (less `marginDb`) for a hit to count, so a hit that belongs
   *  elsewhere doesn't. */
  above?: { range: readonly [number, number]; marginDb: number };
}

export interface OnsetResult {
  onset: boolean;
  /** 0..1, how far the rise cleared the bar. 0 when there is no hit. */
  strength: number;
}

/** Frames each bin's recent peak is kept over (see SpectralFluxOnset). */
const LOOKBACK = 3;

const DEFAULTS: OnsetOptions = {
  minFluxDb: 2.5,
  sensitivity: 2,
  refractoryMs: 90,
  gateDb: -86,
};

function clampDb(db: number): number {
  return db > DB_FLOOR ? (db < DB_CEIL ? db : DB_CEIL) : DB_FLOOR;
}

function binRange(binCount: number, binWidth: number, lowHz: number, highHz: number): [number, number] {
  const lo = Math.max(0, Math.floor(lowHz / binWidth));
  const hi = Math.min(binCount - 1, Math.ceil(highHz / binWidth));
  return [lo, hi];
}

/**
 * Level of a frequency range of `fftData` (dB per bin) in dBFS, from the
 * mean power of its bins.
 */
export function rangeDb(fftData: Float32Array, binWidth: number, lowHz: number, highHz: number): number {
  const [lo, hi] = binRange(fftData.length, binWidth, lowHz, highHz);
  if (hi < lo) return DB_FLOOR;
  let sum = 0;
  for (let i = lo; i <= hi; i++) {
    const db = fftData[i];
    if (db > DB_FLOOR) sum += Math.pow(10, db / 10);
  }
  const mean = sum / (hi - lo + 1);
  return mean > 0 ? Math.max(DB_FLOOR, 10 * Math.log10(mean)) : DB_FLOOR;
}

/** The loudest bin of a frequency range, in dBFS. */
export function rangePeakDb(fftData: Float32Array, binWidth: number, lowHz: number, highHz: number): number {
  const [lo, hi] = binRange(fftData.length, binWidth, lowHz, highHz);
  let peak = DB_FLOOR;
  for (let i = lo; i <= hi; i++) if (fftData[i] > peak) peak = fftData[i];
  return peak;
}

/** Hit detector for one frequency range. One per range per timeline: it
 *  keeps the last few spectra and the range's usual movement. */
export class SpectralFluxOnset {
  private readonly opts: OnsetOptions;
  /** Each bin's loudest level over the last LOOKBACK frames. Measuring
   *  the rise from that, not from the previous frame alone, keeps the
   *  frame-to-frame flicker of noise (and of an unsmoothed spectrum) from
   *  reading as hits, while a real attack rises from quiet frames anyway. */
  private history: Float32Array[] = [];
  private prevMax: Float32Array | null = null;
  private fluxMean = 0;
  private fluxVar = 0;
  private frames = 0;
  private refractoryUntil = -Infinity;
  /** Cleared by a hit until the rise falls back, so an attack spread over
   *  several frames fires once. */
  private armed = true;

  constructor(
    private readonly lowHz: number,
    private readonly highHz: number,
    opts: Partial<OnsetOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  reset(): void {
    this.history = [];
    this.prevMax = null;
    this.fluxMean = 0;
    this.fluxVar = 0;
    this.frames = 0;
    this.refractoryUntil = -Infinity;
    this.armed = true;
  }

  private loudEnough(fftData: Float32Array, binWidth: number, gateDb: number): boolean {
    const level = rangeDb(fftData, binWidth, this.lowHz, this.highHz);
    if (level <= gateDb) return false;
    const above = this.opts.above;
    if (!above) return true;
    return rangePeakDb(fftData, binWidth, this.lowHz, this.highHz)
      >= rangePeakDb(fftData, binWidth, above.range[0], above.range[1]) - above.marginDb;
  }

  update(fftData: Float32Array, binWidth: number, nowMs: number): OnsetResult {
    const [lo, hi] = binRange(fftData.length, binWidth, this.lowHz, this.highHz);
    const count = hi - lo + 1;
    if (count <= 0) return { onset: false, strength: 0 };
    if (this.history.length && this.history[0].length !== count) this.reset();

    const cur = this.history.length >= LOOKBACK ? this.history.shift()! : new Float32Array(count);
    for (let i = 0; i < count; i++) cur[i] = clampDb(fftData[lo + i]);

    let flux = 0;
    if (this.prevMax) {
      for (let i = 0; i < count; i++) {
        const rise = cur[i] - this.prevMax[i];
        if (rise > 0) flux += rise;
      }
      flux /= count;
    }
    this.history.push(cur);
    if (!this.prevMax) this.prevMax = new Float32Array(count);
    this.prevMax.fill(DB_FLOOR);
    for (const frame of this.history) {
      for (let i = 0; i < count; i++) if (frame[i] > this.prevMax[i]) this.prevMax[i] = frame[i];
    }
    this.frames++;

    const { minFluxDb, sensitivity, refractoryMs, gateDb } = this.opts;
    const threshold = Math.max(minFluxDb, this.fluxMean + sensitivity * Math.sqrt(Math.max(0, this.fluxVar)));

    let onset = false;
    let strength = 0;
    if (flux < threshold * 0.5) this.armed = true;
    if (this.armed
        && this.frames > LOOKBACK
        && nowMs >= this.refractoryUntil
        && flux > threshold
        && this.loudEnough(fftData, binWidth, gateDb)) {
      onset = true;
      strength = Math.min(1, flux / (threshold * 2));
      this.armed = false;
      this.refractoryUntil = nowMs + refractoryMs;
    }

    // The range's usual rise, over ~1 s at 60 fps. A hit feeds in capped
    // at the bar so a dense pattern doesn't lift the bar over itself.
    const sample = onset ? Math.min(flux, threshold) : flux;
    const a = 0.02;
    const diff = sample - this.fluxMean;
    this.fluxMean += a * diff;
    this.fluxVar = (1 - a) * (this.fluxVar + a * diff * diff);

    return { onset, strength };
  }
}
