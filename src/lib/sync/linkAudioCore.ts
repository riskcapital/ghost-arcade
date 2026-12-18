/**
 * The parts of Link Audio that need no audio context or main process:
 * resampling a stream that arrives in chunks, a jitter buffer that plays it
 * out a little late but steadily, and the beat arithmetic.
 */

/**
 * Linear resampling of interleaved stereo that arrives in chunks: the
 * position between chunks is kept, so chunk edges leave no clicks or gaps.
 */
export class StereoResampler {
  /** The last input frame, for interpolating across the chunk edge. */
  private lastL = 0;
  private lastR = 0;
  /** Where the next output frame falls, in input frames from the last frame of the previous chunk. */
  private pos = 0;
  private primed = false;
  /** Input consumed per output frame over the nominal rate ratio: just above 1 drains a buffer
   *  that is filling (the sender's clock runs a little fast), just below fills one that drains. */
  private drift = 1;

  constructor(public fromRate: number, public toRate: number) {}

  /** Follow a sender whose clock is a hair off ours, without restarting the stream (no click). */
  setDrift(drift: number): void {
    this.drift = Math.max(0.99, Math.min(1.01, drift));
  }

  /** Change the rates (the sender changed its rate); the stream position starts over. */
  setRates(fromRate: number, toRate: number): void {
    if (fromRate === this.fromRate && toRate === this.toRate) return;
    this.fromRate = fromRate;
    this.toRate = toRate;
    this.pos = 0;
  }

  /** Resample one chunk; returns interleaved stereo at `toRate`. */
  push(input: Float32Array): Float32Array {
    const frames = Math.floor(input.length / 2);
    if (!frames) return new Float32Array(0);
    if (this.fromRate === this.toRate && this.drift === 1) {
      this.lastL = input[(frames - 1) * 2];
      this.lastR = input[(frames - 1) * 2 + 1];
      this.primed = true;
      // The next chunk that is resampled (drift came back) starts on its first frame.
      this.pos = 1;
      return input.slice(0, frames * 2);
    }
    const step = (this.fromRate / this.toRate) * this.drift;
    if (!this.primed) {
      // The very first frame: start on it rather than on silence before it.
      this.lastL = input[0];
      this.lastR = input[1];
      this.primed = true;
      this.pos = 1;
    }
    // Frame index -1 is the previous chunk's last frame; 0..frames-1 this chunk's.
    const at = (i: number, ch: number) => (i < 0 ? (ch ? this.lastR : this.lastL) : input[i * 2 + ch]);
    // Sized once (a frame to spare for rounding): no growing array on the audio path.
    let p = this.pos - 1;
    const out = new Float32Array((Math.max(0, Math.floor((frames - 1 - p) / step)) + 2) * 2);
    let n = 0;
    while (p <= frames - 1) {
      const i = Math.floor(p);
      const frac = p - i;
      const j = Math.min(i + 1, frames - 1);
      out[n++] = at(i, 0) + (at(j, 0) - at(i, 0)) * frac;
      out[n++] = at(i, 1) + (at(j, 1) - at(i, 1)) * frac;
      p += step;
    }
    this.pos = p - (frames - 1);
    this.lastL = input[(frames - 1) * 2];
    this.lastR = input[(frames - 1) * 2 + 1];
    return n === out.length ? out : out.subarray(0, n);
  }
}

/** The most a player holds for a wait of `target` frames: 250 ms, or room for four more 20 ms underrun steps above it. */
export function jitterLimitFor(target: number, sampleRate: number): number {
  return Math.max(Math.round(sampleRate * 0.25), Math.round(target) + Math.round(sampleRate * 0.08));
}

/**
 * A ring that is written in chunks from the network and read in fixed
 * blocks by the audio thread. It starts playing once `target` frames wait,
 * plays silence on an underrun and waits for `target` again, and drops the
 * oldest audio when more than `limit` frames wait (the reader fell behind).
 */
export class JitterBuffer {
  private data: Float32Array;
  private readAt = 0;
  private writeAt = 0;
  private playing = false;
  underruns = 0;
  dropped = 0;
  /** Frames skipped to bring the wait back down to the target (latency that had built up). */
  trimmed = 0;

  /** Frames of fade-in still to apply: after a start, an underrun or a trim the audio comes in over a few ms, not with a click. */
  private ramp = 0;
  /** The fade-in's length in frames (about 4 ms). */
  rampFrames = 192;

  constructor(private capacity: number, public target: number, public limit = capacity) {
    this.data = new Float32Array(capacity * 2);
  }

  get waiting(): number {
    return this.writeAt - this.readAt;
  }

  write(interleaved: Float32Array): void {
    const frames = Math.floor(interleaved.length / 2);
    for (let f = 0; f < frames; f++) {
      const at = ((this.writeAt + f) % this.capacity) * 2;
      this.data[at] = interleaved[f * 2];
      this.data[at + 1] = interleaved[f * 2 + 1];
    }
    this.writeAt += frames;
    const over = this.waiting - Math.min(this.limit, this.capacity);
    if (over > 0) {
      this.readAt += over;
      this.dropped += over;
    }
  }

