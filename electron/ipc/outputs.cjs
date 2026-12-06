'use strict';

// Outputs: the output window, displays, WLED, PixelMap, PJLink, NDI, Spout/Syphon, preview and deck monitors.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { BrowserWindow, ipcMain, screen } = require('electron');

function register(ctx) {
  const { ALLOW_CPU_TEXTURE_SHARE_FALLBACK, atlasState, attachNativeEditorPreview,
    broadcastPreviewMonitorState, buildWLEDRealtimePacket, canPublishNativeOutputTextureShare,
    clampAtlasDim, clearPreviewMonitorReopenTimer, closePreviewMonitorWindow, configureAtlasSenders,
    createOutputWindow, createSpoutOsrWindow, createSpoutSender, deckMonitorAttachedNames,
    detachNativeEditorPreview, getNativePreviewStatus, getNdiLoadStatus,
    getReceiverTextureInfoSupport, getTextureShareLoadStatus, getTextureShareSenderMode,
    integerHandleBuffer, isMac, isOutputFullScreen, listSpoutSenders, loadNativePreviewAddon,
    loadNdiAddon, loadSpoutAddon, nativePreviewAddonRect, ndiOutputStatus, ndiReceivers, ndiSenders,
    normalizeNativePreviewRect, normalizeSharedTextureHandle, notifyMainWindowOsrStatus,
    openPreviewMonitor, pixelMapRoute, pjlinkClient, pjlinkCredentials, placePreviewMonitorTiles,
    previewMonitorPublicState, receiveSpoutTextureInfo, setOutputFullScreen,
    sharedTextureHandlePayload, startCoreTextureShare, startDeckMonitorPump,
    startNativeOutputTextureSharePromotion, startNativeOutputTextureSharePump, startNdiOutput,
    startOsrPaintPump, startOsrWatchdog, startSliceSenders, startSpoutReceiver, stopDeckMonitorPump,
    stopNdiOutput, stopSliceSenders, stopSpoutReceiver, stopSpoutSender, textureShareLabel,
    textureSharePlatform, updateNativeEditorPreview, wledRoute } = ctx;
  // Live state, read and set through main.js: ctx.atlasOsrWindow ctx.atlasOutput
  // ctx.coreSliceSendersActive ctx.coreSliceSendersState ctx.coreTextureShareActive ctx.mainWindow
  // ctx.nativeOutputTextureShareActive ctx.nativeOutputTextureShareFailCount
  // ctx.nativeOutputTextureShareLastPublishedFrame ctx.nativeOutputTextureSharePromoteAttempts
  // ctx.nativeOutputTextureSharePromoteTimer ctx.nativeOutputTextureSharePromotionReason
  // ctx.nativeOutputTextureShareWaitingForFrame ctx.nativePreviewAddon
  // ctx.nativePreviewAddonLoadError ctx.nativePreviewDomeViewWanted
  // ctx.nativePreviewNextTexturePollAt ctx.ndiOutputPumpLastError ctx.osrActive
  // ctx.osrFailureReason ctx.osrFrameCount ctx.osrLastLogTime ctx.outputWindow
  // ctx.pendingOutputWindowConfig ctx.pendingOutputWindowConfigTimer ctx.previewMonitorDecks
  // ctx.previewMonitorWanted ctx.previewMonitorWindow ctx.spoutAddon ctx.spoutAddonLoadError
  // ctx.spoutCpuFallbackWarned ctx.spoutFrameCount ctx.spoutLastLogTime ctx.spoutOsrWindow
  // ctx.spoutOutput ctx.spoutReceiver ctx.spoutReceiverName ctx.spoutSendActive
  // ctx.spoutSendCreating ctx.spoutSendH ctx.spoutSendName ctx.spoutSendW

  // --- WLED ---
  // Realtime DRGB packets sent over UDP to WLED controllers on the
  // local network. Sockets are cached per-controller-id so we don't
  // recreate one per frame; the renderer holds the lifecycle by
  // calling wled_close_socket when a controller is removed.
  //
  // DRGB packet format (WLED protocol 2):
  //   [0]    = 2          (protocol id)
  //   [1]    = 2          (timeout in seconds; return to normal when frames stop)
  // 255 would hold realtime indefinitely; use a finite timeout for clean shutdown.
  //   [2..]  = R,G,B,R,G,B,...  for each LED (max ~490 LEDs per packet)
  //
  // For >490 LEDs we'd need DNRGB (protocol 4) with a 16-bit start
  // index — v1 doesn't bother since most installs are under that.
  ipcMain.handle('wled_send_frame', async (_, { controllerId, ip, port, pixels, name }) => {
    if (!ip || !pixels || pixels.length === 0) return { ok: false, error: 'missing ip or pixels' };
    // pixels arrives as a Buffer (Node serializes Uint8Array → Buffer
    // across IPC). Either way the bytes are R,G,B triples already
    // packed by the renderer.
    let packet;
    try { packet = buildWLEDRealtimePacket(pixels); }
    catch (error) { return { ok: false, error: error.message }; }
    const udpPort = port ?? 21324;
    if (!Number.isInteger(udpPort) || udpPort < 1 || udpPort > 65535) return { ok: false, error: 'Invalid WLED UDP port' };
    // Backpressure, reconnection and drop detection live in wled-link.cjs;
    // a controller the render core was sending is taken back first.
    return wledRoute.send({ controllerId: String(controllerId), ip: String(ip), port: udpPort, name: typeof name === 'string' ? name : undefined, packet });
  });

  ipcMain.handle('wled_close_socket', async (_, { controllerId }) => {
    wledRoute.close(String(controllerId));
    return { ok: true };
  });

  ipcMain.handle('wled_link_status', () => wledRoute.list());
  // The render core samples and sends the controllers the editor offers it
  // (src/lib/wled/corePlan.ts); wled-route.cjs decides and hands back.
  ipcMain.handle('wled_core_configure', async (_, plan) => wledRoute.configure(plan));
  ipcMain.handle('wled_core_stop', async () => wledRoute.stop());
  ipcMain.handle('wled_get_stats', async () => wledRoute.stats());

  // --- Art-Net / sACN pixel mapping ---
  // The renderer packs whole DMX universes; pixelmap-output.cjs validates
  // them, caps the rate (60fps max), drops frames under backpressure and
  // keeps sequence numbers. Stop blacks out and terminates every stream.
  // When the render core can, it samples the program output and sends the
  // UDP itself from the plan the renderer sends here on every change
  // (pixelmap-route.cjs decides, and hands output back on any failure).
  ipcMain.handle('pixelmap_core_configure', async (_, plan) => pixelMapRoute.configure(plan));
  ipcMain.handle('pixelmap_send_frame', async (_, frame) => pixelMapRoute.sendFrame(frame));
  ipcMain.handle('pixelmap_stop', async () => pixelMapRoute.stop());
  ipcMain.handle('pixelmap_get_stats', async (_, args) => pixelMapRoute.stats(args));

  // --- PJLink projector control (class 1, TCP 4352) ---
  // One short session per request, serialised per projector. Actions are a
  // fixed vocabulary (power, shutter, input, status); the client builds and
  // validates the wire commands, so the renderer cannot send arbitrary ones.
  // The password comes from the credential store by projector id; the
  // renderer never sends one and never gets one back.
  ipcMain.handle('pjlink_command', async (_, { projectorId, host, port, action, input, timeoutMs } = {}) => {
    if (typeof host !== 'string' || !host.trim()) return { ok: false, error: 'no host', responses: [] };
    return pjlinkClient.run({
      projectorId: typeof projectorId === 'string' ? projectorId : '',
      host: host.trim(),
      port: Number(port) || 4352,
      action,
      input,
      timeoutMs: Math.max(500, Math.min(15000, Number(timeoutMs) || 5000)),
    });
  });
  ipcMain.handle('pjlink_set_password', async (_, { projectorId, password } = {}) => {
    const { ok, persisted, error } = pjlinkCredentials.set(projectorId, password);
    return { ok, persisted, ...(error ? { error } : {}) };
  });
  ipcMain.handle('pjlink_has_password', async (_, { projectorId } = {}) => pjlinkCredentials.has(projectorId));

  ipcMain.handle('ndi_available', () => {
    const a = loadNdiAddon();
    return {
      ...getNdiLoadStatus(),
      available: !!a,
    };
  });
  ipcMain.handle('ndi_create_sender', (_, { name }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false, error: 'NDI not available' };
    try {
      a.createSender({ name });
      ndiSenders.add(name);
      return { ok: true, name };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  ipcMain.handle('ndi_destroy_sender', (_, { name }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false };
    try {
      a.destroySender({ name });
      ndiSenders.delete(name);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  ipcMain.handle('ndi_send_image', (_, { name, data, width, height }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false };
    try {
      // data arrives as Buffer (Node automatically deserializes
      // structured-cloned Uint8Array). Addon expects Buffer<uint8_t>.
      a.sendImage({ name, data, width, height });
      return { ok: true };
    } catch (err) {
      // Log only periodically — a broken sender can spam at frame
      // rate. The renderer handles its own back-pressure via the
      // per-slice in-flight guard.
      return { ok: false, error: String(err.message || err) };
    }
  });
  // Receiver side — discovery + per-source frame pulls. The renderer
  // calls ndi_find_sources on an interval (1-2s) to update the UI
  // list; ndi_receive_frame is polled per-frame for any source the
  // user has bound to a clip.
  ipcMain.handle('ndi_find_sources', () => {
    const a = loadNdiAddon();
    if (!a) return [];
    try { return a.findSources(); }
    catch (err) { console.error('[NDI] findSources:', err.message); return []; }
  });
  // The addon keeps one receiver per source name, and creating one again
  // replaces it. The Media Tray and the Canvas each open the source they
  // show, so the receiver is shared: a second open joins it, and only the
  // last close stops it. Otherwise the second open closed the first's
  // shared texture and either one closing stopped the picture for both.
  ipcMain.handle('ndi_create_receiver', (_, { sourceName }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false, error: 'NDI not available' };
    const users = ndiReceivers.get(sourceName) ?? 0;
    if (users > 0) {
      ndiReceivers.set(sourceName, users + 1);
      return { ok: true };
    }
    try {
      a.createReceiver({ sourceName });
      ndiReceivers.set(sourceName, 1);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  ipcMain.handle('ndi_destroy_receiver', (_, { sourceName }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false };
    const users = ndiReceivers.get(sourceName) ?? 0;
    if (users > 1) {
      ndiReceivers.set(sourceName, users - 1);
      return { ok: true };
    }
    try {
      a.destroyReceiver({ sourceName });
      ndiReceivers.delete(sourceName);
      return { ok: true };
    } catch (err) { return { ok: false, error: String(err.message || err) }; }
  });
  ipcMain.handle('ndi_receive_frame', (_, { sourceName }) => {
    const a = loadNdiAddon();
    if (!a) return null;
    try { return a.receiveFrame({ sourceName }) || null; }
    catch (err) { return null; }
  });
  ipcMain.handle('ndi_receive_texture_info', (_, { sourceName }) => {
    const a = loadNdiAddon();
    if (!a || typeof a.receiveTextureInfo !== 'function') return null;
    try {
      const info = a.receiveTextureInfo({ sourceName });
      if (!info || !info.available) return null;
      // macOS hands back the IOSurface id as bytes. Windows hands back the
      // shared texture's HANDLE in this process as a decimal string, which
      // becomes the same 8-byte buffer the camera addon gives, so it is
      // duplicated into the render core like any other DXGI frame.
      const handle = normalizeSharedTextureHandle(info.handle) ?? integerHandleBuffer(info.handle);
      const handlePayload = sharedTextureHandlePayload(handle);
      if (!handlePayload) return null;
      const platform = String(info.platform || (isMac ? 'iosurface' : 'dxgi'));
      const format = Number(info.format);
      return {
        available: true,
        platform,
        senderName: String(info.senderName || sourceName || ''),
        width: Number(info.width || 0),
        height: Number(info.height || 0),
        // DXGI_FORMAT_B8G8R8A8_UNORM is 87; the Windows addon names it instead.
        format: Number.isFinite(format) && format > 0 ? format : (platform === 'dxgi' ? 87 : 80),
        frame: Number(info.frame || 0),
        updated: true,
        isNewFrame: true,
        handle: handlePayload.handle,
        handleEncoding: handlePayload.handleEncoding,
        handleByteLength: handlePayload.handleByteLength,
      };
    } catch (err) {
      return null;
    }
  });
  // Composite NDI output — pump the native renderer's full-frame
  // composite over NDI (macOS IOSurface CPU tap; see startNdiOutputPump).
  ipcMain.handle('ndi_output_start', async (_, args) => {
    try {
      const result = await startNdiOutput(args || {});
      if (!result.ok) ctx.ndiOutputPumpLastError = result.reason || 'Could not start NDI output';
      return result;
    } catch (err) {
      ctx.ndiOutputPumpLastError = String(err?.message || err);
      return { ok: false, active: false, reason: ctx.ndiOutputPumpLastError };
    }
  });
  ipcMain.handle('ndi_output_stop', () => {
    try { stopNdiOutput(); return { ok: true, active: false }; }
    catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });
  ipcMain.handle('ndi_output_status', async () => {
    try { return await ndiOutputStatus(); }
    catch (err) { return { available: false, active: false, reason: String(err?.message || err) }; }
  });

  // --- Spout (native addon — zero-copy GPU) ---
  ipcMain.handle('spout_is_available', () => {
    const addon = loadSpoutAddon();
    const available = addon !== null;
    console.log(`[IPC] spout_is_available (${textureShareLabel}):`, available, ctx.spoutAddonLoadError || '');
    return available;
  });

  // Return which texture sharing system is in use
  ipcMain.handle('texture_share_info', () => {
    loadSpoutAddon();
    return getTextureShareLoadStatus();
  });

  ipcMain.handle('spout_list_senders', () => {
    return listSpoutSenders();
  });

  ipcMain.handle('spout_start_sender', async (_, { name, width, height }) => {
    const requestedName = name || 'ghostArcade';

    // If sender is already active or being created, return existing state
    if ((ctx.spoutSendActive && (ctx.spoutOutput || ctx.coreTextureShareActive)) || ctx.spoutSendCreating) {
      console.log('[IPC] spout_start_sender: already active/creating, skipping');
      return {
        success: true,
        name: ctx.spoutSendName,
        width: width || 1920,
        height: height || 1080,
        mode: getTextureShareSenderMode(),
        cpuFallbackAllowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
      };
    }

    console.log('[IPC] spout_start_sender:', { name: requestedName, width, height });
    ctx.spoutSendCreating = true;
    const targetWidth = width || 1920;
    const targetHeight = height || 1080;
    if (await startCoreTextureShare(requestedName)) {
      ctx.spoutSendActive = true;
      ctx.spoutSendName = requestedName;
      ctx.spoutSendW = targetWidth;
      ctx.spoutSendH = targetHeight;
      ctx.spoutSendCreating = false;
      const result = {
        success: true,
        name: requestedName,
        width: targetWidth,
        height: targetHeight,
        mode: getTextureShareSenderMode(),
        cpuFallbackAllowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
      };
      console.log('[IPC] spout_start_sender result:', JSON.stringify(result));
      return result;
    }
    const nativeOutputShare = await canPublishNativeOutputTextureShare();
    const ok = createSpoutSender(requestedName, targetWidth, targetHeight, {
      startOsr: !nativeOutputShare.ok,
    });
    if (ok && nativeOutputShare.ok) {
      const nativePumpStarted = startNativeOutputTextureSharePump(nativeOutputShare.texture);
      if (!nativePumpStarted) {
        console.warn(`[${textureShareLabel} Native] native output pump could not start; falling back to OSR texture share`);
        createSpoutOsrWindow(targetWidth, targetHeight);
        startNativeOutputTextureSharePromotion('native-pump-start-failed');
      }
    } else if (nativeOutputShare.reason) {
      console.log(`[${textureShareLabel} Native] using OSR texture share: ${nativeOutputShare.reason}`);
      if (ok) {
        startNativeOutputTextureSharePromotion(nativeOutputShare.reason);
      }
    }
    ctx.spoutSendCreating = false;
    const result = {
      success: ok,
      name: ctx.spoutSendName,
      width: targetWidth,
      height: targetHeight,
      mode: getTextureShareSenderMode(),
      cpuFallbackAllowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
    };
    console.log('[IPC] spout_start_sender result:', JSON.stringify(result));
    return result;
  });

  ipcMain.handle('spout_stop_sender', () => {
    console.log('[IPC] spout_stop_sender');
    stopSpoutSender();
    return { success: true };
  });

  // CPU path: renderer sends pixel data via IPC for SpoutDX to share
  let spoutDiagCount = 0;
  let spoutSendCallCount = 0;
  ipcMain.handle('spout_send_image', (_, args) => {
    // Unconditional first-call log so we can tell whether the renderer is
    // actually invoking this IPC at all. If this never prints while the
    // sender is supposedly active, the renderer's send-gate isn't firing
    // the invoke() call (store/flag issue, not a native issue).
    if (spoutSendCallCount < 3) {
      console.log(`[IPC] spout_send_image call #${spoutSendCallCount} — spoutSendActive=${ctx.spoutSendActive} spoutOutput=${!!ctx.spoutOutput} osrActive=${ctx.osrActive} nativeOutput=${ctx.nativeOutputTextureShareActive}`);
      spoutSendCallCount++;
    }

    if (ctx.coreTextureShareActive) return true;
    if (!ctx.spoutSendActive || !ctx.spoutOutput) return false;

    // When OSR zero-copy is active, reject CPU readPixels frames —
    // they would stomp on the Spout sender with different resolution/timing
    if (ctx.osrActive || ctx.nativeOutputTextureShareActive) return true;

    if (!ALLOW_CPU_TEXTURE_SHARE_FALLBACK) {
      if (!ctx.spoutCpuFallbackWarned) {
        ctx.spoutCpuFallbackWarned = true;
        console.warn(`[${textureShareLabel}] CPU sendImage rejected — zero-copy is required. Set GA_ALLOW_CPU_TEXTURE_SHARE_FALLBACK=1 or pass --allow-cpu-texture-share to enable the legacy compatibility path for testing.`);
      }
      return false;
    }

    // Validate argument shape before passing to the N-API addon. Malformed
    // args (e.g., a bug in the renderer sending a number instead of a
    // TypedArray) can crash the native binding. Return false on bad input
    // so the renderer's frame-drop counter increments instead of the main
    // process dying.
    if (!args || typeof args !== 'object') return false;
    const { data, width, height } = args;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return false;
    if (width <= 0 || height <= 0 || width > 16384 || height > 16384) return false;
    if (!data || typeof data.length !== 'number' || data.length === 0) return false;

    try {
      // Diagnostic: first 3 frames only
      if (spoutDiagCount < 3) {
        let nonZero = 0;
        const checkLen = Math.min(data.length || 0, 400);
        for (let i = 0; i < checkLen; i++) {
          if (data[i] !== 0) nonZero++;
        }
        console.log(`[${textureShareLabel}] DIAG frame ${spoutDiagCount}: ${width}x${height}, ${data.length} bytes, nonZero=${nonZero}/${checkLen}`);
        spoutDiagCount++;
      }

      // Pass data directly to addon — N-API accepts both Buffer and Uint8Array
      const ok = ctx.spoutOutput.sendImage(data, width, height);

      ctx.spoutFrameCount++;
      const now = Date.now();
      if (now - ctx.spoutLastLogTime > 5000) {
        const elapsed = (now - ctx.spoutLastLogTime) / 1000;
        const fps = ctx.spoutFrameCount / elapsed;
        console.log(`[${textureShareLabel}] SendImage ${width}x${height} @ ${fps.toFixed(1)} fps`);
        ctx.spoutFrameCount = 0;
        ctx.spoutLastLogTime = now;
      }

      return ok;
    } catch (err) {
      console.error(`[${textureShareLabel}] send_image error:`, err.message);
      return false;
    }
  });

  ipcMain.handle('spout_start_receiver', (_, { senderName }) => {
    console.log('[IPC] spout_start_receiver:', senderName);
    try {
      const result = startSpoutReceiver(senderName);
      console.log('[IPC] spout_start_receiver result:', JSON.stringify(result));
      return result;
    } catch (err) {
      console.error('[IPC] spout_start_receiver error:', err.message);
      return { connected: false, error: err.message };
    }
  });

  ipcMain.handle('spout_stop_receiver', (_, { senderName }) => {
    stopSpoutReceiver();
    return { success: true };
  });

  let recvFrameLogCount = 0;
  let recvFrameTotal = 0;
  let recvFrameSuccess = 0;
  let recvFrameNull = 0;
  let recvLastLogTime = Date.now();

  ipcMain.handle('spout_receive_frame', () => {
    recvFrameTotal++;

    if (!ctx.spoutReceiver) {
      if (recvFrameLogCount < 3) {
        console.log('[IPC] spout_receive_frame: no receiver');
        recvFrameLogCount++;
      }
      return null;
    }
    try {
      const frame = ctx.spoutReceiver.receiveImage();
      if (!frame) {
        recvFrameNull++;
        const now = Date.now();
        if (now - recvLastLogTime > 5000) {
          const elapsed = (now - recvLastLogTime) / 1000;
          const fps = recvFrameSuccess / elapsed;
          console.log(`[${textureShareLabel} Recv] ${fps.toFixed(1)} fps (${recvFrameSuccess} ok / ${recvFrameNull} null)`);
          recvLastLogTime = now;
          recvFrameNull = 0;
          recvFrameTotal = 0;
          recvFrameSuccess = 0;
        }
        return null;
      }
      const w = ctx.spoutReceiver.getWidth();
      const h = ctx.spoutReceiver.getHeight();
      recvFrameSuccess++;

      // Log FPS every 5 seconds for successful frames too
      const now = Date.now();
      if (now - recvLastLogTime > 5000) {
        const elapsed = (now - recvLastLogTime) / 1000;
        const fps = recvFrameSuccess / elapsed;
        console.log(`[${textureShareLabel} Recv] ${w}x${h} @ ${fps.toFixed(1)} fps`);
        recvLastLogTime = now;
        recvFrameNull = 0;
        recvFrameTotal = 0;
        recvFrameSuccess = 0;
      }

      return {
        data: frame,
        width: w,
        height: h,
      };
    } catch (err) {
      console.error('[IPC] spout_receive_frame error:', err.message);
      return null;
    }
  });

  ipcMain.handle('spout_receive_texture_info', () => {
    try {
      return receiveSpoutTextureInfo();
    } catch (err) {
      console.error('[IPC] spout_receive_texture_info error:', err.message);
      return {
        available: false,
        platform: textureSharePlatform,
        label: textureShareLabel,
        reason: err.message || 'texture-info-error',
        senderName: ctx.spoutReceiverName,
      };
    }
  });

  ipcMain.handle('spout_get_status', () => {
    return {
      sender_active: ctx.spoutSendActive,
      sender_name: ctx.spoutSendName,
      sender_mode: getTextureShareSenderMode(),
      osr_active: ctx.osrActive,
      osr_failure_reason: ctx.osrFailureReason,
      native_output_active: ctx.nativeOutputTextureShareActive || ctx.coreTextureShareActive,
      native_output_publisher: ctx.coreTextureShareActive ? 'core' : ctx.nativeOutputTextureShareActive ? 'addon' : null,
      native_output_waiting_for_frame: ctx.nativeOutputTextureShareWaitingForFrame,
      native_output_last_published_frame: ctx.nativeOutputTextureShareLastPublishedFrame,
      native_output_pending_promotion: ctx.nativeOutputTextureSharePromoteTimer !== null,
      native_output_promotion_attempts: ctx.nativeOutputTextureSharePromoteAttempts,
      native_output_promotion_reason: ctx.nativeOutputTextureSharePromotionReason,
      native_output_failures: ctx.nativeOutputTextureShareFailCount,
      cpu_fallback_allowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
      receiver_active: ctx.spoutReceiver !== null,
      receiver_texture_info_available:
        ctx.spoutReceiver !== null && typeof ctx.spoutReceiver.receiveTextureInfo === 'function',
      receiver_texture_info_supported: getReceiverTextureInfoSupport(ctx.spoutAddon),
      receivers: [],
      atlas_active: atlasState.active || ctx.coreSliceSendersActive,
      atlas_sender_count: ctx.coreSliceSendersActive
        ? (Array.isArray(ctx.coreSliceSendersState?.slices) ? ctx.coreSliceSendersState.slices.length : 0)
        : atlasState.layout?.tiles?.length ?? 0,
      // Who publishes the Screen senders: the render core, or the hidden
      // slice-atlas window.
      slice_senders_publisher: ctx.coreSliceSendersActive ? 'core' : atlasState.active ? 'atlas' : null,
    };
  });

  // --- Multi-slice zero-copy atlas ---
  // The slice-atlas OSR window publishes its packed layout here whenever
  // it changes: (re)configure the per-name native senders and resize the
  // atlas OSR window to the new atlas dimensions.
  ipcMain.handle('texshare_atlas_layout', (_, layout) => {
    atlasState.layout = layout && typeof layout === 'object' ? layout : null;
    const n = atlasState.layout?.tiles?.length ?? 0;
    if (n !== atlasState.lastLoggedCount) {
      atlasState.lastLoggedCount = n;
      console.log(`[Atlas] layout: ${n} sender tile(s), atlas ${layout?.atlasW || 0}x${layout?.atlasH || 0}${layout?.overflow ? ' (OVERFLOW)' : ''}`);
    }

    if (ctx.atlasOutput) {
      configureAtlasSenders(atlasState.layout);
    }
    if (ctx.atlasOsrWindow && !ctx.atlasOsrWindow.isDestroyed() && n > 0) {
      const w = clampAtlasDim(atlasState.layout?.atlasW, 0);
      const h = clampAtlasDim(atlasState.layout?.atlasH, 0);
      if (w > 0 && h > 0) {
        try {
          const [curW, curH] = ctx.atlasOsrWindow.getSize();
          if (curW !== w || curH !== h) {
            ctx.atlasOsrWindow.setSize(w, h);
            console.log(`[Atlas OSR] Resized to ${w}x${h}`);
          }
          ctx.atlasOsrWindow.webContents.invalidate?.();
        } catch (err) {
          console.error('[Atlas OSR] resize failed:', err?.message || err);
        }
      }
    }
    return { ok: true };
  });

  // Editor lifecycle: start/stop the atlas fan-out from the sender-slice
  // set in Canvas.svelte (≥1 Spout/Syphon sender slice → start).
  // `core: true` when the editor renders with the core: the core then
  // publishes the senders itself where it can (startSliceSenders).
  ipcMain.handle('texshare_start_atlas', (_, options) => {
    return startSliceSenders({ core: options?.core === true });
  });

  ipcMain.handle('texshare_stop_atlas', () => {
    stopSliceSenders('stopped');
    return true;
  });

  // --- OSR zero-copy lifecycle ---
  ipcMain.handle('spout_osr_ready', () => {
    console.log(`[${textureShareLabel} OSR] Renderer reports ready`);
    ctx.osrActive = true;
    ctx.osrFailureReason = null;
    ctx.osrLastLogTime = Date.now();
    ctx.osrFrameCount = 0;
    startOsrPaintPump();
    startOsrWatchdog();
    // Notify main window to disable readPixels
    notifyMainWindowOsrStatus(true, 'ready');
    return true;
  });

  ipcMain.handle('spout_osr_resize', (_, args) => {
    if (!args || typeof args !== 'object') return;
    const { width, height } = args;
    // Clamp to sane bounds — negative values or absurd sizes would throw or
    // hose the GPU-process's framebuffer allocator. Mirror the clamping
    // createOutputWindow applies (320..8192).
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const w = Math.max(320, Math.min(8192, Math.round(width)));
    const h = Math.max(180, Math.min(8192, Math.round(height)));
    if (ctx.spoutOsrWindow && !ctx.spoutOsrWindow.isDestroyed()) {
      try {
        ctx.spoutOsrWindow.setSize(w, h);
        ctx.spoutSendW = w;
        ctx.spoutSendH = h;
        ctx.spoutOsrWindow.webContents.invalidate?.();
        console.log(`[${textureShareLabel} OSR] Resized to ${w}x${h}`);
      } catch (err) {
        console.error(`[${textureShareLabel} OSR] resize failed:`, err?.message || err);
      }
    }
  });

  // --- Output window ---
  // Fallback output transports. Native Rust/wgpu output is opened through
  // the native_renderer_* bridge before the renderer calls this IPC. If
  // native output is disabled or unavailable, the renderer passes:
  //   - `experimentalZeroCopy` → OutputSharedTextureDisplayApp
  //     (WebGPU + GPUExternalTexture fallback).
  //   - `experimentalWebRTC` → OutputDisplayApp (legacy same-process
  //     WebRTC peer, kept as a debugging escape hatch).
  // Fallback precedence here is zero-copy > WebRTC > legacy.
  ipcMain.handle('create_output_window', (_, { width, height, x, y, fullscreen, displayId, experimentalWebRTC, experimentalZeroCopy }) => {
    createOutputWindow(width, height, x, y, fullscreen, displayId, !!experimentalWebRTC, !!experimentalZeroCopy);
  });

  // Pre-stage placement config for the next WebGPU zero-copy output
  // window opening. Called by the editor renderer immediately before
  // `window.open('?mode=webgpu-display', ...)`. The setWindowOpenHandler
  // (in createMainWindow) reads + clears this on the next matching open.
  // Auto-clears after 5s if no open follows — prevents accidental
  // staleness across user clicks.
  ipcMain.handle('configure_next_output_window', (_, config) => {
    ctx.pendingOutputWindowConfig = config && typeof config === 'object' ? { ...config } : null;
    if (ctx.pendingOutputWindowConfigTimer) {
      clearTimeout(ctx.pendingOutputWindowConfigTimer);
      ctx.pendingOutputWindowConfigTimer = null;
    }
    if (ctx.pendingOutputWindowConfig) {
      ctx.pendingOutputWindowConfigTimer = setTimeout(() => {
        ctx.pendingOutputWindowConfig = null;
        ctx.pendingOutputWindowConfigTimer = null;
        console.log('[Output] pending config cleared (5s timeout)');
      }, 5000);
    }
    return true;
  });

  // Returns the NATIVE pixel resolution of the display the output window is
  // currently on (or the would-be target if no output window is open yet).
  // Used by the "Match Resolution" button — sets the project canvas to the
  // exact pixel dimensions of the projector / external monitor so there's
  // zero scaling between source and final output.
  ipcMain.handle('get_output_display_info', () => {
    const primary = screen.getPrimaryDisplay();
    let target;
    let isExternal = false;
    if (ctx.outputWindow && !ctx.outputWindow.isDestroyed()) {
      const bounds = ctx.outputWindow.getBounds();
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      target = screen.getDisplayNearestPoint({ x: Math.round(cx), y: Math.round(cy) });
    } else {
      target = screen.getAllDisplays().find(d => d.id !== primary.id) || primary;
    }
    isExternal = target.id !== primary.id;
    const nativeW = Math.round(target.bounds.width * target.scaleFactor);
    const nativeH = Math.round(target.bounds.height * target.scaleFactor);
    return {
      displayId: target.id,
      label: target.label || (isExternal ? 'External display' : 'Primary display'),
      isExternal,
      logicalWidth: target.bounds.width,
      logicalHeight: target.bounds.height,
      scaleFactor: target.scaleFactor,
      nativeWidth: nativeW,
      nativeHeight: nativeH,
    };
  });

  ipcMain.handle('close_output_window', () => {
    if (ctx.outputWindow) {
      ctx.outputWindow.close();
      ctx.outputWindow = null;
    }
  });

  // --- Display enumeration ---
  ipcMain.handle('get_displays', () => {
    const primary = screen.getPrimaryDisplay();
    const all = screen.getAllDisplays();
    // `label` is the OS's own name, possibly empty, for matching a display
    // again later; `name` is what the interface shows. A "Display <id>"
    // fallback must not be stored as the label: Windows renumbers the ids.
    return all.map(d => ({
      id: d.id,
      label: d.label || '',
      name: d.label || `Display ${d.id}`,
      width: d.bounds.width,
      height: d.bounds.height,
      x: d.bounds.x,
      y: d.bounds.y,
      isPrimary: d.id === primary.id,
      scaleFactor: d.scaleFactor,
      // The laptop's own panel: Rig setup shows it as this computer and
      // never offers it as an output.
      internal: !!d.internal,
      refreshRate: Number.isFinite(d.displayFrequency) && d.displayFrequency > 0 ? Math.round(d.displayFrequency * 100) / 100 : undefined,
    }));
  });

  // Rig setup's Identify: a big number on every display a Screen can go to,
  // for a few seconds, before anything opens. Numbered left to right, skipping
  // the operator's own screen (the built-in panel, else the primary), the
  // same order the Rig setup map uses (src/lib/outputs/displayMap.ts).
  ipcMain.handle('identify_displays', (_event, args = {}) => {
    const ms = Math.max(1000, Math.min(10000, Math.round(Number(args?.ms) || 4000)));
    const all = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const control = all.find((d) => d.internal) || primary;
    const outputs = all
      .filter((d) => d.id !== control.id)
      .sort((a, b) => (a.bounds.x - b.bounds.x) || (a.bounds.y - b.bounds.y) || (a.id - b.id));
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    outputs.forEach((d, i) => {
      const win = new BrowserWindow({
        x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
        frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
        alwaysOnTop: true, focusable: false, skipTaskbar: true, resizable: false, movable: false, show: false,
        roundedCorners: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
      });
      win.setIgnoreMouseEvents(true);
      win.setAlwaysOnTop(true, 'screen-saver');
      const w = Math.round(d.bounds.width * d.scaleFactor);
      const h = Math.round(d.bounds.height * d.scaleFactor);
      const label = d.label ? `${esc(d.label)} · ` : '';
      const html = '<!doctype html><html><body style="margin:0;height:100vh;display:grid;place-items:center;background:rgba(6,8,14,.84);color:#fff;font-family:system-ui,sans-serif">'
        + `<div style="text-align:center"><div style="font-size:46vh;font-weight:800;line-height:1;color:#5278ff">${i + 1}</div>`
        + `<div style="margin-top:2vh;font-size:3.6vh;opacity:.85">${label}${w} × ${h}</div></div></body></html>`;
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      win.once('ready-to-show', () => { if (!win.isDestroyed()) win.showInactive(); });
      setTimeout(() => { if (!win.isDestroyed()) win.close(); }, ms);
    });
    return outputs.map((d, i) => ({ id: d.id, number: i + 1 }));
  });

  // --- Output fullscreen on external monitor ---
  // Same fallback flags as create_output_window. Native fullscreen output
  // is opened before this IPC path when the render core is available.
  ipcMain.handle('output_fullscreen_external', (_, args) => {
    const allDisplays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const external = allDisplays.find(d => d.id !== primary.id);
    const target = external || primary;
    const experimentalWebRTC = !!(args && args.experimentalWebRTC);
    const experimentalZeroCopy = !!(args && args.experimentalZeroCopy);

    createOutputWindow(target.bounds.width, target.bounds.height, target.bounds.x, target.bounds.y, true, target.id, experimentalWebRTC, experimentalZeroCopy);
    return { displayId: target.id, isExternal: !!external };
  });

  // --- Toggle output fullscreen ---
  ipcMain.handle('output_toggle_fullscreen', () => {
    if (ctx.outputWindow && !ctx.outputWindow.isDestroyed()) {
      const isFs = isOutputFullScreen(ctx.outputWindow);
      setOutputFullScreen(ctx.outputWindow, !isFs);
      ctx.outputWindow.setMenuBarVisibility(isFs);
      return !isFs;
    }
    return false;
  });

  // --- Set cursor visibility on output window ---
  ipcMain.handle('output_set_cursor', (_e, show) => {
    if (ctx.outputWindow && !ctx.outputWindow.isDestroyed()) {
      ctx.outputWindow.webContents.insertCSS(
        show ? 'html, body { cursor: default !important; }' : 'html, body { cursor: none !important; }'
      );
      return true;
    }
    return false;
  });

  // Native renderer bridge. Electron is the long-term UI shell for 2.0;
  // the render core runs as a separate Rust/wgpu process so a renderer
  // crash does not take the control surface down.
  ipcMain.handle('native_preview_attach', async (_event, args = {}) => {
    return attachNativeEditorPreview(args?.rect ?? args);
  });

  ipcMain.handle('native_preview_update', async (_event, args = {}) => {
    return updateNativeEditorPreview(args?.rect ?? args);
  });

  ipcMain.handle('native_preview_set_overlay', async (_event, args = {}) => {
    const addon = ctx.nativePreviewAddon || loadNativePreviewAddon();
    if (!addon || typeof addon.setOverlay !== 'function') return getNativePreviewStatus();
    try {
      addon.setOverlay(args?.overlay ?? args ?? {});
    } catch (err) {
      ctx.nativePreviewAddonLoadError = err?.message || String(err);
    }
    return getNativePreviewStatus();
  });

  ipcMain.handle('native_preview_detach', async (_event, args = {}) => {
    return detachNativeEditorPreview(args?.reason || 'ipc-detach');
  });

  ipcMain.handle('native_preview_get_status', async () => {
    return getNativePreviewStatus();
  });

  ipcMain.handle('native_preview_dome_view', async (_event, args = {}) => {
    const wanted = !!args?.on;
    if (wanted !== ctx.nativePreviewDomeViewWanted) {
      ctx.nativePreviewDomeViewWanted = wanted;
      // Switch on the next pump tick rather than after the cache's poll window.
      ctx.nativePreviewNextTexturePollAt = 0;
    }
    return { on: ctx.nativePreviewDomeViewWanted };
  });

  ipcMain.handle('deck_monitor_attach', async (_event, args = {}) => {
    if (!['darwin', 'win32'].includes(process.platform)) return { attached: false, reason: 'unsupported platform' };
    const addon = ctx.nativePreviewAddon || loadNativePreviewAddon();
    if (!addon || typeof addon.monitorAttach !== 'function') {
      return { attached: false, reason: 'presenter addon lacks monitor support' };
    }
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return { attached: false };
    const monitors = Array.isArray(args?.monitors) ? args.monitors : [];
    try {
      const handle = ctx.mainWindow.getNativeWindowHandle();
      if (!Buffer.isBuffer(handle) || handle.length === 0) return { attached: false };
      for (const monitor of monitors) {
        const name = typeof monitor?.name === 'string' ? monitor.name : '';
        if (!name || !monitor?.rect) continue;
        if (addon.monitorAttach(name, handle, nativePreviewAddonRect(normalizeNativePreviewRect(monitor.rect), monitor.rect))) {
          deckMonitorAttachedNames.add(name);
        }
      }
      startDeckMonitorPump();
      return { attached: deckMonitorAttachedNames.size > 0 };
    } catch (err) {
      console.warn('[DeckMonitor] attach failed:', err?.message || err);
      return { attached: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('deck_monitor_detach', async () => {
    stopDeckMonitorPump();
    const addon = ctx.nativePreviewAddon;
    if (addon && typeof addon.monitorDetach === 'function') {
      for (const name of deckMonitorAttachedNames) {
        try { addon.monitorDetach(name); } catch { /* teardown best-effort */ }
      }
    }
    deckMonitorAttachedNames.clear();
    return { attached: false };
  });

  // ── Preview monitor ──
  ipcMain.handle('preview_monitor_get_state', () => previewMonitorPublicState());
  ipcMain.handle('preview_monitor_open', (_event, args = {}) => {
    clearPreviewMonitorReopenTimer();
    const displayId = Number(args?.displayId);
    const display = screen.getAllDisplays().find((d) => d.id === displayId) || null;
    return openPreviewMonitor(display, args?.layout);
  });
  ipcMain.handle('preview_monitor_close', () => {
    // Closed on purpose: it does not come back when a display is plugged in.
    ctx.previewMonitorWanted = null;
    clearPreviewMonitorReopenTimer();
    closePreviewMonitorWindow();
    broadcastPreviewMonitorState();
    return { ok: true };
  });
  ipcMain.handle('preview_monitor_set_layout', (_event, args = {}) => {
    if (ctx.previewMonitorWanted) ctx.previewMonitorWanted = { ...ctx.previewMonitorWanted, layout: args?.layout === 'program' ? 'program' : 'multiview' };
    broadcastPreviewMonitorState();
    return previewMonitorPublicState();
  });
  // From the Preview monitor's page: where it drew each picture.
  ipcMain.handle('preview_monitor_tiles', (event, args = {}) => {
    if (!ctx.previewMonitorWindow || ctx.previewMonitorWindow.isDestroyed() || event.sender !== ctx.previewMonitorWindow.webContents) return { ok: false };
    return { ok: placePreviewMonitorTiles(args?.tiles, args?.pixelRatio) };
  });
  // From the main window: tempo, beat, block, crossfader, recording.
  ipcMain.handle('preview_monitor_status', (_event, status = {}) => {
    const decks = !!status?.decks;
    if (decks !== ctx.previewMonitorDecks) {
      ctx.previewMonitorDecks = decks;
      broadcastPreviewMonitorState();
    }
    if (ctx.previewMonitorWindow && !ctx.previewMonitorWindow.isDestroyed()) ctx.previewMonitorWindow.webContents.send('preview-monitor-status', status);
    return true;
  });
}

module.exports = { register };
