/**
 * "Calibrate against Live": find the Link output trim that makes Ghost
 * Arcade's sound land with Live's (or any Link app's), measured instead of
 * set by ear.
 *
 * Two passes through the same input (a mic near the speakers, or a
 * loopback driver that hears both apps):
 *   1. Ghost Arcade clicks on the session's beats, played early by its
 *      device latency and the current trim, the way its loops are.
 *   2. Live clicks on the same beats (its metronome, with Link on).
 * Each pass finds how late the clicks are heard against the session's
 * beats. The input's own delay is in both and cancels: the difference is
 * how much later Live sounds than Ghost Arcade. The trim moves by that much
 * (the trim plays Ghost Arcade earlier, so Live heard later means less).
 */

import { get } from 'svelte/store';
import { abletonLink, clampLinkOffset } from './abletonLink';

// ── The arithmetic (pure) ───────────────────────────────────────────────

/**
 * Click onsets in mono audio, as frame indices: where the short-window
 * energy jumps well above the recent floor, at most one per `refractory`
 * seconds.
 */
export function detectOnsets(samples: Float32Array, sampleRate: number, opts: { refractory?: number; ratio?: number; floor?: number } = {}): number[] {
  const refractory = Math.round((opts.refractory ?? 0.15) * sampleRate);
  const ratio = opts.ratio ?? 6;
  const floor = opts.floor ?? 1e-4;
  const win = Math.max(8, Math.round(sampleRate * 0.001));
  const onsets: number[] = [];
  let background = floor;
  let last = -Infinity;
  for (let start = 0; start + win <= samples.length; start += win) {
    let energy = 0;
    for (let i = start; i < start + win; i++) energy += samples[i] * samples[i];
    energy /= win;
    if (energy > Math.max(floor, background * ratio) && start - last >= refractory) {
      // The first sample in the window that rises past half the window's peak.
      let peak = 0;
      for (let i = start; i < start + win; i++) peak = Math.max(peak, Math.abs(samples[i]));
      let at = start;
      while (at < start + win && Math.abs(samples[at]) < peak * 0.5) at++;
      onsets.push(at);
      last = start;
    }
    // The floor follows quiet quickly and loud slowly.
    background = energy < background ? background * 0.7 + energy * 0.3 : background * 0.995 + energy * 0.005;
  }
  return onsets;
}

/** How far each onset is from its nearest beat, in ms: (-half a beat, half a beat]. */
export function beatOffsetsMs(onsetBeats: number[], tempo: number): number[] {
  const beatMs = 60000 / tempo;
  return onsetBeats.map((b) => {
    let frac = b - Math.round(b);
    if (frac <= -0.5) frac += 1;
    return frac * beatMs;
  });
}

export interface PassResult {
  /** Median lateness of the clicks against the session's beats (ms, positive = late). */
  offsetMs: number;
  /** Median distance from that median (ms): how steady the clicks were. */
  spreadMs: number;
  /** Clicks heard. */
  count: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * One pass's result from the offsets of its clicks, or null when too few
 * were heard or they wander too much to trust (more than `maxSpreadMs`).
 * Offsets are taken around their own median first, so a pass whose clicks
 * sit near half a beat off is not split in two by the wrap.
 */
export function summarizePass(offsetsMs: number[], tempo: number, opts: { minCount?: number; maxSpreadMs?: number } = {}): PassResult | null {
  const minCount = opts.minCount ?? 4;
  if (offsetsMs.length < minCount) return null;
  const beatMs = 60000 / tempo;
  // Unwrap around a first guess so values near ±half a beat stay together.
  const guess = median(offsetsMs);
  const unwrapped = offsetsMs.map((o) => {
    let d = o - guess;
    d -= Math.round(d / beatMs) * beatMs;
    return guess + d;
  });
  const offsetMs = median(unwrapped);
  const spreadMs = median(unwrapped.map((o) => Math.abs(o - offsetMs)));
  if (spreadMs > (opts.maxSpreadMs ?? 8)) return null;
  return { offsetMs, spreadMs, count: offsetsMs.length };
}

/**
 * The trim that lines Ghost Arcade up with Live: Live heard `live - ga` ms
 * later than Ghost Arcade means Ghost Arcade should play that much later,
 * which is that much less trim.
 */
export function suggestTrim(currentTrimMs: number, ga: PassResult, live: PassResult, tempo: number): number {
  const beatMs = 60000 / tempo;
  let diff = live.offsetMs - ga.offsetMs;
  // Never more than half a beat either way (a whole beat off is the same beat).
  diff -= Math.round(diff / beatMs) * beatMs;
  return clampLinkOffset(currentTrimMs - diff);
}

// ── Running a pass (needs an audio input and Link with a poll) ─────────

export type PassKind = 'ga' | 'live';

/** Seconds of the device's latency and the trim that Ghost Arcade plays early, as its loops do. */
function leadSeconds(ctx: AudioContext, trimMs: number): number {
  const part = (x: number | undefined) => (Number.isFinite(x) && (x as number) > 0 ? (x as number) : 0);
  return part(ctx.baseLatency) + part((ctx as AudioContext & { outputLatency?: number }).outputLatency) + trimMs / 1000;
}

function click(ctx: AudioContext, at: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = 1760;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.8, at + 0.001);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.03);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + 0.04);
}

