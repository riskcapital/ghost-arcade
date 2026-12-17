/**
 * Link Audio — audio shared in the Ableton Link session (Live 12.1+ and
 * other Link Audio apps), renderer side.
 *
 * The session lives in the main process (electron/native/link_addon.cpp).
 * Turned on here, the channels other peers announce are listed; listening
 * to one brings its audio into an audio context as an ordinary node (and a
 * MediaStream), with no loopback driver. Publishing sends any node of ours
 * into the session as a channel, stamped with the session's beat where it
 * is heard, so a peer can line it up exactly.
 *
 * Who uses it: Settings lists the channels and meters the one listened to.
 * `openLinkAudioInput` and `openLinkAudioOutput` are for anything with an
 * audio graph (the visual analyzer, Audio Lab's mixer and looper).
 */

import { get, writable } from 'svelte/store';
import { getRawElectronApi, invoke, isElectron } from '$lib/bridge';
import { abletonLink } from './abletonLink';
import { JitterController, StereoResampler, peakOf, sanitizeChannels, type LinkAudioChannel } from './linkAudioCore';

export interface LinkAudioState {
  /** Link Audio is on in the session (needs Link on). */
  enabled: boolean;
  /** Channels other peers announce. */
  channels: LinkAudioChannel[];
  /** The channel Settings listens to, and how loud it is (0..1). */
  listening: string | null;
  level: number;
  /** Underruns and drops while listening (a network that stutters). */
  underruns: number;
  error: string | null;
}

const INITIAL: LinkAudioState = { enabled: false, channels: [], listening: null, level: 0, underruns: 0, error: null };
const ENABLED_KEY = 'ghost-arcade-link-audio-enabled';
const CHANNELS_POLL_MS = 1500;
/** How often received audio is fetched from the main process. */
const READ_MS = 12;

/** How a listened channel is doing: for a status line and for soak tests. */
export interface LinkAudioInputStats {
  /** Times the player ran dry (the network or the main thread was late). */
  underruns: number;
  /** Frames dropped because far too much waited, or skipped to win back latency. */
  dropped: number;
  trimmed: number;
  /** What waits in the player now, and what it aims to keep, in ms. */
  waitingMs: number;
  targetMs: number;
  /** Times the channel was listened to again (Link Audio came back, the peer reconnected). */
  resubscribes: number;
}

export interface LinkAudioInput {
  /** The channel's audio, stereo, at the context's rate. */
  node: AudioNode;
  /** The same audio as a MediaStream (for code that takes streams). */
  stream: MediaStream;
  /** The session beat at the last frame fetched, and the channel's tempo (null until stamped). */
  lastBeat(): number | null;
  stats(): LinkAudioInputStats;
  stop(): void;
}

export interface LinkAudioOutput {
  /** Rename the channel. */
  rename(name: string): void;
  /** Buffers the session took (someone listens) and refused (nobody does). */
  stats(): { sent: number; idle: number };
  stop(): void;
}

/** The app's one audio context (the analyser's, which Audio Lab plays in too). Imported late: the analyser imports this file. */
async function appAudioContext(): Promise<AudioContext> {
  const { audioAnalyzer } = await import('../audio/analyzer');
  return audioAnalyzer.getOrCreateAudioContext();
}

let workletLoads = new WeakMap<BaseAudioContext, Promise<void>>();
async function loadWorklet(ctx: BaseAudioContext): Promise<void> {
  let loading = workletLoads.get(ctx);
  if (!loading) {
    loading = (async () => {
      const { default: url } = await import('./linkAudioWorklet.ts?worker&url');
      await ctx.audioWorklet.addModule(url);
    })().catch((err) => {
      workletLoads.delete(ctx);
      throw err;
    });
    workletLoads.set(ctx, loading);
  }
  await loading;
}

/**
 * performance.now() at which context frame `frame` is heard. Until the
 * output has played, its timestamp is all zeros: that one is no use (it
 * would put every beat at the page's start), so the clock now stands in.
 */
export function frameToPerfMs(ctx: AudioContext, frame: number): number {
  const stamp = ctx.getOutputTimestamp?.();
  const live = !!stamp && (stamp.performanceTime ?? 0) > 0;
  const contextTime = live ? stamp.contextTime ?? ctx.currentTime : ctx.currentTime;
  const perfTime = live ? stamp.performanceTime! : performance.now();
  return perfTime + (frame / ctx.sampleRate - contextTime) * 1000;
}

/**
 * The player's starting wait, the most it grows to, and the step an underrun
 * adds. The audio is fetched on the page's main thread, which a busy UI can
 * hold up for 30-50 ms, so it starts with room for that.
 */
