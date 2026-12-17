/**
 * Stem onsets: kick, snare and hat hits, and the bass and vocal presence, from
 * any stereo audio (a Link Audio channel from Live, a band input, the master
 * or the visuals' input), as five signals 0..1 that can drive visuals.
 *
 *   kick   40-120 Hz: a hit when the low band jumps, with little top
 *   snare  180-350 Hz body with 1.5-4 kHz crack: a hit when the crack jumps
 *          and is not mostly air (a hat)
 *   hat    6-14 kHz: a hit when the air band jumps and the crack does not
 *          lead it
 *   bass   45-200 Hz held: a smoothed level, not hits
 *   vocal  400 Hz-3.2 kHz presence: a smoothed level
 *
 * Hits are impulses that fall back over about 120 ms, so a visual flashes
 * cleanly on each one instead of jittering with the raw level. Bands are
 * two-pole filters, energy is read every hop (about 3 ms), and a hit is a
 * rise of the band's fast envelope over its slow one past a threshold that
 * adapts to the music, with a hold-off so a ringing kick counts once. Pure
 * and allocation-free per sample: it runs on the audio thread
 * (stemOnsetWorklet.ts) and in tests.
 */

export const ONSET_CLASSES = ['kick', 'snare', 'hat', 'bass', 'vocal'] as const;
export type OnsetClass = (typeof ONSET_CLASSES)[number];
/** Classes that fire hits (the others are levels). */
export const HIT_CLASSES: readonly OnsetClass[] = ['kick', 'snare', 'hat'];

/** A two-pole band-pass (RBJ, constant 0 dB peak). */
class BandPass {
  private b0 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  constructor(sr: number, lo: number, hi: number) {
    const f0 = Math.sqrt(lo * hi);
    const q = f0 / (hi - lo);
    const w = (2 * Math.PI * f0) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = Math.abs(y) < 1e-20 ? 0 : y;
    return this.y1;
  }
}

/** How many hops of history a band keeps to measure a rise against (about 36 ms at 3 ms hops). */
const HISTORY = 12;
/** dB over its background a band's attack must reach. */
const ABOVE_BACKGROUND_DB = 3;

/** One band's energy: a per-sample envelope read each hop, in dB, with a short history and a slow background. */
class Band {
  private filter: BandPass;
  private second: BandPass;
  private env = 0;
  private prev = 0;
  private readonly k: number;
  /** Samples per radian at the band's centre: the slope over this gives the quadrature part. */
  private readonly q: number;
  private hist: Float32Array;
  private at = 0;
  /** The envelope at the end of the last hop (mean square, and dB). */
  energy = 0;
  db = -120;
  /** The band's level over the last half second or so, in dB. */
  slow = -120;
  /** How far it rose over the lowest point of the last few tens of ms, in dB, and in energy. */
  rise = 0;
  delta = 0;
  /** Armed for a hit: it has fallen back since the last one. */
  armed = true;
  /** `history`: hops a rise is measured over; short for the lows, so a held bass beating against a kick's tail is not an attack. */
  constructor(sr: number, lo: number, hi: number, tau: number, history = HISTORY) {
    this.hist = new Float32Array(history).fill(-120);
    // Two in series: 24 dB per octave either side, so a kick's click stays out of the air band.
    this.filter = new BandPass(sr, lo, hi);
    this.second = new BandPass(sr, lo, hi);
    this.k = 1 - Math.exp(-1 / (tau * sr));
    this.q = sr / (2 * Math.PI * Math.sqrt(lo * hi));
  }
  add(x: number): void {
    const y = this.second.run(this.filter.run(x));
    // y² alone ripples at twice the frequency (a bass note would look like a string of attacks);
    // with the slope as its quadrature, a steady tone is a steady level.
    const d = (y - this.prev) * this.q;
    this.prev = y;
    this.env += (y * y + d * d - this.env) * this.k;
  }
  hop(slowK: number): void {
    if (this.env < 1e-14) this.env = 0;
    this.energy = this.env;
    this.db = 10 * Math.log10(this.env + 1e-12);
    let low = this.db;
    for (let i = 0; i < this.hist.length; i++) if (this.hist[i] < low) low = this.hist[i];
    this.rise = this.db - low;
    this.delta = Math.max(0, this.env - Math.pow(10, low / 10) + 1e-12);
    this.hist[this.at] = this.db;
    this.at = (this.at + 1) % this.hist.length;
    this.slow += (this.db - this.slow) * slowK;
  }
}

