<script lang="ts">
  /**
   * Projection Simulator pop-out window.
   *
   * This mirrors the Stage 3D external-window architecture: keep a local,
   * synced compositor canvas alive in this BrowserWindow, then feed that
   * canvas directly into the projection simulator as the projector source
   * texture. The editor stays free for mapping on the primary monitor.
   */
  import { onDestroy, onMount } from 'svelte';
  import Canvas from './lib/components/Canvas.svelte';
  import ProjectionSimulatorPanel from './lib/components/ProjectionSimulatorPanel.svelte';
  import { initStateBroadcast, destroyStateBroadcast } from './lib/sync/stateBroadcast';
  import { startAudioBroadcastReceiver } from './lib/sync/audioBroadcast';
  import { audioStore } from './lib/stores/audio';
  import { startModulationBroadcastReceiver } from './lib/sync/modulationBroadcast';
  import { initLicense } from './lib/stores/license';
  import { invoke, isDesktopApp } from '$lib/bridge';
  import { NATIVE_ENGINE_ONLY } from '$lib/stores/settings';
  import { acquireNativeCompositeMirror, type CompositeMirrorHandle } from '$lib/sync/nativeCompositeMirror';
  import { startProjectionSimSceneSync } from '$lib/projectionSim/sceneSync';
  import { SimSharedTextureFeed } from '$lib/sync/simSharedTexture';

  let canvasComponent: Canvas | null = null;
  let sourceCanvas: HTMLCanvasElement | null = null;
  let sourceCanvasPoll: ReturnType<typeof setInterval> | null = null;
  let stopSceneSync: (() => void) | null = null;
  // Native desktop: project the composite mirror — the core's real output,
  // including live capture sources and native-only rendering that this
  // window's local WebGL Canvas cannot reproduce. With the mirror the local
  // Canvas is not mounted at all: it rendered the whole project a second
  // time behind the 3D view, every frame, and at a few dozen layers that
  // starved the GPU for this window and the editor alike.
  const useNativeMirror = isDesktopApp && NATIVE_ENGINE_ONLY;
  let mirror: CompositeMirrorHandle | null = null;
  // Better still: the core's own output texture shared into this window (no
  // readback at all). The mirror runs only until that is live, or for good
  // where it cannot be shared.
  const sharedFeed = useNativeMirror ? new SimSharedTextureFeed(true) : null;

  function wantMirror(): boolean {
    return useNativeMirror && !document.hidden && !(sharedFeed?.isLive && sharedFeed.supported);
  }

  function refreshSourceCanvas() {
    if (useNativeMirror) {
      if (wantMirror() && !mirror) mirror = acquireNativeCompositeMirror({ maxDim: 1280, fps: 30 });
      else if (!wantMirror() && mirror) { mirror.release(); mirror = null; }
    }
    if (mirror && mirror.canvas.width > 16) {
      if (sourceCanvas !== mirror.canvas) sourceCanvas = mirror.canvas;
      return;
    }
    const next = canvasComponent?.getCanvas?.() ?? null;
    if (next !== sourceCanvas) sourceCanvas = next;
  }

  onMount(() => {
    const splash = document.getElementById('splash');
    if (splash) {
      splash.classList.add('hidden');
      setTimeout(() => splash.remove(), 600);
    }

    initStateBroadcast('receiver');
    // Open on the project's scene, and hand every edit (calibration
    // included) back to the editor, which saves it with the project.
    stopSceneSync = startProjectionSimSceneSync('popout');
    // Audio and modulation only feed the editor canvas; with the native
    // mirror there is none here, and the 60 Hz audio stream cost the editor
    // a structured clone per frame for nothing.
    if (!useNativeMirror) {
      startAudioBroadcastReceiver({ onFrame: (frame) => audioStore.injectBroadcastedFrame(frame) });
      startModulationBroadcastReceiver();
    }
    initLicense().catch((e) => console.warn('[ProjectionSimWindow] License init:', e));

    if (useNativeMirror) {
      mirror = acquireNativeCompositeMirror({ maxDim: 1280, fps: 30 });
      document.addEventListener('visibilitychange', followVisibility);
    }
    refreshSourceCanvas();
    requestAnimationFrame(refreshSourceCanvas);
    sourceCanvasPoll = setInterval(refreshSourceCanvas, 250);
    window.addEventListener('beforeunload', notifyClosing);
  });

  /** Minimised or hidden: stop pulling frames from the core until it is seen again. */
  function followVisibility() {
    if (!useNativeMirror) return;
    refreshSourceCanvas();
  }

  onDestroy(() => {
    document.removeEventListener('visibilitychange', followVisibility);
    stopSceneSync?.();
    stopSceneSync = null;
    mirror?.release();
    mirror = null;
    sharedFeed?.dispose();
    window.removeEventListener('beforeunload', notifyClosing);
    if (sourceCanvasPoll) {
      clearInterval(sourceCanvasPoll);
      sourceCanvasPoll = null;
    }
    destroyStateBroadcast();
  });

  function notifyClosing() {
    invoke('projection_sim_window_closing').catch(() => { /* main window may already be gone */ });
  }

  function closeWindow() {
    invoke('projection_sim_window_closing').catch(() => window.close());
  }
</script>

<div class="projection-sim-window">
  {#if !useNativeMirror}
    <div class="projection-sim-source" aria-hidden="true">
      <Canvas bind:this={canvasComponent} />
    </div>
  {/if}
  <ProjectionSimulatorPanel
    {sourceCanvas}
    {sharedFeed}
    onClose={closeWindow}
    nativeWindowMode={true}
  />
</div>

<style>
  :global(html), :global(body) {
    margin: 0;
    width: 100%;
    height: 100%;
    background: var(--ga-void, #05070b);
    overflow: hidden;
  }

  .projection-sim-window {
    position: fixed;
    inset: 0;
    background: var(--ga-void, #05070b);
    overflow: hidden;
  }

  .projection-sim-source {
    position: absolute;
    inset: 0;
    z-index: 0;
    opacity: 0;
    pointer-events: none;
  }

  .projection-sim-source :global(.canvas-wrapper),
  .projection-sim-source :global(.canvas-container),
  .projection-sim-source :global(.main-canvas) {
    width: 100% !important;
    height: 100% !important;
  }
</style>
