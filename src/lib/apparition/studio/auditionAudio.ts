/**
 * The Studio's Audition bar: what drives the preview while you build.
 *
 * - Test beat: a silent four-on-the-floor groove at 120 BPM (kick on every
 *   beat, snare on two and four, eighth hi-hats, a bass line, a vocal phrase
 *   every two bars, a slow swell), so a graph can be tuned at 2 AM.
 * - Audio file: a dropped song, played and analysed here.
 * - Mic: the system input, analysed here (never played back).
 * - Audio Lab / Live input: the app's own live signals, as a layer hears them.
 *
 * The Kick, Snare and Drop pads add hits on top of any source.
 *
 * It answers the signal bus (../signals.ts `SignalInputs`) and gives the
 * render core's preview the same bands (`coreAudio`), so kernels reading
 * kick() and the audio bands follow the audition too.
 */
import { AppSignalInputs, readCommon, type SignalInputs } from '../signals';
import type { VisualAudioState } from '../../audio/visualAudio';

export type AuditionSource = 'beat' | 'file' | 'lab' | 'mic' | 'live';
export const AUDITION_SOURCES: Array<[AuditionSource, string]> = [
  ['beat', 'Test beat'], ['file', 'Audio file'], ['lab', 'Audio Lab'], ['mic', 'Mic'], ['live', 'Live input'],
];

const BPM = 120;
const BANDS = 28;

type Readings = {
  level: number; bass: number; mid: number; treble: number; high: number; sub: number; air: number; energy: number;
  kick: number; snare: number; hat: number; vocal: number; beatPhase: number; lfoBar: number;
  swell: number; surge: number; glide: number; centroid: number; musicRate: number;
};

const zero = (): Readings => ({ level: 0, bass: 0, mid: 0, treble: 0, high: 0, sub: 0, air: 0, energy: 0, kick: 0, snare: 0, hat: 0, vocal: 0, beatPhase: 0, lfoBar: 0, swell: 0, surge: 0, glide: 0, centroid: 0, musicRate: 1 });

export class AuditionEngine implements SignalInputs {
  source: AuditionSource = 'beat';
  playing = true;
  fileName = '';
  /** The bars the bar shows, 0..1. */
  readonly spectrum = new Float32Array(BANDS);
  readonly r: Readings = zero();
  private app = new AppSignalInputs();
  private readers = new Map<string, () => number>();
  private t0 = performance.now() / 1000;
  private now = 0;
  private beatCount = 0;
  private pad = { kick: -99, snare: -99, drop: -99 };
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private media: HTMLAudioElement | null = null;
  private stream: MediaStream | null = null;
  private bins: Float32Array<ArrayBuffer> | null = null;
  private prevBands = new Float32Array(4);
  private env = { kick: 0, snare: 0, hat: 0, swell: 0, glide: 0, hits: 0 };
  private lastKickAt = -1;
  private interval = 60 / BPM;
  private phaseAt = 0;
  params: Record<string, unknown> = {};

  /** Advance to this frame and read the source. */
  frame() {
    const now = performance.now() / 1000 - this.t0;
    const dt = Math.min(0.1, Math.max(0, now - this.now));
    this.now = now;
    const r = this.r;
    if (this.source === 'lab' || this.source === 'live') {
      this.app.frame(now, null, this.params);
      Object.assign(r, zero());
    } else if (this.source === 'beat') this.testBeat(now);
    else this.analyse(now, dt);
    if (!this.playing && this.source !== 'lab' && this.source !== 'live') Object.assign(r, { ...zero(), beatPhase: r.beatPhase, lfoBar: r.lfoBar });
    // The pads, on top.
    const k = Math.exp(-(now - this.pad.kick) * 9);
    const s = Math.exp(-(now - this.pad.snare) * 7);
    const drop = now - this.pad.drop < 2.4 ? Math.exp(-(now - this.pad.drop) * 0.9) : 0;
    r.kick = Math.max(r.kick, k, drop);
    r.snare = Math.max(r.snare, s);
    r.bass = Math.max(r.bass, 0.8 * k, drop);
    r.sub = Math.max(r.sub, 0.8 * k, drop);
    r.level = Math.max(r.level, 0.6 * Math.max(k, s), drop);
    r.energy = Math.max(r.energy, drop, 0.5 * k);
    r.surge = Math.max(r.surge, k, s, drop);
    r.swell = Math.max(r.swell, drop);
    r.air = Math.max(r.air, 0.7 * s, drop * 0.8);
    r.high = Math.max(r.high, 0.6 * s, drop * 0.7);
    r.treble = Math.max(r.treble, 0.6 * s, drop * 0.7);
    this.drawSpectrum();
  }

