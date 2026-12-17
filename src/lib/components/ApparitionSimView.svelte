<script lang="ts">
  /**
   * The Map Sim or Stage Sim as the desktop core's Apparition engine draws
   * it (native-renderer/src/ghost_forge/sim.rs), laid over the sim's own
   * viewport. Pulls one frame at a time, paced by the round trip, and stops
   * while the window is hidden. Pointer events pass through to the
   * viewport underneath, so orbiting and picking keep working there.
   */
  import { onDestroy, onMount } from 'svelte';
  import { closeNativeRendererApparitionSim, getNativeRendererApparitionSimFrame } from '../api/native-renderer';

  export let kind: 'map' | 'stage';
  /** Called before each frame: the sim's look (camera, surfaces, lens...). */
  export let look: () => Record<string, unknown>;

  let host: HTMLDivElement;
  let image: HTMLImageElement;
  let url: string | null = null;
  let stopped = false;
  let status: 'starting' | 'live' | 'offline' = 'starting';
  let fps = 0;

  function bytesOf(frame: { jpeg_b64?: string; jpeg_bytes?: Uint8Array }): Uint8Array | null {
    if (frame.jpeg_bytes) return frame.jpeg_bytes;
    if (frame.jpeg_b64) return Uint8Array.from(atob(frame.jpeg_b64), (c) => c.charCodeAt(0));
    return null;
  }

  async function loop() {
    let last = performance.now();
    while (!stopped) {
      if (document.hidden || !host) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(320, Math.min(1920, Math.round(host.clientWidth * scale)));
      const height = Math.max(180, Math.min(1080, Math.round(host.clientHeight * scale)));
      try {
        const frame = await getNativeRendererApparitionSimFrame({ kind, width, height, look: look(), jpeg_quality: 85 });
        const bytes = frame ? bytesOf(frame as never) : null;
        if (!bytes) {
          status = 'offline';
          await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        const next = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));
        image.src = next;
        if (url) URL.revokeObjectURL(url);
        url = next;
        status = 'live';
        const now = performance.now();
        fps = fps * 0.9 + (1000 / Math.max(1, now - last)) * 0.1;
        last = now;
      } catch {
        status = 'offline';
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  onMount(() => {
    void loop();
  });

  onDestroy(() => {
    stopped = true;
    if (url) URL.revokeObjectURL(url);
    // Free the core's sim renderer and its readback buffers (the core takes
    // requests in order, so a frame request still in flight goes first).
    void closeNativeRendererApparitionSim(kind).catch(() => {});
  });
</script>

<div class="apparition-sim-view" bind:this={host} data-apparition-sim={kind} data-status={status}>
  <img bind:this={image} alt="" draggable="false" />
  {#if status === 'offline'}
    <div class="note">Apparition render needs the desktop renderer. Turn it off to use the built-in view.</div>
  {:else}
    <div class="badge">Apparition · {Math.round(fps)} fps</div>
  {/if}
</div>

<style>
  .apparition-sim-view {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: #000;
    z-index: 0;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .badge,
  .note {
    position: absolute;
    left: 50%;
    bottom: 10px;
    transform: translateX(-50%);
    font: 500 11px/1.4 var(--ga-font-ui, system-ui);
    color: var(--ga-text-dim, #aab);
    background: rgba(0, 0, 0, 0.55);
    padding: 3px 9px;
    border-radius: 999px;
  }
  .note {
    color: var(--ga-text, #eee);
  }
</style>