export interface OnsetSettings {
  /** dB a hit band must rise over its background. Default 9. */
  threshold?: number;
  /** Below this a band is silence, in dBFS (mean square). Default -50. */
  floor?: number;
}

export class StemOnsetDetector {
  readonly sr: number;
  readonly hop: number;
  private kick: Band;
  private body: Band;
  private crack: Band;
  private air: Band;
  private bassBand: Band;
  private voice: Band;
  private bands: Band[];
  private n = 0;
  private readonly slowK: number;
  private readonly levelK: number;
  private readonly fall: number;
  private readonly holdHops: number;
  private hold = new Int32Array(3);
  private threshold: number;
  private floor: number;
  /** Seconds of audio seen. */
  time = 0;
  /** The five signals now, 0..1, in ONSET_CLASSES order. */
  readonly values = new Float32Array(5);
  /** Hits so far per hit class (kick, snare, hat), for tests and meters. */
  readonly counts = new Int32Array(3);
  /** Called on each hit with its class index (0 kick, 1 snare, 2 hat), time in seconds and strength 0..1. */
  onHit: ((cls: number, time: number, strength: number) => void) | null = null;
  /** Hops left before a class's pending attack is judged (its neighbours' envelopes catch up), and when it began; -1 none. */
  private pending = new Int32Array([-1, -1, -1]);
  private pendingAt = new Float64Array(3);
  private pendingRise = new Float64Array(3);
  private bassLevel = 0;
  private voiceLevel = 0;

  constructor(sr: number, settings: OnsetSettings = {}) {
    this.sr = sr;
    this.hop = Math.max(64, Math.round(sr * 0.003));
    const hopS = this.hop / sr;
    this.slowK = 1 - Math.exp(-hopS / 0.25);
    this.levelK = 1 - Math.exp(-hopS / 0.08);
    this.fall = Math.exp(-hopS / 0.12);
    this.holdHops = Math.round(0.07 / hopS);
    this.threshold = settings.threshold ?? 9;
    this.floor = settings.floor ?? -50;
    // Envelope times: long enough to smooth a band's own cycles, short enough to see its attack.
    this.kick = new Band(sr, 40, 120, 0.012, 8);
    this.body = new Band(sr, 180, 350, 0.005);
    this.crack = new Band(sr, 1500, 4000, 0.003);
    this.air = new Band(sr, 6000, Math.min(14000, sr * 0.45), 0.002);
    this.bassBand = new Band(sr, 45, 200, 0.04);
    this.voice = new Band(sr, 400, 3200, 0.04);
    this.bands = [this.kick, this.body, this.crack, this.air, this.bassBand, this.voice];
  }

  setSettings(settings: OnsetSettings): void {
    if (settings.threshold !== undefined) this.threshold = settings.threshold;
    if (settings.floor !== undefined) this.floor = settings.floor;
  }

  /** Feed stereo (or mono: pass the same array twice) samples. */
  process(left: Float32Array, right: Float32Array, n = left.length): void {
    for (let i = 0; i < n; i++) {
      const x = (left[i] + right[i]) * 0.5;
      this.kick.add(x);
      this.body.add(x);
      this.crack.add(x);
      this.air.add(x);
      this.bassBand.add(x);
      this.voice.add(x);
      if (++this.n === this.hop) {
        this.n = 0;
        this.endHop();
      }
    }
  }

