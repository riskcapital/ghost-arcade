/**
 * A held moment of music for an agent's preview (MCP get_preview_frame
 * `audio`): bands and hits as numbers, turned into the signal bus's values
 * (settled, as if the moment had lasted a second) and the bands the render
 * core's preview hears. `quiet` is the same with everything at rest.
 */
import { SignalRuntime, readCommon, type SignalInputs, type SignalSlot } from '../signals';
import type { VisualAudioState } from '../../audio/visualAudio';

export interface SyntheticAudio {
  bass?: number;
  mid?: number;
  high?: number;
  kick?: number;
  snare?: number;
  vocal?: number;
  beatPhase?: number;
  /** Seconds on the clock (LFOs, the Dancer). */
  t?: number;
}

const c01 = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
};

export function normalizeAudio(raw: unknown): SyntheticAudio {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const t = Number(a.t);
  return {
    bass: c01(a.bass), mid: c01(a.mid), high: c01(a.high), kick: c01(a.kick), snare: c01(a.snare), vocal: c01(a.vocal),
    beatPhase: c01(a.beatPhase), t: Number.isFinite(t) ? Math.min(3600, Math.max(0, t)) : 4,
  };
}

function visual(a: SyntheticAudio): Record<string, number> {
  const bass = a.bass ?? 0, mid = a.mid ?? 0, high = a.high ?? 0, kick = a.kick ?? 0, snare = a.snare ?? 0;
  const level = Math.min(1, 0.45 * bass + 0.3 * mid + 0.15 * high + 0.3 * kick);
  return {
    level, energy: level, bass, bassFast: bass, sub: Math.max(bass, kick) * 0.9, mid, lowMid: mid, highMid: (mid + high) / 2, treble: high, high, air: high * 0.8,
    presence: a.vocal ?? 0, kick, snare, beat: Math.max(kick, snare), beatPhase: a.beatPhase ?? 0, lfoBar: (a.beatPhase ?? 0) / 4,
    swell: Math.min(1, 0.6 * bass + 0.4 * mid), surge: Math.max(kick, snare * 0.8), glide: 0.5, centroid: high / Math.max(1e-3, bass + mid + high), musicRate: 1, musicLevel: 1,
  };
}

class Held implements SignalInputs {
  private v: Record<string, number>;
  private readers = new Map<string, () => number>();
  now: number;
  constructor(private a: SyntheticAudio) {
    this.v = visual(a);
    this.now = (a.t ?? 4) - 1;
  }
  time() {
    return this.now;
  }
  beats() {
    return Math.floor((this.a.t ?? 4) * 2) + (this.a.beatPhase ?? 0);
  }
  param() {
    return NaN;
  }
  read(source: string): number {
    const a = this.a;
    if (source.startsWith('onset:')) {
      const k = source.slice(6);
      return k === 'kick' ? (a.kick ?? 0) : k === 'snare' ? (a.snare ?? 0) : k === 'hat' ? (a.high ?? 0) * 0.8 : k === 'bass' ? (a.bass ?? 0) : k === 'vocal' ? (a.vocal ?? 0) : 0;
    }
    if (source.startsWith('motion:')) {
      const k = source.slice(7);
      return k === 'pulse' ? this.v.surge : k === 'swell' ? this.v.swell : k === 'energy' ? this.v.energy : k === 'glide' ? 0.5 : k === 'rate' ? 0.5 : 0;
    }
    if (/^(cv|sensor|data|pencil|stem):/.test(source)) return 0;
    return readCommon(source, this, this.v as unknown as VisualAudioState, null, this.readers);
  }
}

/** The bus's values once the moment has held for a second (feel smoothing settled). */
export function heldSignals(slots: readonly SignalSlot[], audio: SyntheticAudio): Float32Array {
  const bus = new SignalRuntime();
  const inputs = new Held(audio);
  let out = bus.evaluate(slots, inputs);
  for (let i = 0; i < 60; i++) {
    inputs.now += 1 / 60;
    out = bus.evaluate(slots, inputs);
  }
  return out.slice();
}

/** The preview's bands for the core (three rows of four). */
export function heldCoreAudio(a: SyntheticAudio): number[][] {
  const v = visual(a);
  return [[v.level, v.bass, v.mid, v.treble], [v.high, v.beat, v.beatPhase, 120], [v.centroid, v.kick, v.snare, 1]];
}
