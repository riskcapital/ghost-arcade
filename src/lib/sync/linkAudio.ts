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
import { StereoResampler, peakOf, sanitizeChannels, type LinkAudioChannel } from './linkAudioCore';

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

export interface LinkAudioInput {
  /** The channel's audio, stereo, at the context's rate. */
  node: AudioNode;
  /** The same audio as a MediaStream (for code that takes streams). */
  stream: MediaStream;
  /** The session beat at the last frame fetched, and the channel's tempo (null until stamped). */
  lastBeat(): number | null;
  stop(): void;
}

export interface LinkAudioOutput {
  /** Rename the channel. */
  rename(name: string): void;
  /** Buffers the session took (someone listens) and refused (nobody does). */
  stats(): { sent: number; idle: number };
  stop(): void;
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

/** performance.now() at which context frame `frame` is heard. */
function frameToPerfMs(ctx: AudioContext, frame: number): number {
  const stamp = ctx.getOutputTimestamp?.();
  const contextTime = stamp?.contextTime ?? ctx.currentTime;
  const perfTime = stamp?.performanceTime ?? performance.now();
  return perfTime + (frame / ctx.sampleRate - contextTime) * 1000;
}

/**
 * Listen to a Link Audio channel in `ctx`. Link Audio must be on. The audio
 * plays about 40 ms behind the session (the jitter buffer); `lastBeat`
 * says where it is.
 */
export async function openLinkAudioInput(ctx: AudioContext, channelId: string, onLevel?: (peak: number, underruns: number) => void): Promise<LinkAudioInput> {
  const subscribed: any = await invoke('link_audio_subscribe', { id: channelId });
  if (!subscribed?.ok) throw new Error(subscribed?.error || 'Could not listen to that channel');
  await loadWorklet(ctx);
  const node = new AudioWorkletNode(ctx, 'ghost-link-audio-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
  const destination = ctx.createMediaStreamDestination();
  node.connect(destination);
  const resampler = new StereoResampler(48000, ctx.sampleRate);
  let underruns = 0;
  node.port.onmessage = (e: MessageEvent<{ underruns?: number }>) => {
    if (typeof e.data?.underruns === 'number') underruns = e.data.underruns;
  };
  let beat: number | null = null;
  let stopped = false;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const read: any = await invoke('link_audio_read', { id: channelId, maxFrames: 8192 });
      if (stopped || !read?.ok || !(read.samples instanceof Float32Array)) return;
      if (read.frames > 0) {
        resampler.setRates(Number(read.sampleRate) || 48000, ctx.sampleRate);
        const samples = resampler.push(read.samples);
        node.port.postMessage({ samples }, [samples.buffer]);
        if (typeof read.beat === 'number') beat = read.beat + (read.frames / (Number(read.sampleRate) || 48000)) * ((Number(read.tempo) || 120) / 60);
        onLevel?.(peakOf(read.samples), underruns);
      } else {
        onLevel?.(0, underruns);
      }
    } catch {
      /* the main process went away for a moment: the next read tries again */
    } finally {
      busy = false;
    }
  }, READ_MS);
  return {
    node,
    stream: destination.stream,
    lastBeat: () => beat,
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      node.port.postMessage({ stop: true });
      try { node.disconnect(); } catch { /* already */ }
      void invoke('link_audio_unsubscribe', { id: channelId }).catch(() => {});
    },
  };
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
  let listenCtx: AudioContext | null = null;
  let input: LinkAudioInput | null = null;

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
        update((s) => ({ ...s, error: 'Turn Ableton Link on first' }));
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
      try {
        listenCtx ??= new AudioContext({ latencyHint: 'interactive' });
        if (listenCtx.state === 'suspended') await listenCtx.resume().catch(() => {});
        input = await openLinkAudioInput(listenCtx, channelId, (level, underruns) => update((s) => ({ ...s, level, underruns })));
        if (monitor) input.node.connect(listenCtx.destination);
        update((s) => ({ ...s, listening: channelId, level: 0, underruns: 0, error: null }));
        return true;
      } catch (err) {
        update((s) => ({ ...s, listening: null, error: err instanceof Error ? err.message : String(err) }));
        return false;
      }
    },

    stopListening(): void {
      input?.stop();
      input = null;
      update((s) => ({ ...s, listening: null, level: 0 }));
    },

    /** The stream of the channel listened to now, for anything that takes a MediaStream. */
    listeningStream(): MediaStream | null {
      return input?.stream ?? null;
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
