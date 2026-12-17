/**
 * The main thread's side of the tone engine: loads the worklet once and
 * gives each instrument its own node, fed by timed messages. Until the
 * worklet is ready (or where worklets are missing) `ready` is false and the
 * studio keeps playing its built-in sounds.
 */

import type { DrumKit, DrumTweak, TonePatch, ToneMessage, ToneWorkletMessage } from './toneTypes';

/** `machine` is the drum machine's own kit, beside the set's kit, into the same drum channel. */
export type ToneSlot = 'synth' | 'keys' | 'drums' | 'machine';

export class ToneHost {
  private ctx: AudioContext;
  private loading: Promise<boolean> | null = null;
  private loaded = false;
  private nodes = new Map<ToneSlot, AudioWorkletNode>();
  /** Engines for clips' own tones, by tone and the channel they play into. An engine gone to sleep is let go. */
  private clipNodes = new Map<string, AudioWorkletNode>();
  /** Clip engines that have been let go (a note-off for one has nothing left to stop). */
  private clipKeys = new Set<string>();
  /** Messages posted to each engine, to tell a current asleep report from a stale one. */
  private sent = new WeakMap<AudioWorkletNode, number>();
  private outputs: Record<ToneSlot, AudioNode>;
  private patches = new Map<ToneSlot, TonePatch | DrumKit>();
  private bpm = 120;

  constructor(ctx: AudioContext, outputs: Record<ToneSlot, AudioNode>) {
    this.ctx = ctx;
    this.outputs = outputs;
  }