const JITTER_BASE_MS = 60;
const JITTER_MAX_MS = 200;
const JITTER_STEP_MS = 20;
/** Reports (about 170 ms each) with no underrun before the wait comes down a step: about a minute. */
const JITTER_SETTLE_REPORTS = 360;
/** Reads that come back empty or refused before the channel is listened to afresh. */
const RESUBSCRIBE_AFTER_MS = 1000;

/**
 * Listen to a Link Audio channel in `ctx`. Link Audio must be on. The audio
 * plays about 60 ms behind the session (the jitter buffer, which grows a
 * step after an underrun and comes back down after a clean run, and is
 * trimmed when latency builds up behind a stall); `lastBeat` says where it
 * is. If the subscription goes (Link Audio turned off and on, the peer
 * reconnecting), it is made again while the input is open. Closing the
 * context stops it.
 */
export async function openLinkAudioInput(ctx: AudioContext, channelId: string, onLevel?: (peak: number, underruns: number) => void): Promise<LinkAudioInput> {
  const subscribed: any = await invoke('link_audio_subscribe', { id: channelId });
  if (!subscribed?.ok) throw new Error(subscribed?.error || 'Could not listen to that channel');
  await loadWorklet(ctx);
  const node = new AudioWorkletNode(ctx, 'ghost-link-audio-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
  const destination = ctx.createMediaStreamDestination();
  node.connect(destination);
  const resampler = new StereoResampler(48000, ctx.sampleRate);
  const msToFrames = (ms: number) => Math.round((ms / 1000) * ctx.sampleRate);
  const jitter = new JitterController(msToFrames(JITTER_BASE_MS), msToFrames(JITTER_MAX_MS), msToFrames(JITTER_STEP_MS), JITTER_SETTLE_REPORTS);
  const stats: LinkAudioInputStats = { underruns: 0, dropped: 0, trimmed: 0, waitingMs: 0, targetMs: JITTER_BASE_MS, resubscribes: 0 };
  node.port.postMessage({ target: jitter.target });
  node.port.onmessage = (e: MessageEvent<{ underruns?: number; waiting?: number; dropped?: number; trimmed?: number }>) => {
    const d = e.data;
    if (typeof d?.underruns !== 'number') return;
    stats.underruns = d.underruns;
    stats.dropped = Number(d.dropped) || 0;
    stats.trimmed = Number(d.trimmed) || 0;
    stats.waitingMs = ((Number(d.waiting) || 0) / ctx.sampleRate) * 1000;
    const next = jitter.update({ waiting: Number(d.waiting) || 0, underruns: d.underruns });
    if (next.target !== undefined) {
      stats.targetMs = (next.target / ctx.sampleRate) * 1000;
      node.port.postMessage({ target: next.target });
    }
    if (next.trimTo !== undefined) node.port.postMessage({ trimTo: next.trimTo });
    // A sender a hair fast or slow is followed by consuming a hair faster or slower.
    resampler.setDrift(jitter.drift(Number(d.waiting) || 0));
  };
  let beat: number | null = null;
  let stopped = false;
  let busy = false;
  let refusedSince: number | null = null;
  const resubscribe = async () => {
    const again: any = await invoke('link_audio_subscribe', { id: channelId }).catch(() => null);
    if (again?.ok) stats.resubscribes += 1;
  };
  const timer = setInterval(async () => {
    if (busy || stopped) return;
    if (ctx.state === 'closed') {
      handle.stop();
      return;
    }
    busy = true;
    try {
      const read: any = await invoke('link_audio_read', { id: channelId, maxFrames: 8192 });
      if (stopped) return;
      if (!read?.ok || !(read.samples instanceof Float32Array)) {
        // Not listening any more (Link Audio went off and on): listen again, now and then.
        const now = performance.now();
        refusedSince ??= now;
        if (now - refusedSince >= RESUBSCRIBE_AFTER_MS) {
          refusedSince = now;
          await resubscribe();
        }
        onLevel?.(0, stats.underruns);
        return;
      }
      refusedSince = null;
      if (read.frames > 0) {
        resampler.setRates(Number(read.sampleRate) || 48000, ctx.sampleRate);
        const samples = resampler.push(read.samples);
        node.port.postMessage({ samples }, [samples.buffer]);
        if (typeof read.beat === 'number') beat = read.beat + (read.frames / (Number(read.sampleRate) || 48000)) * ((Number(read.tempo) || 120) / 60);
        onLevel?.(peakOf(read.samples), stats.underruns);
      } else {
        onLevel?.(0, stats.underruns);
      }
    } catch {
      /* the main process went away for a moment: the next read tries again */
    } finally {
      busy = false;
    }
  }, READ_MS);
  const handle: LinkAudioInput = {
    node,
    stream: destination.stream,
    lastBeat: () => beat,
    stats: () => ({ ...stats }),
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      node.port.onmessage = null;
      node.port.postMessage({ stop: true });
      try { node.disconnect(); } catch { /* already */ }
      destination.stream.getTracks().forEach((t) => t.stop());
      void invoke('link_audio_unsubscribe', { id: channelId }).catch(() => {});
    },
  };
  return handle;
}

