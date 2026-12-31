/**
 * Kick, snare and beat hits from real-shaped audio.
 *
 * The bug: over a finished track (a held bass note, pads, hats under the
 * drums) the kick, snare and beat never fired, at any input level, so the
 * Kick / Snare modulation sources, the beat-driven LFO tempo and every
 * shader or page reading `kick` / `snare` / `beat` sat still. These tests
 * render drum patterns to PCM, run them through an AnalyserNode stand-in
 * (Blackman window, 0.8 smoothing for the main analyser, none for the onset
 * tap) and feed the frames through the real AudioAnalyzer.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { AudioAnalyzer } from './analyzer';
import { OfflineFileAudioAnalyzer } from './offlineFileAudio';
import { SpectralFluxOnset } from './onsetDetector';
import { audioStore } from '../stores/audio';
import { getVisualAudioSnapshot, pumpVisualAudio, setVisualAudioManualTime } from './visualAudio';
import {
  analyserFrames, hitsFound, renderPattern, SAMPLE_RATE, type DrumPattern,
} from './testing/syntheticDrums';

interface Detected {
  kicks: number[];
  snares: number[];
  beats: number[];
  bpm: number;
}

/** What the live analyser reports for a pattern. `onsetTap: false` is the
 *  old wiring, with only the smoothed spectrum. */
function detect(pattern: DrumPattern, onsetTap = true): Detected {
  const r = renderPattern(pattern);
  const smoothed = analyserFrames(r.samples, 60, 0.8);
  const raw = onsetTap ? analyserFrames(r.samples, 60, 0) : null;
  const analyzer = new AudioAnalyzer();
  const out: Detected = { kicks: [], snares: [], beats: [], bpm: 0 };
  smoothed.forEach((f, i) => {
    const a = analyzer.analyzeBuffers(f.fft, f.waveform, SAMPLE_RATE, f.nowMs, raw?.[i].fft);
    if (a.kickSnare.isKick) out.kicks.push(f.nowMs);
    if (a.kickSnare.isSnare) out.snares.push(f.nowMs);
    if (a.beat.isBeat) out.beats.push(f.nowMs);
    out.bpm = a.bpm;
  });
  return out;
}

/** Hits after the first second (the detectors learn the track first). */
function expected(pattern: DrumPattern) {
  const r = renderPattern(pattern);
  return {
    kicks: r.kickTimesMs.filter((t) => t > 1000),
    snares: r.snareTimesMs.filter((t) => t > 1000),
  };
}

function falseHits(expectedMs: number[], detectedMs: number[]): number {
  return detectedMs.filter((d) => d > 1000 && !expectedMs.some((t) => d >= t - 10 && d <= t + 120)).length;
}

const FULL_MIX: DrumPattern = { bpm: 128, seconds: 12, kick: true, snare: true, bed: true };

describe('kick, snare and beat over a full mix', () => {
  // 0.5 is a normal level; 0.03 is -30 dB, a quiet loopback input.
  for (const gain of [0.5, 0.1, 0.03]) {
    it(`finds the hits at gain ${gain}`, () => {
      const pattern = { ...FULL_MIX, gain };
      const want = expected(pattern);
      const got = detect(pattern);
      // The bed holds a loud bass note right where the kick sits, so a
      // couple of kicks can hide in it; none may be made up.
      expect(hitsFound(want.kicks, got.kicks)).toBeGreaterThanOrEqual(Math.floor(want.kicks.length * 0.9));
      expect(hitsFound(want.snares, got.snares)).toBe(want.snares.length);
      expect(hitsFound(want.kicks, got.beats)).toBeGreaterThanOrEqual(Math.floor(want.kicks.length * 0.9));
      expect(falseHits(want.kicks, got.kicks)).toBeLessThanOrEqual(1);
      expect(falseHits(want.snares, got.snares)).toBeLessThanOrEqual(1);
      expect(falseHits(want.kicks, got.beats)).toBeLessThanOrEqual(1);
      expect(got.bpm).toBeGreaterThan(126);
      expect(got.bpm).toBeLessThan(130);
    });
  }

  it('the same hits from the smoothed spectrum alone fire far less (why the tap exists)', () => {
    const want = expected(FULL_MIX);
    const tap = detect({ ...FULL_MIX, gain: 0.5 }, true);
    const noTap = detect({ ...FULL_MIX, gain: 0.5 }, false);
    expect(hitsFound(want.kicks, noTap.kicks)).toBeLessThan(hitsFound(want.kicks, tap.kicks));
  });
});

