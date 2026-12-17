/**
 * Link Audio on the audio thread.
 *
 * ghost-link-audio-player: plays a Link Audio channel received from the
 * session (chunks posted from the main thread, already at this context's
 * rate) through a jitter buffer.
 *
 * ghost-link-audio-capture: hears its input and posts it in blocks of about
 * 10 ms, with the context frame of each block's first sample, to be sent to
 * the session.
 */

import { JitterBuffer, jitterLimitFor } from './linkAudioCore';

declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class LinkAudioPlayer extends AudioWorkletProcessor {
  // Up to two seconds held; start once 40 ms wait; drop beyond 250 ms.
  private buffer = new JitterBuffer(sampleRate * 2, Math.round(sampleRate * 0.04), Math.round(sampleRate * 0.25));
  private on = true;
  private blocks = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ samples?: Float32Array; target?: number; trimTo?: number; stop?: boolean }>) => {
      if (e.data?.stop) this.on = false;
      if (typeof e.data?.target === 'number') {
        this.buffer.target = Math.max(128, Math.round(e.data.target));
        // Room above a raised wait for four more underrun steps (20 ms each), so the limit never eats it.
        this.buffer.limit = jitterLimitFor(this.buffer.target, sampleRate);
      }
      if (typeof e.data?.trimTo === 'number') this.buffer.trimTo(e.data.trimTo);
      if (e.data?.samples instanceof Float32Array) this.buffer.write(e.data.samples);
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (out?.length) this.buffer.read(out[0], out[1] ?? out[0]);
    if (++this.blocks % 64 === 0) {
      this.port.postMessage({ waiting: this.buffer.waiting, underruns: this.buffer.underruns, dropped: this.buffer.dropped, trimmed: this.buffer.trimmed });
    }
    return this.on;
  }
}

const CAPTURE_FRAMES = 512;

class LinkAudioCapture extends AudioWorkletProcessor {
  private block = new Float32Array(CAPTURE_FRAMES * 2);
  private fill = 0;
  private firstFrame = 0;
  private on = true;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ stop?: boolean }>) => {
      if (e.data?.stop) this.on = false;
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const left = input?.[0];
    const right = input?.[1] ?? left;
    const frames = left?.length ?? 128;
    for (let f = 0; f < frames; f++) {
      if (this.fill === 0) this.firstFrame = currentFrame + f;
      this.block[this.fill * 2] = left ? left[f] : 0;
      this.block[this.fill * 2 + 1] = right ? right[f] : 0;
      if (++this.fill === CAPTURE_FRAMES) {
        this.port.postMessage({ samples: this.block.slice(), frame: this.firstFrame });
        this.fill = 0;
      }
    }
    return this.on;
  }
}

registerProcessor('ghost-link-audio-player', LinkAudioPlayer);
registerProcessor('ghost-link-audio-capture', LinkAudioCapture);