/**
 * One reader per channel for the whole app. The main process keeps one read
 * position per channel, so two readers would each get half the audio: the
 * visual analyser, a band input and Settings' meter share this one, counted,
 * and it stops when the last lets go.
 */
interface SharedInput {
  ctx: AudioContext;
  opening: Promise<LinkAudioInput>;
  refs: number;
  levelListeners: Set<(peak: number, underruns: number) => void>;
}
const shared = new Map<string, SharedInput>();

export interface LinkAudioTap {
  node: AudioNode;
  lastBeat(): number | null;
  stats(): LinkAudioInputStats;
  /** Let go; the channel stops being read once nobody listens. */
  release(): void;
}

/** Settings' listen opens channels through this (tests put a stand-in here). */
let listenAcquire: typeof acquireLinkAudioInput = (...args) => acquireLinkAudioInput(...args);
let listenGeneration = 0;
export function setLinkAudioListenAcquireForTest(acquire: typeof acquireLinkAudioInput | null): void {
  listenAcquire = acquire ?? ((...args) => acquireLinkAudioInput(...args));
}

export async function acquireLinkAudioInput(ctx: AudioContext, channelId: string, onLevel?: (peak: number, underruns: number) => void): Promise<LinkAudioTap> {
  let entry = shared.get(channelId);
  // A reader on a context that has closed stopped with it.
  if (entry && entry.ctx.state === 'closed') {
    shared.delete(channelId);
    entry = undefined;
  }
  if (entry && entry.ctx !== ctx) throw new Error('That Link Audio channel is already in use elsewhere in the app');
  if (!entry) {
    const listeners = new Set<(peak: number, underruns: number) => void>();
    const made: SharedInput = {
      ctx,
      refs: 0,
      levelListeners: listeners,
      opening: openLinkAudioInput(ctx, channelId, (peak, under) => { for (const l of listeners) l(peak, under); }),
    };
    shared.set(channelId, made);
    made.opening.catch(() => { if (shared.get(channelId) === made) shared.delete(channelId); });
    entry = made;
  }
  const mine = entry;
  mine.refs += 1;
  if (onLevel) mine.levelListeners.add(onLevel);
  let input: LinkAudioInput;
  try {
    input = await mine.opening;
  } catch (err) {
    mine.refs -= 1;
    if (onLevel) mine.levelListeners.delete(onLevel);
    throw err;
  }
  let released = false;
  return {
    node: input.node,
    lastBeat: () => input.lastBeat(),
    stats: () => input.stats(),
    release() {
      if (released) return;
      released = true;
      if (onLevel) mine.levelListeners.delete(onLevel);
      if (--mine.refs > 0) return;
      if (shared.get(channelId) === mine) shared.delete(channelId);
      input.stop();
    },
  };
}

/** Channels read now, and by how many parts of the app (tests, diagnostics). */
export function linkAudioReaders(): Record<string, number> {
  return Object.fromEntries([...shared].map(([id, e]) => [id, e.refs]));
}

/**
 * Send `source` (stereo) into the session as a channel named `name`. Each
 * block is stamped with the session beat at which it is heard here, so a
 * peer lines it up with its own beats. The session only takes buffers while
 * someone listens.
 */
