/**
 * Stem onsets in the app: the detector (stemOnsets.ts) on one audio source,
 * running only while something reads its signals, offered to the signal bus
 * as `onset:kick|snare|hat|bass|vocal` (signalBusSources.ts), so any
 * parameter, Apparition look or visual can follow a stem's hits.
 *
 * Its source is kept on this computer: the visuals' audio input (default),
 * Audio Lab's master, one of Audio Lab's band inputs, or a Link Audio channel
 * (a drum bus shared from Live 12.1+).
 */
import { get, writable } from 'svelte/store';
import { audioAnalyzer } from './analyzer';
import { ONSET_CLASSES, type OnsetClass } from './stemOnsets';

export type OnsetSource =
  | { kind: 'input' }
  | { kind: 'master' }
  | { kind: 'band'; index: number }
  | { kind: 'link'; id: string };

const SOURCE_KEY = 'ghost-arcade-onset-source';
const WATCH_MS = 1000;

export function normalizeOnsetSource(raw: unknown): OnsetSource {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (r.kind === 'master') return { kind: 'master' };
  if (r.kind === 'band' && Number.isInteger(r.index) && (r.index as number) >= 0 && (r.index as number) < 8) return { kind: 'band', index: r.index as number };
  if (r.kind === 'link' && typeof r.id === 'string' && /^[0-9a-f]{16}$/.test(r.id)) return { kind: 'link', id: r.id };
  return { kind: 'input' };
}

export function onsetSourceKey(s: OnsetSource): string {
  return s.kind === 'band' ? `band:${s.index}` : s.kind === 'link' ? `link:${s.id}` : s.kind;
}

export function onsetSourceFromKey(key: string): OnsetSource {
  if (key.startsWith('band:')) return normalizeOnsetSource({ kind: 'band', index: Number(key.slice(5)) });
  if (key.startsWith('link:')) return normalizeOnsetSource({ kind: 'link', id: key.slice(5) });
  return normalizeOnsetSource({ kind: key });
}

function load(): OnsetSource {
  try {
    return normalizeOnsetSource(JSON.parse(localStorage.getItem(SOURCE_KEY) ?? 'null'));
  } catch {
    return { kind: 'input' };
  }
}

export const onsetSource = writable<OnsetSource>(typeof localStorage === 'undefined' ? { kind: 'input' } : load());

export function setOnsetSource(source: OnsetSource): void {
  const clean = normalizeOnsetSource(source);
  try { localStorage.setItem(SOURCE_KEY, JSON.stringify(clean)); } catch { /* private mode */ }
  onsetSource.set(clean);
  void rewire();
}

/** The five signals now, 0..1 (ONSET_CLASSES order). */
export const onsetValues = new Float32Array(ONSET_CLASSES.length);

export function onsetValue(cls: OnsetClass): number {
  return onsetValues[ONSET_CLASSES.indexOf(cls)] ?? 0;
}

let users = 0;
let node: AudioWorkletNode | null = null;
let tapped: AudioNode | null = null;
let tappedKey: string | null = null;
let release: (() => void) | null = null;
let watch: ReturnType<typeof setInterval> | null = null;
let offGraph: (() => void) | null = null;
/** The detector's worklet module, added once per context (a second start waits on the first). */
const modules = new WeakMap<BaseAudioContext, Promise<void>>();

async function sourceNode(ctx: AudioContext, s: OnsetSource): Promise<{ node: AudioNode; release?: () => void } | null> {
  if (s.kind === 'input') {
    const n = audioAnalyzer.getAnalyserNode();
    return n ? { node: n } : null;
  }
  if (s.kind === 'link') {
    const { acquireLinkAudioInput } = await import('../sync/linkAudio');
    const tap = await acquireLinkAudioInput(ctx, s.id);
    return { node: tap.node, release: () => tap.release() };
  }
  const { studioAudio } = await import('../music/musicRuntime');
  const engine = studioAudio();
  const n = s.kind === 'master' ? engine.masterOutput() : engine.inputTap(s.index);
  return n ? { node: n } : null;
}

let wiring: Promise<void> | null = null;
/** Connect the detector to the source as it is now (a source that went or changed is followed). */
function rewire(): Promise<void> {
  wiring = (wiring ?? Promise.resolve()).then(async () => {
    const detector = node;
    if (!users || !detector) return;
    const ctx = detector.context as AudioContext;
    const source = get(onsetSource);
    // A Link Audio channel already tapped stays as it is: the watch need not open it again each second.
    if (source.kind === 'link' && tapped && tappedKey === onsetSourceKey(source)) return;
    const found = await sourceNode(ctx, source).catch(() => null);
    // Stopped (or restarted) while the source was opening: let it go.
    if (!users || node !== detector) {
      found?.release?.();
      return;
    }
    if (found?.node === tapped) {
      found?.release?.();
      return;
    }
    if (tapped) {
      try { tapped.disconnect(detector); } catch { /* gone */ }
    }
    release?.();
    tapped = found?.node ?? null;
    release = found?.release ?? null;
    tappedKey = tapped ? onsetSourceKey(source) : null;
    if (tapped && tapped.context === ctx) tapped.connect(detector);
    if (!tapped) onsetValues.fill(0);
  }).catch((err) => {
    // One failed rewire must not stop every later one.
    console.warn('[Onsets] could not follow the source:', err);
  });
  return wiring;
}

async function start(): Promise<void> {
  const ctx = audioAnalyzer.getOrCreateAudioContext();
  let module = modules.get(ctx);
  if (!module) {
    module = import('./stemOnsetWorklet.ts?worker&url').then(({ default: url }) => ctx.audioWorklet.addModule(url));
    modules.set(ctx, module);
    module.catch(() => modules.delete(ctx));
  }
  await module;
  if (!users || node) return;
  node = new AudioWorkletNode(ctx, 'ghost-stem-onsets', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    if (e.data instanceof Float32Array) onsetValues.set(e.data.subarray(0, onsetValues.length));
  };
  offGraph = audioAnalyzer.onGraphChange(() => void rewire());
  watch = setInterval(() => void rewire(), WATCH_MS);
  await rewire();
}

function stop(): void {
  if (watch) clearInterval(watch);
  watch = null;
  offGraph?.();
  offGraph = null;
  if (node) {
    if (tapped) {
      try { tapped.disconnect(node); } catch { /* gone */ }
    }
    node.port.onmessage = null;
    node.port.postMessage({ stop: true });
    node = null;
  }
  tapped = null;
  tappedKey = null;
  release?.();
  release = null;
  onsetValues.fill(0);
}

/** Run the detector while the returned release has not been called (counted). */
export function retainStemOnsets(): () => void {
  if (users++ === 0) void start().catch((err) => console.warn('[Onsets] could not start:', err));
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--users === 0) stop();
  };
}