  /**
   * Skip the oldest audio so `frames` wait: latency that built up behind a
   * stall (a busy main thread delivering several reads at once) is let go
   * instead of being carried for the rest of the set.
   */
  trimTo(frames: number): number {
    const over = this.waiting - Math.max(0, Math.round(frames));
    if (over <= 0) return 0;
    this.readAt += over;
    this.trimmed += over;
    this.ramp = this.rampFrames;
    return over;
  }

  /** Fill `left` and `right` (one block); returns whether real audio played. */
  read(left: Float32Array, right: Float32Array): boolean {
    const frames = left.length;
    if (!this.playing && this.waiting >= this.target) {
      this.playing = true;
      this.ramp = this.rampFrames;
    }
    if (!this.playing || this.waiting < frames) {
      if (this.playing) {
        this.playing = false;
        this.underruns += 1;
      }
      left.fill(0);
      right.fill(0);
      return false;
    }
    for (let f = 0; f < frames; f++) {
      const at = ((this.readAt + f) % this.capacity) * 2;
      left[f] = this.data[at];
      right[f] = this.data[at + 1];
    }
    if (this.ramp > 0) {
      const total = Math.max(1, this.rampFrames);
      for (let f = 0; f < frames && this.ramp > 0; f++, this.ramp--) {
        const g = 1 - this.ramp / total;
        left[f] *= g;
        right[f] *= g;
      }
    }
    this.readAt += frames;
    return true;
  }
}

/** One report from the player, about every 170 ms. */
export interface JitterReport {
  /** Frames waiting in the buffer now. */
  waiting: number;
  /** Underruns so far (a running count). */
  underruns: number;
}

/**
 * How much the player keeps waiting, adapted to the network and the main
 * thread: an underrun raises the target a step (up to `max`), and a long
 * clean run lowers it again toward `base`. When more than two steps over the
 * target have waited for a couple of seconds, it asks for a trim back to a
 * step over the target, so a UI stall never leaves the audio late for good. Pure: the
 * worklet and the main thread only carry its numbers.
 */
export class JitterController {
  target: number;
  private lastUnderruns = 0;
  private cleanReports = 0;
  private overReports = 0;

  constructor(
    readonly base: number,
    readonly max: number,
    /** Frames added per underrun. */
    readonly step: number,
    /** Clean reports in a row before the target comes down a step. */
    readonly settleReports = 60,
    /** Reports in a row over target + 2 steps before a trim (about two seconds). */
    readonly trimReports = 12,
  ) {
    this.target = base;
  }

  /**
   * How fast to consume the stream so the wait holds at the target when the
   * sender's clock and ours differ by a few hundred ppm: up to ±0.2% (a few
   * cents of pitch, inaudible), proportional to how far off the wait is.
   */
  drift(waiting: number): number {
    const err = (waiting - this.target) / Math.max(1, this.target);
    return 1 + Math.max(-0.002, Math.min(0.002, err * 0.002));
  }

  /** Read one report; returns a new target and/or a trim to ask the player for. */
  update(r: JitterReport): { target?: number; trimTo?: number } {
    const out: { target?: number; trimTo?: number } = {};
    if (r.underruns > this.lastUnderruns) {
      this.lastUnderruns = r.underruns;
      this.cleanReports = 0;
      this.overReports = 0;
      const next = Math.min(this.max, this.target + this.step);
      if (next !== this.target) out.target = this.target = next;
      return out;
    }
    this.lastUnderruns = r.underruns;
    if (++this.cleanReports >= this.settleReports && this.target > this.base) {
      this.cleanReports = 0;
      out.target = this.target = Math.max(this.base, this.target - this.step);
    }
    if (r.waiting > this.target + 2 * this.step) {
      if (++this.overReports >= this.trimReports) {
        this.overReports = 0;
        // Back to a step over the target, not all the way: a little slack for the next stall.
        out.trimTo = this.target + this.step;
      }
    } else this.overReports = 0;
    return out;
  }
}

/** The beat `frames` frames after a stamp of `beat`, at `tempo` and `sampleRate`. */
export function beatAfter(beat: number, frames: number, sampleRate: number, tempo: number): number {
  return beat + (frames / sampleRate) * (tempo / 60);
}

/** Peak of interleaved stereo, 0..1, for a level meter. */
export function peakOf(interleaved: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < interleaved.length; i++) {
    const v = Math.abs(interleaved[i]);
    if (v > peak) peak = v;
  }
  return Math.min(1, peak);
}

/** A Link Audio channel as the session lists it. */
export interface LinkAudioChannel {
  id: string;
  name: string;
  peerId: string;
  peerName: string;
}

export function sanitizeChannels(raw: unknown): LinkAudioChannel[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c) => {
    if (!c || typeof c !== 'object') return [];
    const r = c as Record<string, unknown>;
    if (typeof r.id !== 'string' || !/^[0-9a-f]{16}$/.test(r.id)) return [];
    return [{ id: r.id, name: String(r.name ?? ''), peerId: String(r.peerId ?? ''), peerName: String(r.peerName ?? '') }];
  });
}

/** A channel's label: "Live · Master". */
export function channelLabel(c: LinkAudioChannel): string {
  return c.peerName ? `${c.peerName} · ${c.name || 'Audio'}` : c.name || 'Audio';
}
