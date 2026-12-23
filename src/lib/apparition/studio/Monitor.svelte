<!--
  The Studio's private native preview. It asks the render core's private
  monitor session (ghost_forge/apparition/preview.rs) for frames of `scene`;
  that session is never composited into program output, capture or export.
  A frame is shown only if it belongs to the scene revision it was asked for.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '$lib/bridge';
  import { previewBusy } from './judgeRender';
  import ApparitionLoader from '$lib/components/ApparitionLoader.svelte';
  import { SHOW_AFTER_MS } from '$lib/forge/apparitionWarmup';

  interface Props {
    /** The scene JSON to render, or '' when there is nothing to show. */
    scene: string;
    /** Live values share the draft revision, so matching frames stay valid as audio changes. */
    liveScene?: () => Record<string, unknown> | undefined;
    /** The Audition bar's bands for the core (three rows of four), or null for the master bands. */
    liveAudio?: () => number[][] | null;
    /** Badge text, e.g. "Result · rev 14". */
    label: string;
    /** Amber warning when the picture is older than the draft. */
    warning?: string;
    onwarning?: () => void;
    /** While set, the monitor stops asking for frames and shows this JPEG (base64), e.g. a Random candidate. */
    still?: string;
    /** Hold the last frame without asking for new ones (another private render is using the core). */
    hold?: boolean;
    /** Each new frame with the scene it shows. `jpeg()` builds the JPEG data
     *  URL only when it is asked for (a library thumbnail), not every frame. */
    onframe?: (jpeg: () => string, scene: string) => void;
    /** Fill parent container edge-to-edge without the floating mini toolbar (for 3D Creator viewport). */
    chromeless?: boolean;
    /** Optional preview render resolution (snapped to multiples of 64×8 in native core). */
    width?: number;
    height?: number;
  }
  let { scene, liveScene, liveAudio, label, warning = '', onwarning, still = '', hold = false, onframe, chromeless = false, width = 640, height = 360 }: Props = $props();

  let session = crypto.randomUUID();
  let image = $state('');
  let message = $state('Starting preview');
  let paused = $state(false);
  let native = $state(false);
  let fps = $state(0);
  let full = $state(false);
  let revision = 0;
  let sent = -1;
  let closed = false;
  let frames: number[] = [];
  // The APPARITION loader while the engine starts for the first frame
  // (only when that takes longer than a blink).
  const openedAt = performance.now();
  let pastBlink = $state(false);
  const starting = $derived(pastBlink && !!scene && !image && !still && (message === 'Starting preview' || message === 'Waiting for the native renderer'));

  $effect(() => {
    void scene;
    void width;
    void height;
    revision++;
    sent = -1;
    if (!scene) message = 'Nothing to show yet';
  });

  // Another private render took the core's preview: send the scene again afterwards.
  $effect(() => {
    if (hold) sent = -1;
  });

  type Frame = { accepted?: boolean; restart?: boolean; jpeg?: string; jpeg_bytes?: Uint8Array; jpeg_b64?: string; revision?: number; error?: string };
  // Frames come as raw JPEG bytes and show as a blob, not a base64 data URL.
  const request = (data: Record<string, unknown>) =>
    invoke<Frame | null>('native_renderer_apparition_validate', { studioPreview: { session, bytes: true, width, height, ...data }, reply_bytes: true });
  let frameEl: HTMLDivElement | undefined = $state();
  /** On screen: the window is visible and the monitor is in view. A hidden
   *  monitor asks for no frames, so it costs the GPU and the worker nothing. */
  let inView = true;
  let objectUrl = '';
  function frameBytes(reply: Frame): Uint8Array | null {
    if (reply.jpeg_bytes instanceof Uint8Array) return reply.jpeg_bytes;
    const b64 = reply.jpeg_b64 ?? reply.jpeg;
    return b64 ? Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) : null;
  }
  function dataUrlOf(bytes: Uint8Array): string {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return 'data:image/jpeg;base64,' + btoa(bin);
  }

  onMount(() => {
    const blink = setTimeout(() => { pastBlink = true; }, SHOW_AFTER_MS);
    let timer: ReturnType<typeof setTimeout>;
    let idle = 0;
    let lastLiveSent = '';
    const observer = typeof IntersectionObserver === 'function' && frameEl
      ? new IntersectionObserver((entries) => { inView = entries.some((e) => e.isIntersecting); })
      : null;
    if (observer && frameEl) observer.observe(frameEl);
    const visible = () => inView && !(typeof document !== 'undefined' && document.hidden);
    async function poll() {
      if (closed) return;
      const current = revision;
      const value = scene;
      // Another private render (an agent's preview, a thumbnail) has the core's one preview: wait, then send again.
      if (previewBusy()) {
        sent = -1;
        lastLiveSent = '';
      }
      if (!paused && !hold && !previewBusy() && value && visible()) {
        try {
          const live = liveScene?.();
          const audio = liveAudio?.();
          // Only attach the full scene JSON when the revision or live scene changed
          // (avoids serializing & copying 15–50 KB across Electron IPC at 30 Hz while idle).
          let scenePayload: unknown | undefined;
          let pendingLiveKey: string | null = null;
          if (live !== undefined) {
            const key = JSON.stringify(live);
            if (sent !== current || key !== lastLiveSent) {
              scenePayload = live;
              pendingLiveKey = key;
            }
          } else if (sent !== current) {
            if (!value.trim().startsWith('{')) {
              if (!closed) timer = setTimeout(poll, 180);
              return;
            }
            scenePayload = JSON.parse(value);
          }
          const reply = await request({
            revision: current,
            ...(audio ? { audio } : {}),
            ...(scenePayload !== undefined ? { scene: scenePayload } : {}),
          });
          if (!closed && current === revision) {
            if (!reply || reply.restart) {
              sent = -1;
              lastLiveSent = '';
              message = 'Waiting for the native renderer';
            } else {
              if (reply.accepted) {
                sent = current;
                if (pendingLiveKey !== null) lastLiveSent = pendingLiveKey;
              }
              if (++idle > 65) {
                sent = -1;
                lastLiveSent = '';
                idle = 0;
              }
              if (reply.revision === current) {
                if (reply.error) message = reply.error;
                const bytes = frameBytes(reply);
                if (bytes) {
                  idle = 0;
                  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
                  if (objectUrl) URL.revokeObjectURL(objectUrl);
                  objectUrl = url;
                  image = url;
                  let dataUrl = '';
                  onframe?.(() => (dataUrl ||= dataUrlOf(bytes)), value);
                  message = '';
                  const now = performance.now();
                  frames = [...frames.filter((t) => now - t < 1000), now];
                  fps = frames.length;
                }
              }
            }
          }
        } catch {
          sent = -1;
          message = 'Preview unavailable';
        }
      }
      if (!closed) timer = setTimeout(poll, paused || !scene || sent < 0 || !visible() ? 180 : 33);
    }
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(blink);
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      void request({ close: true }).catch(() => {});
    };
  });

  function restart() {
    void request({ close: true }).catch(() => {});
    session = crypto.randomUUID();
    sent = -1;
    frames = [];
  }