  private testBeat(now: number) {
    const r = this.r;
    const b = (now * BPM) / 60;
    const ph = b - Math.floor(b);
    const beat = Math.floor(b);
    this.beatCount = b;
    const kick = Math.exp(-ph * 9);
    const snare = beat % 2 === 1 ? Math.exp(-ph * 7) : 0;
    const p8 = b * 2 - Math.floor(b * 2);
    const hat = 0.7 * Math.exp(-p8 * 18);
    const phrase = (b % 8) / 8;
    const bass = 0.45 + 0.4 * Math.exp(-ph * 3) * (phrase < 0.5 ? 1 : 0.7);
    const vocal = b % 8 < 5.5 ? 0.5 + 0.4 * Math.abs(Math.sin(b * Math.PI * 0.75)) : 0.04;
    const swell = 0.5 + 0.4 * Math.sin((2 * Math.PI * b) / 32);
    Object.assign(r, {
      kick, snare, hat, vocal, bass, sub: 0.9 * kick, mid: 0.35 + 0.4 * vocal * 0.6, high: 0.25 + 0.5 * hat, treble: 0.25 + 0.5 * hat, air: 0.6 * hat,
      level: Math.min(1, 0.35 * bass + 0.35 * kick + 0.2 * vocal + 0.1 * hat), energy: 0.4 + 0.4 * swell,
      beatPhase: ph, lfoBar: (b % 4) / 4, swell, surge: Math.max(kick * 0.8, snare * 0.6), glide: (Math.floor(b) % 8) / 8 + ph / 8, centroid: 0.4 + 0.2 * hat, musicRate: 1 + 0.3 * swell,
    });
  }

  private analyse(now: number, dt: number) {
    const r = this.r;
    const a = this.analyser;
    if (!a || !this.bins) {
      Object.assign(r, zero());
      return;
    }
    a.getFloatFrequencyData(this.bins);
    const hz = (this.ctx?.sampleRate ?? 48000) / 2 / this.bins.length;
    const band = (lo: number, hi: number) => {
      let sum = 0, n = 0;
      for (let i = Math.max(1, Math.floor(lo / hz)); i <= Math.min(this.bins!.length - 1, Math.ceil(hi / hz)); i++) {
        sum += Math.pow(10, this.bins![i] / 20);
        n++;
      }
      return n ? Math.min(1, (sum / n) * 14) : 0;
    };
    const sub = band(30, 70), bass = band(40, 160), mid = band(300, 2500), high = band(3000, 9000), air = band(9000, 16000);
    const decay = (v: number, rate: number) => v * Math.exp(-dt * rate);
    const fluxK = Math.max(0, bass - this.prevBands[0]), fluxS = Math.max(0, mid - this.prevBands[1]), fluxH = Math.max(0, high - this.prevBands[2]);
    this.prevBands[0] = bass;
    this.prevBands[1] = mid;
    this.prevBands[2] = high;
    this.env.kick = Math.max(decay(this.env.kick, 9), Math.min(1, fluxK * 6));
    this.env.snare = Math.max(decay(this.env.snare, 7), Math.min(1, fluxS * 7));
    this.env.hat = Math.max(decay(this.env.hat, 16), Math.min(1, fluxH * 8));
    if (fluxK * 6 > 0.5) {
      // Tempo from kick spacing, held to a musical range.
      if (this.lastKickAt > 0) {
        const gap = now - this.lastKickAt;
        if (gap > 0.3 && gap < 1.2) this.interval = this.interval * 0.8 + gap * 0.2;
      }
      if (this.lastKickAt < 0 || now - this.lastKickAt > 0.25) {
        this.env.hits++;
        this.phaseAt = now;
      }
      this.lastKickAt = now;
    }
    const ph = Math.min(0.999, (now - this.phaseAt) / this.interval);
    this.beatCount = this.env.hits + ph;
    const level = Math.min(1, 0.5 * bass + 0.3 * mid + 0.2 * high);
    this.env.swell += (level - this.env.swell) * (1 - Math.exp(-dt / 2.5));
    this.env.glide += (((this.env.hits % 8) / 8) - this.env.glide) * (1 - Math.exp(-dt * 3));
    Object.assign(r, {
      sub, bass, mid, high, treble: high, air, level, energy: level, kick: this.env.kick, snare: this.env.snare, hat: this.env.hat,
      vocal: Math.min(1, mid * 1.2), beatPhase: ph, lfoBar: ((this.env.hits % 4) + ph) / 4, swell: this.env.swell,
      surge: Math.max(this.env.kick, this.env.snare * 0.7), glide: this.env.glide, centroid: high / Math.max(1e-3, bass + mid + high), musicRate: 1 + 0.4 * this.env.swell,
    });
  }

