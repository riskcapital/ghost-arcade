/**
 * The stem onset detector on the audio thread (stemOnsets.ts): hears its
 * input and posts the five signals about a hundred times a second.
 */
import { StemOnsetDetector } from './stemOnsets';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const POST_BLOCKS = 4;

class StemOnsetProcessor extends AudioWorkletProcessor {
  private detector = new StemOnsetDetector(sampleRate);
  private on = true;
  private blocks = 0;
  private silent = new Float32Array(128);

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ stop?: boolean; threshold?: number }>) => {
      if (e.data?.stop) this.on = false;
      if (typeof e.data?.threshold === 'number') this.detector.setSettings({ threshold: e.data.threshold });
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const left = input?.[0];
    if (left) this.detector.process(left, input[1] ?? left, left.length);
    else this.detector.process(this.silent, this.silent, 128);
    if (++this.blocks % POST_BLOCKS === 0) this.port.postMessage(this.detector.values);
    return this.on;
  }
}

registerProcessor('ghost-stem-onsets', StemOnsetProcessor);