</script>

<div class="monitor" class:full class:chromeless>
  <div class="frame" class:native bind:this={frameEl}>
    {#if still}<img src={'data:image/jpeg;base64,' + still} alt="Random candidate" />
    {:else if image}<img src={image} alt="Draft preview" />{:else if !starting}<span class="empty">{message}</span>{/if}
    <ApparitionLoader active={starting} since={openedAt} />
    {#if !chromeless}<span class="badge">{label}{paused ? ' · paused' : ''}</span>{/if}
    {#if warning}<button class="amber" onclick={() => onwarning?.()}>{warning}</button>{/if}
    <span class="meta">{width}×{height} · {fps} fps preview{message && image ? ' · ' + message : ''}</span>
  </div>
  {#if !chromeless}
    <div class="bar">
      <button onclick={() => ((paused = !paused), (sent = -1))} title={paused ? 'Resume' : 'Pause'}>{paused ? '▶' : '❚❚'}</button>
      <button onclick={restart} title="Restart the clock">⟲</button>
      <button class:on={native} onclick={() => (native = !native)} title="Native resolution (1:1)">1:1</button>
      <button class:on={full} onclick={() => (full = !full)} title="Large view">⤢</button>
    </div>
  {/if}
</div>

<style>
  .monitor {
    display: grid;
    gap: 6px;
  }
  .monitor.chromeless {
    width: 100%;
    height: 100%;
    gap: 0;
    grid-template-rows: 1fr;
  }
  .monitor.chromeless .frame {
    width: 100%;
    height: 100%;
    aspect-ratio: auto;
    border-radius: 0;
    background: #05070b;
  }
  .monitor.full {
    position: fixed;
    inset: 40px;
    z-index: 10000;
    background: var(--ga-slot);
    padding: 12px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    grid-template-rows: 1fr auto;
  }
  .frame {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: var(--ga-r-hard);
    overflow: hidden;
    background: var(--ga-slot);
    display: grid;
    place-items: center;
  }
  .full .frame {
    aspect-ratio: auto;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .native img {
    width: 640px;
    height: 360px;
    max-width: none;
    object-fit: none;
  }
  .native {
    overflow: auto;
  }
  .empty {
    color: var(--ga-ink-2);
    font-size: var(--ga-text-control);
  }
  .badge,
  .meta {
    position: absolute;
    background: #000a;
    border-radius: 5px;
    padding: 3px 7px;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-1);
  }
  .badge {
    left: 8px;
    top: 8px;
  }
  .meta {
    right: 8px;
    bottom: 8px;
    color: var(--ga-ink-1);
    font-size: var(--ga-text-eyebrow);
    font-variant-numeric: tabular-nums;
  }
  .amber {
    position: absolute;
    left: 8px;
    bottom: 8px;
    background: rgba(251, 191, 36, 0.10);
    color: var(--ga-amber, #e0a63a);
    border: 1px solid rgba(251, 191, 36, 0.28);
    border-radius: 5px;
    padding: 3px 7px;
    font-size: var(--ga-text-meta);
    cursor: pointer;
    max-width: 70%;
    text-align: left;
  }
  .bar {
    display: flex;
    gap: 4px;
    justify-content: flex-end;
  }
  .bar button {
    font: inherit;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-1);
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    padding: 3px 8px;
    cursor: pointer;
  }
  .bar button.on {
    border-color: var(--ga-selection-line);
  }
</style>