  private drawSpectrum() {
    const r = this.r;
    const a = this.analyser;
    if (a && this.bins && (this.source === 'file' || this.source === 'mic')) {
      for (let i = 0; i < BANDS; i++) {
        const k = Math.floor(Math.pow(i / BANDS, 2) * this.bins.length * 0.5) + 1;
        this.spectrum[i] = Math.min(1, Math.max(0, (this.bins[k] + 90) / 70));
      }
      return;
    }
    for (let i = 0; i < BANDS; i++) {
      const f = i / (BANDS - 1);
      const v = f < 0.15 ? Math.max(r.kick, r.bass * 0.8) : f < 0.5 ? r.mid * 0.7 + r.vocal * 0.3 : f < 0.8 ? r.high : r.air;
      this.spectrum[i] = Math.min(1, v * (0.75 + 0.25 * Math.sin(i * 1.7 + this.now * 3)));
    }
  }

  hit(which: 'kick' | 'snare' | 'drop') {
    this.pad[which] = performance.now() / 1000 - this.t0;
  }

  async useSource(source: AuditionSource, file?: File) {
    this.stop();
    this.source = source;
    this.playing = true;
    if (source === 'file' && file) {
      this.ctx = new AudioContext();
      this.media = new Audio(URL.createObjectURL(file));
      this.media.loop = true;
      this.fileName = file.name;
      const node = this.ctx.createMediaElementSource(this.media);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.6;
      node.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.bins = new Float32Array(this.analyser.frequencyBinCount);
      await this.media.play().catch(() => {});
    } else if (source === 'mic') {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.6;
      this.ctx.createMediaStreamSource(this.stream).connect(this.analyser);
      this.bins = new Float32Array(this.analyser.frequencyBinCount);
    }
  }

  setPlaying(on: boolean) {
    this.playing = on;
    if (this.media) void (on ? this.media.play().catch(() => {}) : this.media.pause());
  }

  stop() {
    this.media?.pause();
    if (this.media?.src) URL.revokeObjectURL(this.media.src);
    this.media = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.analyser = null;
    this.bins = null;
    this.fileName = '';
  }

  // ── SignalInputs ──
  time() {
    return this.now;
  }
  beats() {
    return this.source === 'lab' || this.source === 'live' ? this.app.beats() : this.beatCount;
  }
  param(key: string) {
    const v = Number(this.params[key]);
    return Number.isFinite(v) ? v : NaN;
  }
  read(source: string): number {
    if (this.source === 'lab' || this.source === 'live') return this.app.read(source);
    const r = this.r;
    if (source.startsWith('onset:')) {
      const k = source.slice(6);
      return k === 'kick' ? r.kick : k === 'snare' ? r.snare : k === 'hat' ? r.hat : k === 'bass' ? r.bass : k === 'vocal' ? r.vocal : NaN;
    }
    if (source.startsWith('motion:')) {
      const k = source.slice(7);
      return k === 'swell' ? r.swell : k === 'pulse' ? r.surge : k === 'glide' ? r.glide : k === 'energy' ? r.energy : k === 'rate' ? Math.min(1, Math.max(0, (r.musicRate - 0.5) / 1.5)) : NaN;
    }
    if (source.startsWith('cv:') || source.startsWith('sensor:') || source.startsWith('data:') || source.startsWith('pencil:') || source.startsWith('stem:')) {
      // Hardware and the Audio Lab come from the app even while a test beat plays.
      return this.app.read(source);
    }
    return readCommon(source, this, r as unknown as VisualAudioState, null, this.readers);
  }

  /** The bands the render core's preview hears ([level, bass, mid, treble], [high, beat, phase, bpm], [centroid, kick, snare, active]). */
  coreAudio(): number[][] | null {
    if (this.source === 'lab' || this.source === 'live') return null;
    const r = this.r;
    const bpm = 60 / (this.source === 'beat' ? 60 / BPM : this.interval);
    return [[r.level, r.bass, r.mid, r.treble], [r.high, Math.max(r.kick, r.surge), r.beatPhase, bpm], [r.centroid, r.kick, r.snare, this.playing ? 1 : 0]];
  }
}