describe('hits that are not there', () => {
  it('a snare alone mostly does not read as a kick', () => {
    const pattern: DrumPattern = { bpm: 128, seconds: 12, snare: true, gain: 0.5 };
    const want = expected(pattern);
    const got = detect(pattern);
    expect(hitsFound(want.snares, got.snares)).toBe(want.snares.length);
    expect(got.kicks.filter((t) => t > 1000).length).toBeLessThanOrEqual(Math.ceil(want.snares.length * 0.25));
  });

  it('a held bass, pad and hats with no drums fire no kick and no snare', () => {
    const got = detect({ bpm: 128, seconds: 10, bed: true, gain: 0.5 });
    expect(got.kicks.filter((t) => t > 1000)).toEqual([]);
    expect(got.snares.filter((t) => t > 1000)).toEqual([]);
  });

  it('digital silence fires nothing and a steady hiss next to nothing', () => {
    const analyzer = new AudioAnalyzer();
    const bins = 1024;
    const wave = new Float32Array(bins);
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0xffffffff);
    // An unsmoothed spectrum of white noise: each bin's power is
    // exponentially distributed, so it flickers by several dB a frame.
    const hissDb = () => -70 + 10 * Math.log10(-Math.log(Math.max(1e-9, rnd())));
    let silentHits = 0;
    let hissHits = 0;
    for (let i = 0; i < 1500; i++) {
      const silent = i < 300;
      const fft = new Float32Array(bins).map(() => (silent ? -Infinity : hissDb()));
      const a = analyzer.analyzeBuffers(fft, wave, SAMPLE_RATE, i * 16.7, fft);
      const hit = a.kickSnare.isKick || a.kickSnare.isSnare || a.beat.isBeat;
      if (silent && hit) silentHits++;
      // The hiss starting at frame 300 is a real onset; then ~20 s of hiss.
      if (i > 305 && hit) hissHits++;
    }
    expect(silentHits).toBe(0);
    expect(hissHits).toBeLessThanOrEqual(4);
  });
});

describe('SpectralFluxOnset', () => {
  it('fires once per attack, however many frames the attack spreads over', () => {
    const d = new SpectralFluxOnset(35, 100, { refractoryMs: 0 });
    const binWidth = SAMPLE_RATE / 2 / 1024;
    const level = (db: number) => new Float32Array(1024).fill(db);
    let hits = 0;
    let t = 0;
    for (let i = 0; i < 60; i++, t += 16.7) d.update(level(-60), binWidth, t);
    for (const db of [-50, -42, -38]) if (d.update(level(db), binWidth, (t += 16.7)).onset) hits++;
    expect(hits).toBe(1);
  });
});

describe('offline render (render to video)', () => {
  it('finds the kicks and snares in decoded audio', () => {
    const r = renderPattern({ ...FULL_MIX, gain: 0.5 });
    const offline = new OfflineFileAudioAnalyzer(r.samples, SAMPLE_RATE);
    const kicks: number[] = [];
    const snares: number[] = [];
    for (let t = 0; t < FULL_MIX.seconds; t += 1 / 60) {
      const a = offline.frameAt(t);
      if (a.kickSnare.isKick) kicks.push(t * 1000);
      if (a.kickSnare.isSnare) snares.push(t * 1000);
    }
    const want = expected(FULL_MIX);
    expect(hitsFound(want.kicks, kicks)).toBeGreaterThanOrEqual(Math.floor(want.kicks.length * 0.85));
    expect(hitsFound(want.snares, snares)).toBe(want.snares.length);
  });
});

describe('into the Kick / Snare modulation sources', () => {
  afterEach(() => setVisualAudioManualTime(null));

  it('the visual-audio kick and snare move on a full mix', () => {
    const r = renderPattern({ ...FULL_MIX, gain: 0.1 });
    const smoothed = analyserFrames(r.samples, 60, 0.8);
    const raw = analyserFrames(r.samples, 60, 0);
    const analyzer = new AudioAnalyzer();
    setVisualAudioManualTime(0);
    let kickPeak = 0;
    let snarePeak = 0;
    smoothed.forEach((f, i) => {
      const a = analyzer.analyzeBuffers(f.fft, f.waveform, SAMPLE_RATE, f.nowMs, raw[i].fft);
      audioStore.injectBroadcastedFrame({ ...a, isActive: true, fft: a.fftData, waveform: a.waveformData });
      pumpVisualAudio(f.nowMs / 1000);
      const v = getVisualAudioSnapshot();
      if (f.nowMs > 1000) {
        kickPeak = Math.max(kickPeak, v.kick);
        snarePeak = Math.max(snarePeak, v.snare);
      }
    });
    expect(kickPeak).toBeGreaterThan(0.5);
    expect(snarePeak).toBeGreaterThan(0.5);
  });
});