  /** Start loading the worklet; resolves to whether tones can play. */
  load(): Promise<boolean> {
    if (this.loaded) return Promise.resolve(true);
    this.loading ??= (async () => {
      try {
        if (!this.ctx.audioWorklet) return false;
        const { default: url } = await import('./toneWorklet.ts?worker&url');
        await this.ctx.audioWorklet.addModule(url);
        this.loaded = true;
        for (const [slot, patch] of this.patches) this.send(slot, 'sounds' in patch ? { t: 'kit', kit: patch } : { t: 'patch', patch });
        return true;
      } catch (err) {
        console.warn('[Studio] The tone engine is not available:', err);
        return false;
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  get ready(): boolean {
    return this.loaded;
  }

  private node(slot: ToneSlot): AudioWorkletNode | null {
    if (!this.loaded) return null;
    let node = this.nodes.get(slot);
    if (!node) {
      node = this.create(slot === 'drums' || slot === 'machine' ? 'drums' : 'tone', this.outputs[slot]);
      this.nodes.set(slot, node);
    }
    return node;
  }

  private create(kind: 'tone' | 'drums', out: AudioNode): AudioWorkletNode {
    const node = new AudioWorkletNode(this.ctx, 'ghost-tone', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { kind },
    });
    node.connect(out);
    this.post(node, { t: 'tempo', bpm: this.bpm });
    return node;
  }

  private post(node: AudioWorkletNode, msg: ToneMessage): void {
    node.port.postMessage(msg);
    this.sent.set(node, (this.sent.get(node) ?? 0) + 1);
  }

  /** A clip engine asleep with nothing sent since is let go: it ends and is disconnected. */
  private retireClip(key: string, node: AudioWorkletNode, report: ToneWorkletMessage): void {
    if (report?.t !== 'asleep' || report.seen !== this.sent.get(node) || this.clipNodes.get(key) !== node) return;
    this.clipNodes.delete(key);
    node.port.onmessage = null;
    node.port.postMessage({ t: 'dispose' } satisfies ToneMessage);
    try { node.disconnect(); } catch { /* gone */ }
  }

  /** How many clip engines are alive (tests, diagnostics). */
  get clipEngines(): number {
    return this.clipNodes.size;
  }

  /**
   * A note on a clip's own tone, played into `out` (its instrument's channel).
   * Each tone in use gets one engine per channel. False until the worklet is ready.
   */
  clipNote(tone: string, patch: TonePatch, channel: string, out: AudioNode, msg: Extract<ToneMessage, { t: 'on' | 'off' }>): boolean {
    if (!this.loaded) {
      void this.load();
      return false;
    }
    const key = `${tone}@${channel}`;
    let node = this.clipNodes.get(key);
    // A note-off for a note this engine never started (it began before the worklet was ready) is not ours.
    // One for an engine let go is: it slept with nothing held, so there is nothing to stop.
    if (!node && msg.t === 'off') return this.clipKeys.has(key);
    if (!node) {
      const made = this.create('tone', out);
      made.port.onmessage = (e: MessageEvent<ToneWorkletMessage>) => this.retireClip(key, made, e.data);
      this.post(made, { t: 'patch', patch });
      this.clipNodes.set(key, made);
      this.clipKeys.add(key);
      node = made;
    }
    this.post(node, msg);
    return true;
  }

  private send(slot: ToneSlot, msg: ToneMessage): void {
    const node = this.node(slot);
    if (node) this.post(node, msg);
  }

  setPatch(slot: 'synth' | 'keys', patch: TonePatch): void {
    if (this.patches.get(slot) === patch) return;
    this.patches.set(slot, patch);
    this.send(slot, { t: 'patch', patch });
  }

  setKit(kit: DrumKit): void {
    if (this.patches.get('drums') === kit) return;
    this.patches.set('drums', kit);
    this.send('drums', { t: 'kit', kit });
  }

  /** Pads with effects of their own play on an engine each, into their effects chain. */
  private padNodes = new Map<number, AudioWorkletNode>();

  setMachineKit(kit: DrumKit): void {
    if (this.patches.get('machine') === kit) return;
    this.patches.set('machine', kit);
    this.send('machine', { t: 'kit', kit });
    for (const node of this.padNodes.values()) node.port.postMessage({ t: 'kit', kit });
  }

  /** A hit on the drum machine's kit; `out` sends it through a pad's own effects instead of straight to the drum channel. */
  machineHit(slot: number, vel: number, at: number, tweak: DrumTweak, out?: AudioNode): void {
    if (!out) {
      this.send('machine', { t: 'hit', slot, vel, at, tweak });
      return;
    }
    if (!this.loaded) return;
    let node = this.padNodes.get(slot);
    if (!node) {
      node = this.create('drums', out);
      const kit = this.patches.get('machine');
      if (kit) node.port.postMessage({ t: 'kit', kit });
      this.padNodes.set(slot, node);
    }
    node.port.postMessage({ t: 'hit', slot, vel, at, tweak });
  }

  noteOn(slot: 'synth' | 'keys', note: number, vel: number, at: number): void {
    this.send(slot, { t: 'on', note, vel, at });
  }

  noteOff(slot: 'synth' | 'keys', note: number, at: number): void {
    this.send(slot, { t: 'off', note, at });
  }

  /** A hit on the set's kit; `played` when it was hit live (pads, keys, MIDI), not from a pattern. */
  hit(slot: number, vel: number, at: number, played: boolean, tweak: DrumTweak): void {
    this.send('drums', { t: 'hit', slot, vel, at, tweak, ...(played ? { played: true } : {}) });
  }

  /** Mod wheel and aftertouch 0-1, bend -1..1, to both melodic engines and every clip's own tone. */
  expression(expr: { wheel?: number; pressure?: number; bend?: number }): void {
    for (const slot of ['synth', 'keys'] as const) if (this.nodes.has(slot)) this.send(slot, { t: 'expr', ...expr });
    for (const node of this.clipNodes.values()) this.post(node, { t: 'expr', ...expr });
  }

  private all(): AudioWorkletNode[] {
    return [...this.nodes.values(), ...this.clipNodes.values(), ...this.padNodes.values()];
  }

  setTempo(bpm: number): void {
    if (Math.abs(bpm - this.bpm) < 0.01) return;
    this.bpm = bpm;
    for (const node of this.all()) this.post(node, { t: 'tempo', bpm });
  }

  /** A new song comes in at `at` (context seconds): every engine's echoes from before fade out there. */
  fadeTails(at: number): void {
    for (const node of this.all()) this.post(node, { t: 'tails', at });
  }

  /** Silence one part's engine, or all of them. `flush` (Kill, all engines) also empties their own echoes. */
  panic(slot?: ToneSlot, flush = false): void {
    const msg: ToneMessage = flush && !slot ? { t: 'panic', flush: true } : { t: 'panic' };
    for (const [s, node] of this.nodes) if (!slot || s === slot) this.post(node, msg);
    if (!slot) for (const node of [...this.clipNodes.values(), ...this.padNodes.values()]) this.post(node, msg);
  }

  /** Let go of everything the tones playing into `channel` hold, a latched arpeggio included. */
  releaseChannel(channel: string): void {
    for (const [key, node] of this.clipNodes) if (key.endsWith(`@${channel}`)) this.post(node, { t: 'release' });
  }

  dispose(): void {
    for (const node of this.all()) {
      node.port.onmessage = null;
      node.port.postMessage({ t: 'dispose' } satisfies ToneMessage);
      try { node.disconnect(); } catch { /* gone */ }
    }
    this.nodes.clear();
    this.clipNodes.clear();
    this.padNodes.clear();
  }
}
