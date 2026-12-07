<script lang="ts">
  import { onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import { mainOutputRaster } from '$lib/stores/screenOutputStatus';
  import { liveOutputDisplay, resolveDisplayForSurface } from '$lib/output/displayAssignment';
  import { invoke, isDesktopApp, isMac, isWindows } from '$lib/bridge';
  import { getConnectedDisplays } from '$lib/output/screenConnect';
  import {
    getNativeRendererCapabilities,
    getNativeRendererReadinessReport,
    getNativeRendererStatus,
    setNativeRendererOutputWindow,
    startNativeRenderer,
  } from '$lib/api/native-renderer';
  import type { RenderEngine } from '../renderer/engine';
  import { NATIVE_ENGINE_ONLY, settings } from '../stores/settings';
  import { project } from '../stores/layers';
  import {
    inferNativeGraphRuntimeFlags,
    updateNativeRendererRuntimeFromStartup,
  } from '../stores/nativeRenderer';

  export let isOpen = false;
  export let onClose: () => void = () => {};
  // Reference to the main canvas engine (kept for API compatibility)
  export let mainEngine: RenderEngine | null = null;

  const NATIVE_OUTPUT_READY_WAIT_MS = 1500;
  const NATIVE_OUTPUT_ACTIVE_WAIT_MS = 5000;
  const NATIVE_OUTPUT_FIRST_FRAME_WAIT_MS = 30000;
  const NATIVE_OUTPUT_READY_POLL_MS = 40;
  // Only notices the operator closing the native output window (the button
  // state follows); a status RPC four times a second for the whole session
  // bought nothing a second's delay costs.
  const NATIVE_OUTPUT_MONITOR_MS = 1000;
  let nativeOutputMonitor: ReturnType<typeof setInterval> | null = null;
  /** The window settings the output was opened with, and the core process
   *  (core_instance) holding that window. A core that restarts after a GPU
   *  fault comes back without the window; the monitor opens it on the new one. */
  let nativeOutputWindowConfig: Parameters<typeof setNativeRendererOutputWindow>[0] | null = null;
  let nativeOutputCoreInstance: number | undefined;
  let nativeOutputReattaching = false;

  // NOTE: rotation / cropRegion / showCursor used to be props bound from
  // App.svelte. They now live in $settings.output and reach the output
  // window via the BroadcastChannel state-sync, applied as CSS on the
  // output canvas. The thin shims below stay for any external callers
  // (admin panel, MIDI mapping, etc.) that still call them by name.

  export function setRotation(deg: number) {
    const norm = (((deg % 360) + 360) % 360) as 0 | 90 | 180 | 270;
    settings.update(s => ({ ...s, output: { ...s.output, outputRotation: norm } }));
  }

  export function setCropRegion(region: { x: number; y: number; width: number; height: number }) {
    settings.update(s => ({
      ...s,
      output: {
        ...s.output,
        outputCropX: region.x,
        outputCropY: region.y,
        outputCropWidth: region.width,
        outputCropHeight: region.height,
      },
    }));
  }

  export function setShowCursor(show: boolean) {
    settings.update(s => ({ ...s, output: { ...s.output, outputShowCursor: show } }));
  }

  export function toggleCursor() {
    let next = false;
    settings.update(s => {
      next = !(s.output.outputShowCursor ?? false);
      return { ...s, output: { ...s.output, outputShowCursor: next } };
    });
    return next;
  }

  // Update cursor position from main viewport (normalized 0-1 coordinates)
  export function updateCursorPosition(x: number, y: number) {
    // Cursor position forwarding can be added later
  }

  // Clear cursor when mouse leaves the main viewport
  export function clearCursor() {
    // Cursor clearing can be added later
  }

  // Read the output-transport flags once at the call site. Desktop native
  // builds are locked to the Rust/wgpu managed output path; the WebGPU/WebRTC
  // routes remain available only in non-native builds for comparison work.
  // The settings still live under `experimental` for migration stability.
  function readOutputTransports(): {
    webRTC: boolean;
    zeroCopy: boolean;
    nativeCore: boolean;
  } {
    if (NATIVE_ENGINE_ONLY && isDesktopApp) {
      return { webRTC: false, zeroCopy: false, nativeCore: true };
    }
    const s = get(settings);
    return {
      webRTC: !!s.experimental?.outputWebRTC,
      zeroCopy: !!s.experimental?.outputZeroCopy,
      nativeCore: !!s.experimental?.outputNativeCore,
    };
  }

  // Open output window — opens a draggable window (double-click to fullscreen)
  export async function openPopup(preferExternal: boolean = true): Promise<boolean> {
    const { webRTC, zeroCopy, nativeCore } = readOutputTransports();
    if (nativeCore) {
      return openNativeCoreOutput(preferExternal, false);
    }
    if (zeroCopy) {
      await openPopupZeroCopy(preferExternal);
      return true;
    }
    const transportTag = webRTC ? ' [WebRTC]' : '';
    try {
      // Get available displays from Electron
      const displays: any[] = await invoke('get_displays');
      // The display assigned to Live Output (or auto), like the sims.
      const target: any = liveOutputDisplay(displays, get(settings).output.displayAssignments, preferExternal)
        ?? displays[0];

      // Open at 1280x720 centered on the target display (not full size)
      const bounds = target.bounds || target;
      const winW = Math.min(1280, bounds.width);
      const winH = Math.min(720, bounds.height);
      const x = bounds.x + Math.round((bounds.width - winW) / 2);
      const y = bounds.y + Math.round((bounds.height - winH) / 2);

      await invoke('create_output_window', {
        width: winW, height: winH, x, y,
        fullscreen: false,
        displayId: target.id,
        experimentalWebRTC: webRTC,
        experimentalZeroCopy: false, // legacy path only
      });
      isOpen = true;
      console.log(`[Output] Window opened on display "${target.label}" (${winW}x${winH})${transportTag}`);
      return true;
    } catch (error) {
      console.error('Failed to create output window:', error);
      // Fallback: open without display info
      try {
        await invoke('create_output_window', {
          width: 1280, height: 720,
          x: 100, y: 100,
          fullscreen: false,
          experimentalWebRTC: webRTC,
          experimentalZeroCopy: false,
        });
        isOpen = true;
        return true;
      } catch (e2) {
        alert('Could not open output window: ' + e2);
        return false;
      }
    }
  }

  // Zero-copy path: open the output window via window.open() so it
  // lives in the SAME renderer process as the editor (Chromium routes
  // same-origin window.open to the same renderer). This is the only
  // way to get true zero-copy VideoFrame transfer between editor and
  // output — cross-process Mojo IPC silently drops GpuMemoryBuffer
  // handles for generic MessagePort transfers.
  //
  // Flow:
  //   1. Pre-stage placement config with main process via IPC. The
  //      setWindowOpenHandler in main.js reads + clears it on the
  //      next matching window.open call.
  //   2. window.open(url, name, features) — Chromium creates the new
  //      BrowserWindow in the same renderer process and returns a
  //      Window proxy. main.js's did-create-window listener captures
  //      the BrowserWindow into the global `outputWindow` so existing
  //      placement IPCs (toggle fullscreen, move, close) keep working.
  //   3. Hand the Window proxy to the presenter via attachOutputWindow.
  //      The presenter listens for the output's 'ready' message and
  //      establishes the local MessageChannel from there.
  async function openPopupZeroCopy(preferExternal: boolean) {
    try {
      const displays: any[] = await invoke('get_displays');
      /*
       * The shared resolver, so Live Output does not silently take the screen
       * Stage Sim or Map Sim has been assigned. preferExternal only decides
       * whether we look past the primary at all.
       */
      let target = displays[0];
      if (preferExternal) {
        const assigned = resolveDisplayForSurface(
          displays as never,
          get(settings).output.displayAssignments,
          'liveOutput',
        );
        if (assigned) target = assigned;
      }
      const bounds = target.bounds || target;
      const winW = Math.min(1280, bounds.width);
      const winH = Math.min(720, bounds.height);
      const x = bounds.x + Math.round((bounds.width - winW) / 2);
      const y = bounds.y + Math.round((bounds.height - winH) / 2);

      // 1) Pre-stage placement config so setWindowOpenHandler knows
      // where to put the new BrowserWindow.
      await invoke('configure_next_output_window', {
        displayId: target.id,
        width: winW,
        height: winH,
        x, y,
        fullscreen: false,
      });

      // 2) Open the window via the renderer. URL is the current
      // origin + ?mode=webgpu-display, which Vite serves for dev and
      // file:// resolves correctly for prod. setWindowOpenHandler
      // gates on the URL pattern; non-matching URLs are denied.
      const url = new URL(window.location.href);
      url.search = '?mode=webgpu-display';
      // Window features hint to Chromium; Electron's setWindowOpenHandler
      // will override these anyway with overrideBrowserWindowOptions.
      const features = `popup=true,width=${winW},height=${winH},left=${x},top=${y}`;
      const newWin = window.open(url.toString(), 'ga-output', features);
      if (!newWin) {
        alert('Output window failed to open. Check Chromium popup-blocker behavior.');
        return;
      }
      isOpen = true;
      console.log(`[Output] Window opened on display "${target.label}" (${winW}x${winH}) [WebGPU zero-copy]`);

      // 3) Tell the presenter to attach to this window. The presenter
      // already has the editor canvas (registerEditorCanvas was called
      // from Canvas.svelte at mount). Once the new window's
      // OutputSharedTextureDisplayApp signals 'output-ready', the
      // presenter establishes the MessageChannel and starts pumping.
      const { attachOutputWindow } = await import('$lib/sync/outputSharedTexturePresenter');
      attachOutputWindow(newWin);
    } catch (err) {
      console.error('[Output] zero-copy open failed:', err);
      alert('Could not open zero-copy output window: ' + ((err as any)?.message ?? err));
    }
  }

  async function openNativeCoreOutput(preferExternal: boolean, fullscreen: boolean): Promise<boolean> {
    // How long each step of opening takes, in the log: an output that is
    // slow to appear on one machine can be traced to the step that waits.
    const openedAt = performance.now();
    const marks: string[] = [];
    const mark = (step: string) => marks.push(`${step} ${Math.round(performance.now() - openedAt)}ms`);
    try {
      // The copy display events keep current (App has usually just read it to
      // see which surface yields the display), else a fresh read.
      const displays: any[] = await getConnectedDisplays();
      // The display chosen for Live Output in its display menu, or auto. This
      // used to be the first non-primary display the OS listed, whatever had
      // been assigned.
      const target: any = liveOutputDisplay(displays, get(settings).output.displayAssignments, preferExternal)
        ?? displays[0];

      const bounds = target?.bounds || target || { x: 100, y: 100, width: 1280, height: 720 };
      const displayX = bounds.x ?? 100;
      const displayY = bounds.y ?? 100;
      const displayW = bounds.width ?? 1280;
      const displayH = bounds.height ?? 720;
      const winW = fullscreen ? displayW : Math.min(1280, displayW);
      const winH = fullscreen ? displayH : Math.min(720, displayH);
      const x = fullscreen ? displayX : displayX + Math.round((displayW - winW) / 2);
      const y = fullscreen ? displayY : displayY + Math.round((displayH - winH) / 2);

      const status = await ensureNativeCoreReady(winW, winH);
      mark('core ready');
      if (!status) {
        console.warn(
          '[Output] Native render-core output requested but the core is not ready. No fallback output was opened.',
        );
        if (NATIVE_ENGINE_ONLY && typeof window !== 'undefined') {
          window.alert('Native output is not ready yet. Check Settings > Performance > Native runtime for the output-driver blocker.');
        }
        return false;
      }

      const windowConfig = {
        title: 'Ghost Arcade Native Output',
        label: 'Ghost Arcade Native Output',
        width: winW,
        height: winH,
        x,
        y,
        fullscreen,
        attached: true,
        visible: true,
        decorations: !fullscreen,
        resizable: !fullscreen,
      };
      const configuredStatus = await setNativeRendererOutputWindow(windowConfig);
      nativeOutputWindowConfig = windowConfig;
      nativeOutputCoreInstance = configuredStatus?.core_instance;
      mark('window set');
      // The runtime panel shows the new window state with the capabilities
      // and readiness just read by ensureNativeCoreReady (no second round).
      void publishNativeRuntimeHandshake(configuredStatus, true).catch(() => {});
      const expectedLayerCount = expectedNativeOutputLayerCount();
      requestNativeOutputSceneResync('managed-output-open');

      const activeStatus = nativeManagedOutputIsActive(configuredStatus, expectedLayerCount)
        ? configuredStatus
        : await waitForNativeManagedOutputActive(expectedLayerCount);
      if (!nativeManagedOutputIsActive(activeStatus, expectedLayerCount)) {
        console.warn(
          `[Output] Native render-core output did not present the app scene. Closing native output because no fallback output is available. ${nativeOutputActivationDetail(activeStatus, expectedLayerCount)}`,
        );
        if (activeStatus) await publishNativeRuntimeHandshake(activeStatus, true).catch(() => {});
        await setNativeRendererOutputWindow({ attached: false, visible: false }).catch(() => {});
        isOpen = false;
        if (NATIVE_ENGINE_ONLY && typeof window !== 'undefined') {
          window.alert(`Native output did not present the app scene. ${nativeOutputActivationDetail(activeStatus, expectedLayerCount)}`);
        }
        return false;
      }

      mark('first frame');
      nativeOutputCoreInstance = activeStatus?.core_instance ?? nativeOutputCoreInstance;
      if (activeStatus) void publishNativeRuntimeHandshake(activeStatus).catch(() => {});
      isOpen = true;
      // A phone can auto-map this output directly when no Screen is open (one projector, no Screens setup).
      const scale = Number(target?.scaleFactor) > 0 ? Number(target.scaleFactor) : 1;
      mainOutputRaster.set({ width: Math.round(winW * scale), height: Math.round(winH * scale) });
      startNativeOutputMonitor();
      if (expectedLayerCount > 0 && Number(activeStatus?.output_last_presented_layer_count ?? 0) <= 0) {
        console.warn(`[Output] Opened before the scene reached it: ${nativeOutputActivationDetail(activeStatus, expectedLayerCount)}`);
      }
      console.log(
        `[Output] Native render-core output opened on display "${target?.label || target?.id || 'default'}" (${winW}x${winH}) in ${Math.round(performance.now() - openedAt)}ms: ${marks.join(', ')}`,
      );
      return true;
    } catch (err) {
      console.warn('[Output] Native render-core output failed. No fallback output was opened:', err);
      return false;
    }
  }

  /** The capabilities and readiness last read, reused for a status-only
   *  update while the output opens. */
  let lastRuntimeHandshake: {
    capabilities: Awaited<ReturnType<typeof getNativeRendererCapabilities>> | null;
    readiness: Awaited<ReturnType<typeof getNativeRendererReadinessReport>> | null;
  } | null = null;

  async function publishNativeRuntimeHandshake(
    status: Awaited<ReturnType<typeof getNativeRendererStatus>>,
    reuse = false,
  ) {
    const [capabilities, readiness] = reuse && lastRuntimeHandshake
      ? [lastRuntimeHandshake.capabilities, lastRuntimeHandshake.readiness]
      : await Promise.all([
        getNativeRendererCapabilities().catch(() => null),
        getNativeRendererReadinessReport().catch(() => null),
      ]);
    lastRuntimeHandshake = { capabilities, readiness };
    const graphFlags = inferNativeGraphRuntimeFlags(capabilities, readiness);
    updateNativeRendererRuntimeFromStartup(
      status,
      readiness,
      capabilities,
      graphFlags.graphCatalogComplete,
      graphFlags.nativeGraphSourceFrames,
    );
    return { capabilities, readiness };
  }

  function nativeOutputDriverReady(
    readiness: Awaited<ReturnType<typeof getNativeRendererReadinessReport>> | null | undefined,
  ): boolean {
    return !!readiness?.modes?.output_driver?.ok;
  }

  function nativeOutputDriverNotReadyDetail(
    readiness: Awaited<ReturnType<typeof getNativeRendererReadinessReport>> | null | undefined,
  ): string {
    const mode = readiness?.modes?.output_driver;
    if (mode?.detail) return mode.detail;
    const blocker = readiness?.modes?.full_v2?.blockers?.[0] || readiness?.blockers?.[0];
    return blocker || 'native output driver readiness report is unavailable';
  }

  async function waitForNativeCoreReady(deadlineMs = NATIVE_OUTPUT_READY_WAIT_MS) {
    const startedAt = Date.now();
    let last = await getNativeRendererStatus().catch(() => null);
    while (last?.running && !last.backend_ready && Date.now() - startedAt < deadlineMs) {
      await new Promise((resolve) => setTimeout(resolve, NATIVE_OUTPUT_READY_POLL_MS));
      last = await getNativeRendererStatus().catch(() => null);
    }
    return last;
  }

  /**
   * The output is open once its window presents frames healthily. The
   * mapping project's visible-layer count is not the scene in VJ mode or a
   * stopped show, and requiring it closed a working output after 5 seconds;
   * a frame without the scene yet is only logged (see openNativeCoreOutput).
   */
  function nativeManagedOutputIsActive(
    status: Awaited<ReturnType<typeof getNativeRendererStatus>> | null | undefined,
    _expectedLayerCount = expectedNativeOutputLayerCount(),
  ): boolean {
    return !!(
      status?.running &&
      status.backend_ready &&
      status.output_window_attached &&
      status.output_swapchain_ready &&
      status.output_present_healthy &&
      Number(status.swapchain_presented ?? 0) > 0
    );
  }

  function nativeOutputActivationDetail(
    status: Awaited<ReturnType<typeof getNativeRendererStatus>> | null | undefined,
    expectedLayerCount = expectedNativeOutputLayerCount(),
  ): string {
    if (!status) return 'No status was returned from the native render-core.';
    if (!status.running) return 'Native render-core is not running.';
    if (!status.backend_ready) return status.last_frame_error || 'Native render-core backend is not ready.';
    if (!status.output_window_attached) return 'Native output window is detached.';
    if (Number(status.swapchain_presented ?? 0) <= 0) {
      return `No native frames presented yet; last=${status.swapchain_last_present_result || 'none'}.`;
    }
    if (expectedLayerCount > 0 && Number(status.output_last_presented_layer_count ?? 0) <= 0) {
      return `Native output presented frames, but the last frame had no scene layers; app expected ${expectedLayerCount}.`;
    }
    if (!status.output_swapchain_ready) {
      return `Native output swapchain is not ready; last=${status.swapchain_last_present_result || 'none'}.`;
    }
    if (!status.output_present_healthy) {
      return `Native output present is unhealthy after ${status.output_present_consecutive_failures ?? 0} consecutive failure(s); last=${status.swapchain_last_present_result || 'none'}.`;
    }
    return 'Native output status did not satisfy the active-present gate.';
  }

  async function waitForNativeManagedOutputActive(
    expectedLayerCount = expectedNativeOutputLayerCount(),
    deadlineMs = NATIVE_OUTPUT_ACTIVE_WAIT_MS,
  ): Promise<Awaited<ReturnType<typeof getNativeRendererStatus>> | null> {
    const startedAt = Date.now();
    let last = await getNativeRendererStatus().catch(() => null);
    // A slow GPU (or a heavy scene compiling its pipelines) can take longer
    // than the normal wait to present its first frame. While the window is
    // attached and nothing has failed yet, keep waiting up to the longer limit.
    const stillWarming = (s: typeof last) =>
      !!s?.output_window_attached &&
      Number(s.swapchain_presented ?? 0) <= 0 &&
      Number(s.output_present_consecutive_failures ?? 0) === 0;
    while (
      last?.running &&
      last.backend_ready &&
      !nativeManagedOutputIsActive(last, expectedLayerCount) &&
      (Date.now() - startedAt < deadlineMs ||
        (stillWarming(last) && Date.now() - startedAt < NATIVE_OUTPUT_FIRST_FRAME_WAIT_MS))
    ) {
      await new Promise((resolve) => setTimeout(resolve, NATIVE_OUTPUT_READY_POLL_MS));
      last = await getNativeRendererStatus().catch(() => null);
    }
    return last;
  }

  function expectedNativeOutputLayerCount(): number {
    const p = get(project);
    return (p.layers ?? []).filter((layer: any) =>
      layer?.visible !== false && Number(layer?.opacity ?? 1) > 0,
    ).length;
  }

  function requestNativeOutputSceneResync(reason: string) {
    window.dispatchEvent(new CustomEvent('ghost:native-output-scene-resync', {
      detail: { reason },
    }));
  }

  async function ensureNativeCoreReady(fallbackWidth: number, fallbackHeight: number): Promise<boolean> {
    const existing = await waitForNativeCoreReady();
    if (existing?.backend_ready) {
      const handshake = await publishNativeRuntimeHandshake(existing).catch(() => null);
      if (!nativeOutputDriverReady(handshake?.readiness)) {
        console.warn(
          `[Output] Native render-core backend is ready but output driver gates are not: ${nativeOutputDriverNotReadyDetail(handshake?.readiness)}`,
        );
        return false;
      }
      return true;
    }
    if (existing?.running) {
      console.warn('[Output] Native render-core is running but not ready:', existing.last_frame_error ?? existing);
      return false;
    }

    const p = get(project);
    const width = Math.max(1, Math.round(p.width || fallbackWidth || 1920));
    const height = Math.max(1, Math.round(p.height || fallbackHeight || 1080));
    const backend = isMac ? 'metal' : isWindows ? 'd3d12' : 'vulkan';
    const decodeBackend = isWindows ? 'ffmpeg_d3d11va' : 'ffmpeg_software';

    await startNativeRenderer({
      backend,
      decode_backend: decodeBackend,
      width,
      height,
      target_fps: 60,
      present_mode: 'immediate',
      allow_tearing: false,
      max_frame_latency: 2,
      use_waitable_object: true,
      native_quality_policy: 'auto',
    });

    const started = await getNativeRendererStatus().catch(() => null);
    if (!started?.backend_ready) {
      console.warn('[Output] Native render-core did not become ready after start:', started?.last_frame_error ?? started);
      return false;
    }
    const handshake = await publishNativeRuntimeHandshake(started).catch(() => null);
    if (!nativeOutputDriverReady(handshake?.readiness)) {
      console.warn(
        `[Output] Native render-core started but output driver gates are not ready: ${nativeOutputDriverNotReadyDetail(handshake?.readiness)}`,
      );
      return false;
    }
    return true;
  }

  async function reattachNativeOutputWindow(coreInstance: number | undefined): Promise<void> {
    if (nativeOutputReattaching || !nativeOutputWindowConfig) return;
    nativeOutputReattaching = true;
    try {
      const status = await getNativeRendererStatus().catch(() => null);
      // Not ready yet: the next monitor tick tries again.
      if (!isOpen || !status?.backend_ready) return;
      const configured = await setNativeRendererOutputWindow(nativeOutputWindowConfig);
      if (!configured?.output_window_attached) return;
      nativeOutputCoreInstance = configured.core_instance ?? coreInstance;
      requestNativeOutputSceneResync('core-restart');
      console.log('[Output] Live Output window reopened on the restarted render core');
    } catch (err) {
      console.warn('[Output] Could not reopen the Live Output window on the restarted render core:', err);
    } finally {
      nativeOutputReattaching = false;
    }
  }

  function stopNativeOutputMonitor(): void {
    if (nativeOutputMonitor !== null) clearInterval(nativeOutputMonitor);
    nativeOutputMonitor = null;
  }

  function startNativeOutputMonitor(): void {
    stopNativeOutputMonitor();
    nativeOutputMonitor = setInterval(() => {
      void getNativeRendererStatus()
        .then((status) => {
          if (!isOpen) return;
          if (status.output_window_attached) {
            nativeOutputCoreInstance = status.core_instance;
            return;
          }
          // A new core process (restarted after a GPU fault) has no window
          // yet: give it the output again instead of treating it as closed.
          if (nativeOutputWindowConfig && status.core_instance !== nativeOutputCoreInstance) {
            void reattachNativeOutputWindow(status.core_instance);
            return;
          }
          stopNativeOutputMonitor();
          isOpen = false;
          onClose();
        })
        .catch(() => {});
    }, NATIVE_OUTPUT_MONITOR_MS);
  }

  // Open fullscreen on external monitor (or primary if no external)
  export async function openFullscreenExternal(): Promise<boolean> {
    const { webRTC, zeroCopy, nativeCore } = readOutputTransports();
    if (nativeCore) {
      return openNativeCoreOutput(true, true);
    }
    if (zeroCopy) {
      // Reuse the openPopup zero-copy path with a fullscreen flag.
      // Need to also pre-stage the fullscreen bit in the placement
      // config so setWindowOpenHandler picks the entire display
      // bounds and sets fullscreen:true on the BrowserWindow options.
      try {
        const displays: any[] = await invoke('get_displays');
        const target: any = liveOutputDisplay(displays, get(settings).output.displayAssignments, true)
          ?? displays[0];
        await invoke('configure_next_output_window', {
          displayId: target.id,
          fullscreen: true,
        });
        const url = new URL(window.location.href);
        url.search = '?mode=webgpu-display';
        const newWin = window.open(url.toString(), 'ga-output', 'popup=true');
        if (!newWin) {
          alert('Output window failed to open. Check Chromium popup-blocker behavior.');
          return false;
        }
        isOpen = true;
        console.log(`[Output] Fullscreen on display ${target.label || target.id} [WebGPU zero-copy]`);
        const { attachOutputWindow } = await import('$lib/sync/outputSharedTexturePresenter');
        attachOutputWindow(newWin);
        return true;
      } catch (err) {
        console.error('[Output] zero-copy fullscreen open failed:', err);
        return false;
      }
    }
    const transportTag = webRTC ? ' [WebRTC]' : '';
    try {
      const result: any = await invoke('output_fullscreen_external', { experimentalWebRTC: webRTC, experimentalZeroCopy: false });
      isOpen = true;
      console.log(`[Output] Fullscreen on display ${result.displayId}, external=${result.isExternal}${transportTag}`);
      return true;
    } catch (error) {
      console.error('Failed to open fullscreen output:', error);
      return false;
    }
  }

  // Toggle fullscreen on existing output window
  export async function toggleFullscreen() {
    try {
      if (NATIVE_ENGINE_ONLY && isDesktopApp) {
        close();
        return false;
      }
      return await invoke('output_toggle_fullscreen');
    } catch (error) {
      console.error('Failed to toggle fullscreen:', error);
      return false;
    }
  }

  // Open output fullscreen in current window (local fallback)
  export function openFullscreen(containerEl: HTMLElement) {
    if (containerEl.requestFullscreen) {
      containerEl.requestFullscreen();
    }
  }

  export function close() {
    stopNativeOutputMonitor();
    invoke('close_output_window').catch(() => {});
    setNativeRendererOutputWindow({ attached: false, visible: false }).catch(() => {});
    nativeOutputWindowConfig = null;
    nativeOutputCoreInstance = undefined;
    mainOutputRaster.set(null);
    isOpen = false;
    onClose();
  }

  onDestroy(() => {
    close();
  });
</script>