  private fire(cls: number, rise: number, time: number): void {
    if (this.hold[cls] > 0) return;
    this.hold[cls] = this.holdHops;
    const strength = Math.max(0.2, Math.min(1, (rise - this.threshold) / 18 + 0.4));
    this.values[cls] = Math.max(this.values[cls], strength);
    this.counts[cls] += 1;
    this.onHit?.(cls, time, strength);
  }

  /** An attack in a class's band: judged a few hops on, once the other bands show what the hit is. */
  private attack(cls: number, b: Band, waitHops: number): void {
    if (!this.edge(b, true) || this.pending[cls] >= 0) return;
    this.pending[cls] = waitHops;
    this.pendingAt[cls] = this.time;
    this.pendingRise[cls] = b.rise;
  }

  /** A band's hit: a rise past the threshold, above the floor, once per attack (it re-arms when the rise falls back). */
  private edge(b: Band, extra: boolean): boolean {
    // The low band rises less over a held bass line: it needs less.
    const t = b === this.kick ? this.threshold * 0.6 : this.threshold;
    if (b.rise < t * 0.4) b.armed = true;
    // And above the band's recent background: a held note beating against a ring-out dips and
    // comes back to where it was, a new hit stands out of it.
    if (!b.armed || b.rise < t || b.db < this.floor || b.db < b.slow + ABOVE_BACKGROUND_DB || !extra) return false;
    b.armed = false;
    return true;
  }

  private endHop(): void {
    for (let i = 0; i < this.bands.length; i++) this.bands[i].hop(this.slowK);
    this.time += this.hop / this.sr;
    for (let c = 0; c < 3; c++) {
      if (this.hold[c] > 0) this.hold[c] -= 1;
      this.values[c] *= this.fall;
    }
    // Each class by its own band's attack, told apart from the others by where the new energy is
    // a few ms later: a kick's is in the lows (more than in a snare body's band), a snare's is mid
    // crack over a body (a kick's click is broadband, so its air outweighs its crack), a hat's is
    // nearly all air.
    this.attack(0, this.kick, 4);
    this.attack(1, this.crack, 3);
    this.attack(2, this.air, 2);
    const k = this.kick.delta;
    const body = this.body.delta;
    const crack = this.crack.delta;
    const air = this.air.delta;
    for (let c = 0; c < 3; c++) {
      if (this.pending[c] < 0 || this.pending[c]-- > 0) continue;
      this.pending[c] = -1;
      const yes = c === 0 ? k > body : c === 1 ? crack > air * 0.5 && body > k * 0.5 : air > crack * 6;
      if (yes) this.fire(c, this.pendingRise[c], this.pendingAt[c]);
    }
    // Levels: -60..-10 dB onto 0..1, smoothed.
    const level = (db: number) => Math.max(0, Math.min(1, (db + 60) / 50));
    this.bassLevel += (level(this.bassBand.db) - this.bassLevel) * this.levelK;
    this.voiceLevel += (level(this.voice.db) - this.voiceLevel) * this.levelK;
    this.values[3] = this.bassLevel;
    this.values[4] = this.voiceLevel;
  }
}

/** Precision and recall of detected hit times against the true ones, within `tolerance` seconds. */
export function scoreHits(detected: readonly number[], truth: readonly number[], tolerance = 0.03): { precision: number; recall: number; matched: number } {
  const used = new Uint8Array(truth.length);
  let matched = 0;
  for (const d of detected) {
    let best = -1;
    let bestErr = tolerance;
    for (let i = 0; i < truth.length; i++) {
      if (used[i]) continue;
      const err = Math.abs(truth[i] - d);
      if (err <= bestErr) {
        best = i;
        bestErr = err;
      }
    }
    if (best >= 0) {
      used[best] = 1;
      matched += 1;
    }
  }
  return {
    precision: detected.length ? matched / detected.length : truth.length ? 0 : 1,
    recall: truth.length ? matched / truth.length : 1,
    matched,
  };
}
