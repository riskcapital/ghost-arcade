/**
 * Publish to Link Audio: Audio Lab's master, after its limiter, sent into the
 * Ableton Link session as one channel, so Live 12.1+ (or another Link Audio
 * app) can record or mix it with no loopback driver.
 *
 * One switch and a channel name, kept on this computer. It publishes while
 * the switch is on and Link Audio is on; it stops when either goes off and
 * comes back by itself when both are on again. When Audio Lab's audio graph
 * is rebuilt (a new audio device), the tap follows it.
 */

import { get, writable, type Readable } from 'svelte/store';
import { linkAudio, openLinkAudioOutput, type LinkAudioOutput } from '../sync/linkAudio';

export const DEFAULT_LINK_AUDIO_CHANNEL = 'Ghost Arcade · Audio Lab';
const ON_KEY = 'ghost-arcade-link-audio-publish';
const NAME_KEY = 'ghost-arcade-link-audio-publish-name';
const WATCH_MS = 1000;

/** off: not wanted · waiting: wanted, Link Audio is off · listening: a peer takes it · idle: nobody listens yet. */
export type PublishStatus = 'off' | 'waiting' | 'idle' | 'listening' | 'error';

export interface LinkAudioPublishState {
  on: boolean;
  name: string;
  status: PublishStatus;
  error: string | null;
}

/** What the publisher needs from Audio Lab; tests hand in their own. */
export interface PublishHost {
  /** Audio Lab's master after the limiter, building the graph if needed. */
  master(): { ctx: AudioContext; node: AudioNode } | null;
  /** The master as it is now, without building anything (null before audio starts). */
  current(): AudioNode | null;
}

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

export function cleanChannelName(name: string): string {
  const trimmed = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 64);
  return trimmed || DEFAULT_LINK_AUDIO_CHANNEL;
}

/** The status line's words. */
export function publishStatusLabel(state: Pick<LinkAudioPublishState, 'status' | 'error'>): string {
  switch (state.status) {
    case 'listening': return 'Published · listening';
    case 'idle': return 'Published · nobody listening yet';
    case 'waiting': return 'Waiting for Link Audio';
    case 'error': return state.error ?? 'Could not publish';
    default: return 'Not published';
  }
}

export function createLinkAudioPublisher(host: PublishHost, opts: { open?: typeof openLinkAudioOutput; linkAudioOn?: Readable<boolean> } = {}) {
  const open = opts.open ?? openLinkAudioOutput;
  const store = writable<LinkAudioPublishState>({
    on: read(ON_KEY) === '1',
    name: cleanChannelName(read(NAME_KEY) ?? ''),
    status: 'off',
    error: null,
  });
  let output: LinkAudioOutput | null = null;
  let tapped: AudioNode | null = null;
  let opening = false;
  let lastSent = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let linkOn = false;

  const set = (patch: Partial<LinkAudioPublishState>) => store.update((s) => ({ ...s, ...patch }));

  function close(): void {
    output?.stop();
    output = null;
    tapped = null;
    lastSent = 0;
  }

  async function sync(): Promise<void> {
    const s = get(store);
    if (!s.on) {
      close();
      stopWatch();
      set({ status: 'off', error: null });
      return;
    }
    if (!linkOn) {
      close();
      set({ status: 'waiting', error: null });
      return;
    }
    startWatch();
    // Audio Lab's graph was rebuilt: follow it.
    if (output && tapped && host.current() !== tapped) close();
    if (output || opening) return;
    const master = host.master();
    if (!master) {
      set({ status: 'waiting', error: null });
      return;
    }
    opening = true;
    try {
      const made = await open(master.ctx, master.node, s.name);
      const now = get(store);
      if (!now.on || !linkOn) {
        made.stop();
        return;
      }
      output = made;
      tapped = master.node;
      if (now.name !== s.name) made.rename(now.name);
      set({ status: 'idle', error: null });
    } catch (err) {
      set({ status: 'error', error: err instanceof Error ? err.message : String(err) });
    } finally {
      opening = false;
    }
  }

  function watch(): void {
    if (!output) {
      void sync();
      return;
    }
    if (tapped && host.current() !== tapped) {
      void sync();
      return;
    }
    const { sent } = output.stats();
    const listening = sent > lastSent;
    lastSent = sent;
    const status: PublishStatus = listening ? 'listening' : 'idle';
    if (get(store).status !== status) set({ status });
  }

  function startWatch(): void {
    timer ??= setInterval(watch, WATCH_MS);
  }
  function stopWatch(): void {
    if (timer) clearInterval(timer);
    timer = null;
  }

  const unsubscribeLink = (opts.linkAudioOn ?? { subscribe: (fn: (v: boolean) => void) => linkAudio.subscribe((l) => fn(l.enabled)) }).subscribe((on) => {
    if (on === linkOn) return;
    linkOn = on;
    void sync();
  });

  return {
    subscribe: store.subscribe,
    /** Turn publishing on or off (remembered). */
    setOn(on: boolean): Promise<void> {
      write(ON_KEY, on ? '1' : '0');
      set({ on });
      return sync();
    },
    /** Rename the channel (remembered); a published channel is renamed in place. */
    setName(name: string): void {
      const clean = cleanChannelName(name);
      write(NAME_KEY, clean);
      set({ name: clean });
      output?.rename(clean);
    },
    /** Look again now (Audio Lab opened, its graph changed). */
    refresh: sync,
    dispose(): void {
      close();
      stopWatch();
      unsubscribeLink();
    },
  };
}

export type LinkAudioPublisher = ReturnType<typeof createLinkAudioPublisher>;