/**
 * Listen for `seconds` and measure one pass. For 'ga' Ghost Arcade clicks on
 * the session's beats meanwhile; for 'live' it stays quiet and Live's
 * metronome must be playing. Rejects without Link, without peers, or without
 * the input.
 */
export async function runCalibrationPass(kind: PassKind, opts: { deviceId?: string | null; seconds?: number; signal?: AbortSignal } = {}): Promise<PassResult | null> {
  const link = get(abletonLink);
  if (!link.enabled) throw new Error('Turn Ableton Link on first');
  if (kind === 'live' && link.peers < 1) throw new Error('Live is not in the Link session');
  const seconds = opts.seconds ?? 6;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(opts.deviceId ? { deviceId: { exact: opts.deviceId } } : {}) },
  });
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  try {
    if (ctx.state === 'suspended') await ctx.resume();
    const { default: url } = await import('./linkAudioWorklet.ts?worker&url');
    await ctx.audioWorklet.addModule(url);
    const capture = new AudioWorkletNode(ctx, 'ghost-link-audio-capture', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
    const source = ctx.createMediaStreamSource(stream);
    source.connect(capture);
    // Frames heard, by context frame, and where the context's clock is against performance.now().
    const blocks: { frame: number; samples: Float32Array }[] = [];
    capture.port.onmessage = (e: MessageEvent<{ samples: Float32Array; frame: number }>) => blocks.push(e.data);
    const perfAt = (contextSeconds: number) => {
      const stamp = ctx.getOutputTimestamp();
      return (stamp.performanceTime ?? performance.now()) + (contextSeconds - (stamp.contextTime ?? ctx.currentTime)) * 1000;
    };
    if (kind === 'ga') {
      // Clicks on every session beat for the pass, played early by the lead.
      const lead = leadSeconds(ctx, link.offsetMs);
      const startBeat = Math.ceil((abletonLink.beatAt(performance.now() + 300) ?? 0));
      const beats = Math.floor((seconds - 0.5) * (link.tempo / 60));
      for (let b = 0; b < beats; b++) {
        const ms = abletonLink.perfAtBeat(startBeat + b);
        if (ms === null) break;
        const stamp = ctx.getOutputTimestamp();
        const at = (stamp.contextTime ?? ctx.currentTime) + (ms - (stamp.performanceTime ?? performance.now())) / 1000 - lead;
        if (at > ctx.currentTime) click(ctx, at);
      }
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, seconds * 1000);
      opts.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('Stopped')); });
    });
    capture.port.postMessage({ stop: true });
    source.disconnect();
    // Mono, in order, with the context frame of the first sample.
    blocks.sort((a, b) => a.frame - b.frame);
    if (!blocks.length) return null;
    const first = blocks[0].frame;
    const total = blocks[blocks.length - 1].frame + blocks[blocks.length - 1].samples.length / 2 - first;
    const mono = new Float32Array(total);
    for (const b of blocks) {
      for (let f = 0; f < b.samples.length / 2; f++) mono[b.frame - first + f] = (b.samples[f * 2] + b.samples[f * 2 + 1]) / 2;
    }
    const onsetBeats = detectOnsets(mono, ctx.sampleRate)
      .map((frame) => abletonLink.beatAt(perfAt((first + frame) / ctx.sampleRate)))
      .filter((b): b is number => b !== null);
    return summarizePass(beatOffsetsMs(onsetBeats, get(abletonLink).tempo), get(abletonLink).tempo);
  } finally {
    for (const track of stream.getTracks()) track.stop();
    void ctx.close().catch(() => {});
  }
}