export async function openLinkAudioOutput(ctx: AudioContext, source: AudioNode, name = 'Ghost Arcade'): Promise<LinkAudioOutput> {
  const published: any = await invoke('link_audio_publish', { name });
  if (!published?.ok) throw new Error(published?.error || 'Could not publish to the Link session');
  await loadWorklet(ctx);
  const node = new AudioWorkletNode(ctx, 'ghost-link-audio-capture', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
  source.connect(node);
  let sent = 0;
  let idle = 0;
  let stopped = false;
  node.port.onmessage = (e: MessageEvent<{ samples: Float32Array; frame: number }>) => {
    if (stopped || !(e.data?.samples instanceof Float32Array)) return;
    const beat = abletonLink.beatAt(frameToPerfMs(ctx, e.data.frame));
    void invoke('link_audio_write', { samples: e.data.samples, channels: 2, sampleRate: ctx.sampleRate, ...(beat !== null ? { beat } : {}) })
      .then((r: any) => { if (r?.sent) sent += 1; else idle += 1; })
      .catch(() => { idle += 1; });
  };
  return {
    rename(next: string) { void invoke('link_audio_publish', { name: next }).catch(() => {}); },
    stats: () => ({ sent, idle }),
    stop() {
      if (stopped) return;
      stopped = true;
      node.port.onmessage = null;
      node.port.postMessage({ stop: true });
      try { source.disconnect(node); } catch { /* already */ }
      void invoke('link_audio_unpublish').catch(() => {});
    },
  };
}

function createLinkAudioStore() {
  const { subscribe, update } = writable<LinkAudioState>({ ...INITIAL });
  let channelsTimer: ReturnType<typeof setInterval> | null = null;
  let eventsUnsub: (() => void) | null = null;
  let input: LinkAudioTap | null = null;
  let monitorGain: GainNode | null = null;

  async function refreshChannels(): Promise<void> {
    const res: any = await invoke('link_audio_channels').catch(() => null);
    if (!res?.ok) return;
    const channels = sanitizeChannels(res.channels);
    update((s) => ({ ...s, channels }));
    // The channel listened to went away (its peer left or stopped announcing it).
    const listening = get({ subscribe }).listening;
    if (listening && !channels.some((c) => c.id === listening)) store.stopListening();
  }

  const store = {
    subscribe,

    async enable(): Promise<boolean> {
      if (!isElectron) return false;
      if (!get(abletonLink).enabled) {
        update((s) => ({ ...s, error: 'Enable Ableton Link first' }));
        return false;
      }
      const res: any = await invoke('link_audio_enable', { on: true }).catch((e) => ({ ok: false, error: String(e) }));
      if (!res?.ok) {
        update((s) => ({ ...s, enabled: false, error: res?.error ?? 'Link Audio unavailable' }));
        return false;
      }
      update((s) => ({ ...s, enabled: true, error: null }));
      try { localStorage.setItem(ENABLED_KEY, '1'); } catch { /* private mode */ }
      if (channelsTimer) clearInterval(channelsTimer);
      channelsTimer = setInterval(() => void refreshChannels(), CHANNELS_POLL_MS);
      eventsUnsub?.();
      const on = getRawElectronApi()?.on;
      eventsUnsub = typeof on === 'function'
        ? on('link-event', (ev: any) => { if (ev?.type === 'channels') void refreshChannels(); }) ?? null
        : null;
      void refreshChannels();
      return true;
    },

    /** Turn Link Audio off; `remember` false keeps it on for next time (Link itself went off). */
    async disable(remember = true): Promise<void> {
      store.stopListening();
      if (channelsTimer) clearInterval(channelsTimer);
      channelsTimer = null;
      eventsUnsub?.();
      eventsUnsub = null;
      update((s) => ({ ...s, enabled: false, channels: [] }));
      if (remember) {
        try { localStorage.setItem(ENABLED_KEY, '0'); } catch { /* private mode */ }
      }
      await invoke('link_audio_enable', { on: false }).catch(() => {});
    },

    /** Listen to a channel here (Settings' meter; audible only if `monitor`). */
    async listen(channelId: string, monitor = false): Promise<boolean> {
      store.stopListening();
      // A later listen or a stop while this one opens wins: this one lets its tap go.
      const mine = ++listenGeneration;
      try {
        const ctx = await appAudioContext();
        if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
        const tap = await listenAcquire(ctx, channelId, (level, underruns) => { if (mine === listenGeneration) update((s) => ({ ...s, level, underruns })); });
        if (mine !== listenGeneration) {
          tap.release();
          return false;
        }
        input = tap;
        if (monitor) {
          monitorGain = ctx.createGain();
          input.node.connect(monitorGain);
          monitorGain.connect(ctx.destination);
        }
        update((s) => ({ ...s, listening: channelId, level: 0, underruns: 0, error: null }));
        return true;
      } catch (err) {
        if (mine === listenGeneration) update((s) => ({ ...s, listening: null, error: err instanceof Error ? err.message : String(err) }));
        return false;
      }
    },

    stopListening(): void {
      listenGeneration += 1;
      if (monitorGain) {
        try { input?.node.disconnect(monitorGain); } catch { /* gone */ }
        try { monitorGain.disconnect(); } catch { /* gone */ }
        monitorGain = null;
      }
      input?.release();
      input = null;
      update((s) => ({ ...s, listening: null, level: 0 }));
    },


    /** Was it on last time? */
    wanted(): boolean {
      try {
        return localStorage.getItem(ENABLED_KEY) === '1';
      } catch {
        return false;
      }
    },
  };
  return store;
}

export const linkAudio = createLinkAudioStore();

// Link going off takes Link Audio with it; Link coming on brings it back if it was on.
let linkWasOn = false;
abletonLink.subscribe((link) => {
  if (link.enabled === linkWasOn) return;
  linkWasOn = link.enabled;
  if (!link.enabled && get(linkAudio).enabled) void linkAudio.disable(false);
  else if (link.enabled && !get(linkAudio).enabled && linkAudio.wanted()) void linkAudio.enable();
});
