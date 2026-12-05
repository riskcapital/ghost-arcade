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

  constructor(public fromRate: number, public toRate: number) {}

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
    if (this.fromRate === this.toRate) {
      this.lastL = input[(frames - 1) * 2];
      this.lastR = input[(frames - 1) * 2 + 1];
      this.primed = true;
      return input.slice(0, frames * 2);
    }
    const step = this.fromRate / this.toRate;
    if (!this.primed) {
      // The very first frame: start on it rather than on silence before it.
      this.lastL = input[0];
      this.lastR = input[1];
      this.primed = true;
      this.pos = 1;
    }
    // Frame index -1 is the previous chunk's last frame; 0..frames-1 this chunk's.
    const at = (i: number, ch: number) => (i < 0 ? (ch ? this.lastR : this.lastL) : input[i * 2 + ch]);
    const out: number[] = [];
    let p = this.pos - 1;
    while (p <= frames - 1) {
      const i = Math.floor(p);
      const frac = p - i;
      const j = Math.min(i + 1, frames - 1);
      out.push(at(i, 0) + (at(j, 0) - at(i, 0)) * frac, at(i, 1) + (at(j, 1) - at(i, 1)) * frac);
      p += step;
    }
    this.pos = p - (frames - 1);
    this.lastL = input[(frames - 1) * 2];
    this.lastR = input[(frames - 1) * 2 + 1];
    return Float32Array.from(out);
  }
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

  /** Fill `left` and `right` (one block); returns whether real audio played. */
  read(left: Float32Array, right: Float32Array): boolean {
    const frames = left.length;
    if (!this.playing && this.waiting >= this.target) this.playing = true;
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
    this.readAt += frames;
    return true;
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
