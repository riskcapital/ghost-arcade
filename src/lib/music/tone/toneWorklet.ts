/**
 * The tone engine in an AudioWorklet: one processor per instrument, a
 * polyphonic tone engine or a drum kit, played by timed messages.
 */

import { DrumEngine, ToneEngine, kneeClip } from './toneDsp';
import type { ToneMessage, ToneWorkletMessage } from './toneTypes';

declare const sampleRate: number;
declare const currentTime: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: { processorOptions?: unknown });
}

class GhostToneProcessor extends AudioWorkletProcessor {
  private engine: ToneEngine | DrumEngine;
  /** Messages taken in, so the host knows an asleep report is not stale. */
  private received = 0;
  private reported = -1;
  private disposed = false;

  constructor(options?: { processorOptions?: { kind?: string } }) {
    super(options);
    this.engine = options?.processorOptions?.kind === 'drums' ? new DrumEngine(sampleRate) : new ToneEngine(sampleRate);
    this.port.onmessage = (e: MessageEvent<ToneMessage | ToneMessage[]>) => {
      this.received++;
      const list = Array.isArray(e.data) ? e.data : [e.data];
      for (const msg of list) {
        // Let go by the host: the processor ends and the node can be collected.
        if (msg.t === 'dispose') this.disposed = true;
        else this.engine.message(msg, currentTime);
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.disposed) return false;
    const out = outputs[0];
    const L = out[0];
    const R = out[1] ?? out[0];
    this.engine.process(L, R, L.length, currentTime);
    // Asleep (nothing playing, tails gone): tell the host, once per change in what it has sent.
    if (this.engine.asleep && this.reported !== this.received) {
      this.reported = this.received;
      const msg: ToneWorkletMessage = { t: 'asleep', seen: this.received };
      this.port.postMessage(msg);
    }
    if (this.engine.asleep) return true;
    // A last soft ceiling, so a stack of resonant voices can never hard-clip the bus. A value
    // that is not a number would stick in the bus compressor and silence the whole studio,
    // so a block that has one is dropped and the engine starts clean.
    let bad = false;
    for (let i = 0; i < L.length; i++) {
      if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) {
        bad = true;
        break;
      }
    }
    if (bad) {
      L.fill(0);
      if (R !== L) R.fill(0);
      this.engine.message({ t: 'panic' }, currentTime);
      return true;
    }
    for (let i = 0; i < L.length; i++) {
      L[i] = kneeClip(L[i]);
      if (R !== L) R[i] = kneeClip(R[i]);
    }
    return true;
  }
}

registerProcessor('ghost-tone', GhostToneProcessor);
