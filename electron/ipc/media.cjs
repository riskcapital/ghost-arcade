'use strict';

// Media in and out: screen and camera capture, frame encoders, video conversion and recording.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, desktopCapturer, dialog, ipcMain, screen, shell, systemPreferences } = require('electron');
const fs = require('fs');
const path = require('path');

function register(ctx) {
  const { activeMp4FrameEncoderJobs, assertAbsolutePath, cancelJpegFrameEncoderJob,
    cancelJpegSequenceJob, cancelMp4FrameEncoderJob, captureLiveMp4Frame, clampNumber,
    conversionFormat, conversionOutputArgs, coreCaptureSessions, coreCaptureSupported,
    coreCaptureTextureInfo, encodeJpegFrameFromFile, evenDimension, finishJpegFrameEncoderJob,
    finishJpegSequenceJob, finishMp4FrameEncoderJob, isMac, listImageSequenceFrames,
    liveCaptureAdapterArgs, loadLiveCaptureAddon, logLiveCaptureSessionAdapter, loopXfadeOptions,
    makeConcatList, muxNativeRecordingAudio, nativeRecordingCodecs, nativeRendererBroker,
    normalizeAdapterLuid, normalizeSharedTextureHandle, pathGrants, playbackConversionOptions,
    playbackOutputPath, probeConversionInput, probeVideoDurationByDecode, probeVideoMetadata,
    publishVideoLoopProgress, recordingStartUnixMs, renderMp4FrameEncoderFrame, resolveFfmpegPath,
    resolveLoopInput, safeGeneratedVideoPath, safeLoopTransition, sanitizeOutputBase,
    sharedTextureHandlePayload, spawnFfmpegConversion, spawnFfmpegVideoLoop, stageConversionOutput,
    startCoreCapture, startJpegFrameEncoderJob, startJpegSequenceJob, startMp4FrameEncoderJob,
    startNativeOutputRecording, startRecordingAudioTap, stopCoreCapture, stopNativeOutputRecording,
    videoLoopEncoderArgs, watchEncoderJobOwner, watchNativeRecordingOwner, writeJpegSequenceFrame,
    writeJpegSequenceFrameFile, writeMp4FrameEncoderFrame, writeMp4FrameEncoderFrameFile } = ctx;
  // Live state, read and set through main.js: ctx.activeVideoConverterJob
  // ctx.liveCaptureAddonLoadError ctx.liveCaptureAddonLoadPath ctx.mainWindow
  // ctx.nativeOutputRecording

  ipcMain.handle('native_recording_mux_audio', (_event, args = {}) => muxNativeRecordingAudio(args));

  // ── screen_sources_list ─────────────────────────────────────────────
  // Enumerate every capturable surface on this machine — physical
  // displays AND open application windows — for the SRC tab's "Capture"
  // chooser modal. Returns a thumbnail (data URL, ~320×180) + display
  // name + the desktopCapturer source id, which the renderer then feeds
  // into navigator.mediaDevices.getUserMedia({
  //   video: { mandatory: { chromeMediaSource: 'desktop',
  //                          chromeMediaSourceId: <id> } } })
  // to start the actual capture stream.
  //
  // Why we don't go through getDisplayMedia() for this: the platform
  // picker on Windows shows nothing (no native picker pre-Win11 24H2),
  // and on macOS pre-15 Electron's setDisplayMediaRequestHandler doesn't
  // forward source choice from the renderer. Building our own picker on
  // top of desktopCapturer.getSources() is the only way to give Windows
  // users the "pick a Chrome window" UX that Zoom/Slack/OBS provide.
  //
  // The thumbnails are PNG-encoded data URLs; ~30-50 KB each. With a
  // typical 5-15 capturable surfaces this is a few hundred KB total —
  // fine to send across IPC once when the modal opens.
  function screenSourceListOptions(options) {
    const raw = options && typeof options === 'object' ? options : {};
    const requestedSize = raw.thumbnailSize && typeof raw.thumbnailSize === 'object'
      ? raw.thumbnailSize
      : {};
    const width = Number.isFinite(Number(requestedSize.width))
      ? Math.max(0, Math.min(640, Math.round(Number(requestedSize.width))))
      : 320;
    const height = Number.isFinite(Number(requestedSize.height))
      ? Math.max(0, Math.min(360, Math.round(Number(requestedSize.height))))
      : 180;
    const timeoutMs = Number.isFinite(Number(raw.timeoutMs))
      ? Math.max(500, Math.min(10000, Math.round(Number(raw.timeoutMs))))
      : 5000;
    return {
      thumbnailSize: { width, height },
      fetchWindowIcons: raw.fetchWindowIcons !== false,
      timeoutMs,
    };
  }

  async function withScreenSourceTimeout(promise, timeoutMs) {
    let timer = null;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`desktopCapturer.getSources timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  ipcMain.handle('screen_sources_list', async (_event, options = {}) => {
    try {
      const opts = screenSourceListOptions(options);
      const sources = await withScreenSourceTimeout(desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: opts.thumbnailSize,
        fetchWindowIcons: opts.fetchWindowIcons,
      }), opts.timeoutMs);
      return sources.map(s => ({
        id: s.id,
        name: s.name,
        display_id: s.display_id || null,
        // s.thumbnail is a NativeImage; serialize as a PNG data URL so
        // the renderer can drop it straight into an <img src=...>.
        thumbnailDataUrl: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(),
        // Window icons (only present for window sources, may be null).
        appIconDataUrl: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
        // Coarse type hint so the UI can show a Display badge vs Window badge.
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
      }));
    } catch (err) {
      console.error('[screen_sources_list] failed:', err);
      return [];
    }
  });

  ipcMain.handle('native_live_capture_available', () => {
    const addon = loadLiveCaptureAddon();
    if (!addon && coreCaptureSupported()) {
      return { available: true, webcam: true, capture: true, transport: 'core' };
    }
    if (!addon) return { available: false, error: ctx.liveCaptureAddonLoadError };
    try {
      return { ...addon.available(), addonPath: ctx.liveCaptureAddonLoadPath };
    } catch (err) {
      return { available: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('native_live_capture_list_cameras', async () => {
    const addon = loadLiveCaptureAddon();
    if (!addon && coreCaptureSupported()) {
      const cameras = await nativeRendererBroker.invoke('native_renderer_live_capture_list_cameras', {}).catch(() => null);
      return Array.isArray(cameras) ? cameras : [];
    }
    if (!addon) return [];
    try { return addon.listCameras(); }
    catch (err) {
      console.error('[LiveCapture] Camera enumeration failed:', err?.message || err);
      return [];
    }
  });

  // Camera use in the page (hand, body and face tracking) goes through
  // getUserMedia, which on macOS hands back a live track that never delivers a
  // frame until the system permission has been asked for here.
  ipcMain.handle('camera_access_ensure', async () => {
    if (process.platform !== 'darwin') return { ok: true, status: 'granted' };
    let status = 'unknown';
    try { status = systemPreferences.getMediaAccessStatus('camera'); } catch {}
    if (status === 'granted') return { ok: true, status };
    let granted = false;
    try { granted = await systemPreferences.askForMediaAccess('camera'); }
    catch (err) { console.warn('[Camera] askForMediaAccess threw:', err?.message || err); }
    console.log(`[Camera] permission was ${status}, after request: ${granted ? 'granted' : 'denied'}`);
    return { ok: granted, status: granted ? 'granted' : 'denied' };
  });

  ipcMain.handle('native_live_capture_start_camera', async (_event, args = {}) => {
    const addon = loadLiveCaptureAddon();
    if (!addon && !coreCaptureSupported()) return { ok: false, error: ctx.liveCaptureAddonLoadError || 'native capture unavailable' };
    // Ask through Electron before handing off to the addon. Capture moved
    // into the main process (AVFoundation) where a raw
    // requestAccessForMediaType can stall without ever drawing the TCC
    // prompt; Electron's request goes through Chromium's permission
    // plumbing, which reliably shows it. Without this the addon returns
    // success and then silently never produces a frame.
    if (process.platform === 'darwin') {
      const status = systemPreferences.getMediaAccessStatus('camera');
      console.log(`[LiveCapture] camera permission status: ${status}`);
      if (status !== 'granted') {
        let granted = false;
        try { granted = await systemPreferences.askForMediaAccess('camera'); }
        catch (err) { console.warn('[LiveCapture] askForMediaAccess threw:', err?.message || err); }
        console.log(`[LiveCapture] camera permission after request: ${granted ? 'granted' : 'denied'}`);
        if (!granted) {
          return {
            ok: false,
            error: 'Camera access was not granted. Enable it in System Settings › Privacy & Security › Camera.',
          };
        }
      }
    } else if (process.platform === 'win32') {
      // Windows blocks camera access for desktop apps behind a privacy
      // setting, and enumeration is not gated by it: cameras list fine and
      // then starting one fails. Without this the failure surfaced as
      // "camera did not start", which does not tell anyone what to change.
      //
      // There is no programmatic prompt on Windows -- askForMediaAccess is
      // macOS-only -- so the most that can be done is name the setting.
      //
      // Only an explicit refusal is treated as fatal. getMediaAccessStatus
      // returns 'granted' for every media type on older Windows and can
      // report 'not-determined' or 'unknown' on setups where capture works,
      // so failing on anything but denied/restricted would block working
      // machines to make a message nicer.
      let status = 'unknown';
      try { status = systemPreferences.getMediaAccessStatus('camera'); }
      catch (err) { console.warn('[LiveCapture] getMediaAccessStatus threw:', err?.message || err); }
      console.log(`[LiveCapture] camera permission status: ${status}`);
      if (status === 'denied' || status === 'restricted') {
        return {
          ok: false,
          error: 'Windows is blocking camera access for desktop apps. Enable it in '
            + 'Settings > Privacy & security > Camera, including "Let desktop apps access your camera".',
        };
      }
    }
    try {
      const sessionId = String(args.sessionId || '');
      const deviceId = String(args.deviceId || '');
      const adapterArgs = await liveCaptureAdapterArgs(addon);
      const startAddon = (captureAddon) => captureAddon.startCamera({ sessionId, deviceId, ...adapterArgs });
      if (await startCoreCapture(sessionId, { kind: 'camera', device_id: deviceId }, startAddon)) {
        return { ok: true, error: null, owner: 'core' };
      }
      if (!addon) return { ok: false, error: ctx.liveCaptureAddonLoadError || 'native capture unavailable' };
      const ok = !!startAddon(addon);
      if (ok) logLiveCaptureSessionAdapter(addon, sessionId, 'camera');
      return { ok, error: ok ? null : 'camera did not start' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('native_live_capture_start_screen', async (_event, args = {}) => {
    const addon = loadLiveCaptureAddon();
    if (!addon && !coreCaptureSupported()) return { ok: false, error: ctx.liveCaptureAddonLoadError || 'native capture unavailable' };
    try {
      const adapterArgs = await liveCaptureAdapterArgs(addon);
      // Chromium's `display_id` (from desktopCapturer.getSources) is Chromium's
      // internal Display ID — NOT a DXGI IDXGIOutput index. Resolve it to
      // physical bounds so the addon can match by DesktopCoordinates. On macOS
      // the addon ignores these extra fields and continues to use `sourceId`.
      const displayId = String(args.displayId || '');
      let bounds = null;
      if (displayId) {
        const displays = screen.getAllDisplays();
        const match = displays.find(d => String(d.id) === displayId);
        if (match) {
          const b = match.bounds;
          bounds = { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
        }
      }
      const sessionId = String(args.sessionId || '');
      const sourceId = String(args.sourceId || '');
      const kind = args.kind === 'screen' ? 'screen' : 'window';
      const startAddon = (captureAddon) => captureAddon.startScreen({
        sessionId,
        sourceId,
        displayId,
        kind,
        boundsLeft: bounds?.left ?? 0,
        boundsTop: bounds?.top ?? 0,
        boundsRight: bounds?.right ?? 0,
        boundsBottom: bounds?.bottom ?? 0,
        hasBounds: !!bounds,
        ...adapterArgs,
      });
      if (await startCoreCapture(sessionId, { kind, source_id: sourceId, display_id: displayId }, startAddon)) {
        return { ok: true, error: null, owner: 'core' };
      }
      if (!addon) return { ok: false, error: ctx.liveCaptureAddonLoadError || 'native capture unavailable' };
      const ok = !!startAddon(addon);
      if (ok) logLiveCaptureSessionAdapter(addon, sessionId, 'screen capture');
      return { ok, error: ok ? null : 'screen capture did not start' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('native_live_capture_stop', (_event, args = {}) => {
    if (stopCoreCapture(String(args.sessionId || ''))) return { ok: true };
    const addon = loadLiveCaptureAddon();
    if (!addon) return { ok: false };
    try { return { ok: !!addon.stop({ sessionId: String(args.sessionId || '') }) }; }
    catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });

  ipcMain.handle('native_live_capture_texture_info', async (_event, args = {}) => {
    const coreSessionId = String(args.sessionId || '');
    if (coreCaptureSessions.has(coreSessionId)) {
      const info = await coreCaptureTextureInfo(coreSessionId, Number(args.sinceFrame));
      if (info) return info;
      // Fell back to the addon: answer from it below.
    }
    const addon = loadLiveCaptureAddon();
    if (!addon) return { available: false, reason: ctx.liveCaptureAddonLoadError || 'native capture unavailable' };
    try {
      const info = addon.receiveTextureInfo({ sessionId: String(args.sessionId || '') });
      if (!info || !info.available) return info || null;
      // The editor polls each live source; when it already has this frame
      // there is nothing to hand over (no handle copy, no upload).
      const sinceFrame = Number(args.sinceFrame);
      if (Number.isFinite(sinceFrame) && sinceFrame > 0 && Number(info.frame) === sinceFrame) {
        return { available: true, unchanged: true, frame: sinceFrame };
      }
      const handle = normalizeSharedTextureHandle(info.handle);
      const handlePayload = sharedTextureHandlePayload(handle);
      if (!handlePayload) return null;
      // Windows returns a DXGI shared-texture HANDLE; the core's
      // `import_dxgi_source_frame` rejects anything not tagged `dxgi`.
      // The addon reports its own platform via `available()`; fall back
      // to the OS if the addon omits it (older mac builds).
      const platform = info.platform || (isMac ? 'iosurface' : 'dxgi');
      return {
        available: true,
        platform,
        label: info.kind === 'webcam' ? 'Webcam' : 'Capture',
        width: Number(info.width || 0),
        height: Number(info.height || 0),
        format: Number(info.format || 80),
        frame: Number(info.frame || 0),
        updated: true,
        isNewFrame: true,
        handle: handlePayload.handle,
        handleEncoding: handlePayload.handleEncoding,
        handleByteLength: handlePayload.handleByteLength,
        // Windows: the adapter the frames live on, so the editor can tell a
        // frame the core cannot open because it is on the other GPU.
        ...(info.adapterLuid ? { adapterLuid: normalizeAdapterLuid(info.adapterLuid) || null, adapterName: String(info.adapterName || '') } : {}),
      };
    } catch (err) {
      return { available: false, reason: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_start', async (_, args = {}) => {
    try {
      const job = startJpegSequenceJob(args);
      return { success: true, ...job };
    } catch (err) {
      console.error('[Main] jpeg_sequence_start error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_write_frame', async (_, args = {}) => {
    try {
      return await writeJpegSequenceFrame(args);
    } catch (err) {
      console.error('[Main] jpeg_sequence_write_frame error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_write_frame_file', async (_, args = {}) => {
    try {
      return await writeJpegSequenceFrameFile(args);
    } catch (err) {
      console.error('[Main] jpeg_sequence_write_frame_file error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_finish', async (_, args = {}) => {
    try {
      return await finishJpegSequenceJob(args.jobId);
    } catch (err) {
      console.error('[Main] jpeg_sequence_finish error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_cancel', async (_, args = {}) => {
    try {
      return await cancelJpegSequenceJob(args.jobId);
    } catch (err) {
      console.error('[Main] jpeg_sequence_cancel error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_frame_encoder_start', async (_, args = {}) => {
    try {
      const job = startJpegFrameEncoderJob(args);
      return { success: true, ...job };
    } catch (err) {
      console.error('[Main] jpeg_frame_encoder_start error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_frame_encoder_encode_file', async (_, args = {}) => {
    try {
      return await encodeJpegFrameFromFile(args);
    } catch (err) {
      console.error('[Main] jpeg_frame_encoder_encode_file error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_frame_encoder_finish', async (_, args = {}) => {
    try {
      return await finishJpegFrameEncoderJob(args.jobId);
    } catch (err) {
      console.error('[Main] jpeg_frame_encoder_finish error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_frame_encoder_cancel', async (_, args = {}) => {
    try {
      return await cancelJpegFrameEncoderJob(args.jobId);
    } catch (err) {
      console.error('[Main] jpeg_frame_encoder_cancel error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_start', async (event, args = {}) => {
    try {
      const { recordingCodec } = require('../recording-formats.cjs');
      const codec = recordingCodec(args.codec);
      let hardwareProRes = false;
      if (codec.id !== 'h264') {
        const probed = await nativeRecordingCodecs();
        if (!probed.codecs.find(entry => entry.id === codec.id)?.available) {
          throw new Error(`${codec.label} is not available in this FFmpeg build.`);
        }
        hardwareProRes = probed.hardwareProRes;
      }
      const started = startMp4FrameEncoderJob({ ...args, hardwareProRes });
      const job = activeMp4FrameEncoderJobs.get(started.jobId);
      if (job) {
        // Live REC from the editor keeps its own owner watch (it finishes
        // the take to keep the footage); every other job is cancelled.
        job.detachEncoderOwner = watchEncoderJobOwner(event?.sender, `MP4 job ${started.jobId}`,
          () => activeMp4FrameEncoderJobs.get(started.jobId) === job && !job.liveClock && !job.detachCaptureOwner,
          () => cancelMp4FrameEncoderJob(started.jobId));
      }
      return { success: true, ...started };
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_start error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_write_frame', async (_, args = {}) => {
    try {
      return await writeMp4FrameEncoderFrame(args);
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_write_frame error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_capture_live', (_, args) => captureLiveMp4Frame(args));
  ipcMain.handle('mp4_frame_encoder_render_frame', (_, args) => renderMp4FrameEncoderFrame(args));
  ipcMain.handle('mp4_frame_encoder_live_control', async (event, args = {}) => {
    const job = activeMp4FrameEncoderJobs.get(String(args.jobId || ''));
    if (!job || job.cancelled || job.closing || job.settled) return { success: false, error: 'Recording encoder is not running' };
    if (args.action === 'start') {
      if (job.liveClock || job.captureBusy || job.writtenFrames) return { success: false, error: 'Recording already started' };
      const owner = event.sender;
      const ownerGone = () => {
        job.detachCaptureOwner?.();
        // Preserve completed footage if the editor closes or crashes.
        void finishMp4FrameEncoderJob(job.id).catch(() => cancelMp4FrameEncoderJob(job.id));
      };
      job.detachCaptureOwner = () => {
        owner.removeListener('destroyed', ownerGone);
        owner.removeListener('render-process-gone', ownerGone);
        job.detachCaptureOwner = null;
      };
      owner.once('destroyed', ownerGone);
      owner.once('render-process-gone', ownerGone);
      if (args.nativeAudio === true && !job.audioTap) {
        try { job.audioTap = await startRecordingAudioTap(); }
        catch (err) { console.warn('[NativeRec] clip audio tap unavailable:', err?.message || err); }
        if (job.cancelled || job.closing) { await job.audioTap?.cancel().catch(() => null); job.audioTap = null; return { success: false, error: 'Recording encoder is not running' }; }
      }
      const { createLiveCaptureClock } = require('../live-capture-clock.cjs');
      // Frame 0 is the REC press: the first capture fills the slots the
      // renderer spent probing and starting the encoder.
      job.liveStartedUnixMs = recordingStartUnixMs(args.startedAtUnixMs);
      job.liveClock = createLiveCaptureClock({ fps: job.fps, started: job.liveStartedUnixMs, now: Date.now, capture: async (fromIndex, toIndex) => {
        const result = await captureLiveMp4Frame({ jobId: job.id, fromIndex, toIndex }, true);
        if (!result.success) throw new Error(result.error);
      } });
    } else if (args.action === 'stop') {
      await job.liveClock?.stop();
    } else if (args.action !== 'status') return { success: false, error: 'Invalid live recording action' };
    return { success: true, ...job.liveClock?.status(), frames: job.writtenFrames,
      ...(args.action === 'start' ? { nativeAudio: !!job.audioTap } : {}) };
  });

  ipcMain.handle('mp4_frame_encoder_write_frame_file', async (_, args = {}) => {
    try {
      return await writeMp4FrameEncoderFrameFile(args);
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_write_frame_file error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_finish', async (_, args = {}) => {
    try {
      return await finishMp4FrameEncoderJob(args.jobId);
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_finish error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_cancel', async (_, args = {}) => {
    try {
      return await cancelMp4FrameEncoderJob(args.jobId);
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_cancel error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  // --- Native FFmpeg video loop creation ---
  ipcMain.handle('video_loop_create', async (event, args = {}) => {
    let input = null;
    let outputPath = '';
    try {
      const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : `loop-${Date.now().toString(36)}`;
      input = resolveLoopInput(args, 'input');
      const outputName = typeof args.outputName === 'string' && args.outputName
        ? args.outputName
        : `${sanitizeOutputBase(args.inputName, 'Loop')} (Loop).mp4`;
      outputPath = safeGeneratedVideoPath(outputName);

      publishVideoLoopProgress(event.sender, {
        jobId,
        stage: 'processing',
        progress: 0.02,
        message: 'Preparing native loop encoder...',
        outputPath,
      });

      const meta = await probeVideoMetadata(input.filePath);
      let duration = meta.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        publishVideoLoopProgress(event.sender, {
          jobId,
          stage: 'processing',
          progress: 0.04,
          message: 'Scanning video duration...',
          outputPath,
        });
        duration = await probeVideoDurationByDecode(input.filePath);
        meta.duration = duration;
      }
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error('Could not detect video duration.');
      }
      if (duration < 1) {
        throw new Error(`Video is too short to loop (${duration.toFixed(2)}s).`);
      }

      const midpoint = duration / 2;
      const secondHalfDuration = duration - midpoint;
      const fadeDuration = clampNumber(
        args.crossfadeDuration,
        0.1,
        Math.min(3, midpoint * 0.4),
        0.5,
      );
      const xfadeOffset = Math.max(0, secondHalfDuration - fadeDuration);
      // xfade is strict about matching dimensions, frame rate, format,
      // sample aspect ratio, and timebase. Normalize every boundary so
      // VFR camera/AI clips behave like the synthetic fixtures.
      const targetW = evenDimension(meta.width, 1920);
      const targetH = evenDimension(meta.height, 1080);
      const normalize =
        `fps=30,scale=${targetW}:${targetH}:flags=lanczos,setsar=1,format=yuv420p,settb=AVTB`;
      const xfadeFilter =
        `[0:v]trim=start=${midpoint.toFixed(3)},setpts=PTS-STARTPTS,${normalize}[v0];` +
        `[1:v]trim=end=${midpoint.toFixed(3)},setpts=PTS-STARTPTS,${normalize}[v1];` +
        `[v0][v1]xfade=${loopXfadeOptions(args.transitionType, fadeDuration, xfadeOffset)}[outv]`;

      const makeXfadeArgs = (preferHardware) => [
        '-hide_banner',
        '-nostdin',
        '-y',
        '-progress', 'pipe:2',
        '-nostats',
        '-i', input.filePath,
        '-i', input.filePath,
        '-filter_complex', xfadeFilter,
        ...videoLoopEncoderArgs(
          outputPath,
          { ...meta, transition: safeLoopTransition(args.transitionType) },
          preferHardware,
        ),
      ];

      try {
        try {
          await spawnFfmpegVideoLoop({
            sender: event.sender,
            jobId,
            durationSec: duration,
            outputPath,
            startMessage: process.platform === 'darwin'
              ? 'Creating loop with hardware H.264...'
              : 'Creating seamless loop with native FFmpeg...',
            completeMessage: 'Loop video complete.',
            args: makeXfadeArgs(true),
          });
        } catch (hardwareErr) {
          // macOS retried in software here while Windows threw, so a failed
          // NVENC/QSV encode lost the whole job instead of falling back to
          // x264. The software path is platform-neutral; both get the retry.
          console.warn('[VideoLoop] hardware encode failed, retrying software x264:', hardwareErr?.message || hardwareErr);
          try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
          await spawnFfmpegVideoLoop({
            sender: event.sender,
            jobId,
            durationSec: duration,
            outputPath,
            startMessage: 'Hardware encode failed; retrying software H.264...',
            completeMessage: 'Loop video complete.',
            args: makeXfadeArgs(false),
          });
        }
      } catch (xfadeErr) {
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
        const transition = safeLoopTransition(args.transitionType);
        throw new Error(
          `The ${transition} loop transition could not be rendered. `
          + `${xfadeErr?.message || xfadeErr}`,
        );
      }

      const stat = fs.statSync(outputPath);
      return {
        success: true,
        outputPath,
        size: stat.size,
        duration,
        transitionApplied: safeLoopTransition(args.transitionType),
      };
    } catch (err) {
      if (outputPath) {
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
      }
      console.error('[Main] video_loop_create error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    } finally {
      try { input?.cleanup?.(); } catch { /* ignore */ }
    }
  });

  ipcMain.handle('video_append_segment', async (event, args = {}) => {
    let input = null;
    let segment = null;
    let outputPath = '';
    try {
      const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : `append-${Date.now().toString(36)}`;
      input = resolveLoopInput(args, 'input');
      segment = resolveLoopInput(args, 'segment');
      const outputName = typeof args.outputName === 'string' && args.outputName
        ? args.outputName
        : `${sanitizeOutputBase(args.inputName, 'Video')} (Assembled).mp4`;
      outputPath = safeGeneratedVideoPath(outputName);

      publishVideoLoopProgress(event.sender, {
        jobId,
        stage: 'processing',
        progress: 0.02,
        message: 'Preparing native video assembly...',
        outputPath,
      });

      const inputMeta = await probeVideoMetadata(input.filePath);
      const segmentMeta = await probeVideoMetadata(segment.filePath);
      if (!inputMeta.duration) inputMeta.duration = await probeVideoDurationByDecode(input.filePath);
      if (!segmentMeta.duration) segmentMeta.duration = await probeVideoDurationByDecode(segment.filePath);

      const targetW = evenDimension(args.width || inputMeta.width, 1920);
      const targetH = evenDimension(args.height || inputMeta.height, 1080);
      const durationSec = Math.max(1, (inputMeta.duration || 0) + (segmentMeta.duration || 0));
      const fitToTarget = `fps=30,scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,` +
        `pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;

      const appendArgs = (preferHardware) => [
        '-hide_banner',
        '-nostdin',
        '-y',
        '-progress', 'pipe:2',
        '-nostats',
        '-i', input.filePath,
        '-i', segment.filePath,
        '-filter_complex',
        `[0:v]${fitToTarget}[v0];[1:v]${fitToTarget}[v1];[v0][v1]concat=n=2:v=1:a=0[outv]`,
        ...videoLoopEncoderArgs(outputPath, { width: targetW, height: targetH }, preferHardware),
      ];

      try {
        await spawnFfmpegVideoLoop({
          sender: event.sender,
          jobId,
          durationSec,
          outputPath,
          startMessage: process.platform === 'darwin'
            ? 'Appending segment with hardware H.264...'
            : 'Appending segment with native FFmpeg...',
          completeMessage: 'Video assembly complete.',
          args: appendArgs(true),
        });
      } catch (hardwareErr) {
        // macOS retried in software here while Windows threw, so a failed
        // NVENC/QSV encode lost the whole job instead of falling back to
        // x264. The software path is platform-neutral; both get the retry.
        console.warn('[VideoAppend] hardware encode failed, retrying software x264:', hardwareErr?.message || hardwareErr);
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
        await spawnFfmpegVideoLoop({
          sender: event.sender,
          jobId,
          durationSec,
          outputPath,
          startMessage: 'Hardware encode failed; retrying software H.264...',
          completeMessage: 'Video assembly complete.',
          args: appendArgs(false),
        });
      }

      const stat = fs.statSync(outputPath);
      return { success: true, outputPath, size: stat.size, width: targetW, height: targetH };
    } catch (err) {
      if (outputPath) {
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
      }
      console.error('[Main] video_append_segment error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    } finally {
      try { input?.cleanup?.(); } catch { /* ignore */ }
      try { segment?.cleanup?.(); } catch { /* ignore */ }
    }
  });

  // --- Native FFmpeg video converter ---
  ipcMain.handle('video_converter_pick_webm', async () => {
    const result = await dialog.showOpenDialog(ctx.mainWindow, {
      properties: ['openFile'],
      title: 'Choose Video',
      filters: [
        { name: 'Video Files', extensions: ['webm', 'mkv', 'mov', 'mp4', 'm4v', 'mxf', 'avi', 'mts', 'm2ts', 'mpg', 'mpeg', 'wmv'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const filePath = result.filePaths[0];
    pathGrants.allowRead(filePath);
    const stat = fs.statSync(filePath);
    const base = sanitizeOutputBase(path.basename(filePath));
    return {
      path: filePath,
      name: path.basename(filePath),
      size: stat.size,
      defaultOutputPath: path.join(path.dirname(filePath), `${base}.mp4`),
    };
  });

  ipcMain.handle('video_converter_pick_sequence_folder', async () => {
    const result = await dialog.showOpenDialog(ctx.mainWindow, {
      properties: ['openDirectory'],
      title: 'Choose Image Sequence Folder',
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const sequence = listImageSequenceFrames(result.filePaths[0]);
    pathGrants.allowReadDir(sequence.folder);
    const base = sanitizeOutputBase(path.basename(sequence.folder), 'image-sequence');
    return {
      path: sequence.folder,
      name: path.basename(sequence.folder),
      frameCount: sequence.frameCount,
      firstFrame: sequence.firstFrame,
      lastFrame: sequence.lastFrame,
      defaultOutputPath: path.join(path.dirname(sequence.folder), `${base}.mp4`),
    };
  });

  ipcMain.handle('video_converter_pick_output', async (_, args = {}) => {
    const format = conversionFormat(args.format);
    const suggested = typeof args.defaultPath === 'string' && args.defaultPath ? args.defaultPath
      : path.join(app.getPath('videos'), `${sanitizeOutputBase(args.defaultName, 'converted-video')}-${format.id}.${format.extension}`);
    const result = await dialog.showSaveDialog(ctx.mainWindow, { title: `Save ${format.label}`, defaultPath: suggested,
      filters: [{ name: format.label, extensions: [format.extension] }] });
    if (result.canceled || !result.filePath) return null;
    const chosen = result.filePath.toLowerCase().endsWith(`.${format.extension}`) ? result.filePath : `${result.filePath}.${format.extension}`;
    pathGrants.allowWriteFile(chosen);
    return { path: chosen };
  });

  ipcMain.handle('video_converter_reveal_path', async (_, args = {}) => {
    const filePath = assertAbsolutePath(args.path, 'output path');
    // Reveal only: openPath on a folder that is really an app bundle
    // (Something.app) would launch it.
    if (fs.existsSync(filePath)) shell.showItemInFolder(filePath);
    else if (fs.existsSync(path.dirname(filePath))) shell.showItemInFolder(path.dirname(filePath));
    return { success: true };
  });

  ipcMain.handle('video_converter_cancel', async () => {
    const job = ctx.activeVideoConverterJob;
    if (!job) return { success: false, error: 'No active conversion.' };
    job.cancelled = true;
    try { job.process?.kill?.('SIGTERM'); } catch { /* ignore */ }
    setTimeout(() => {
      if (ctx.activeVideoConverterJob === job) {
        try { job.process?.kill?.('SIGKILL'); } catch { /* ignore */ }
      }
    }, 1500).unref?.();
    return { success: true };
  });

  ipcMain.handle('video_converter_start', async (event, args = {}) => {
    if (ctx.activeVideoConverterJob) throw new Error('A video conversion is already running.');
    const mode = args.mode === 'sequence' ? 'sequence' : 'webm';
    const format = conversionFormat(args.format);
    const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : `vc-${Date.now().toString(36)}`;
    const outputPath = assertAbsolutePath(args.outputPath, 'output path');
    const staged = stageConversionOutput(outputPath, format.id);
    let sequenceTemp = null;
    const cleanup = () => {
      staged.cleanup();
      if (sequenceTemp) fs.rmSync(sequenceTemp, { recursive: true, force: true });
    };
    const reservedJob = { id: jobId, process: null, cancelled: false, cleanup };
    ctx.activeVideoConverterJob = reservedJob;
    try {
      const ffmpegPath = await require('../conversion-ffmpeg.cjs').resolveConversionFfmpeg(resolveFfmpegPath(), format.id);
      if (reservedJob.cancelled) throw new Error('Conversion cancelled.');
      const input = [];
      let durationSec = 0, totalFrames = 0;
      if (mode === 'sequence') {
        const sequence = listImageSequenceFrames(args.folderPath);
        const fps = clampNumber(args.fps, 1, 240, 30);
        const { tmpDir, listPath } = makeConcatList(sequence.frames, fps);
        sequenceTemp = tmpDir;
        totalFrames = sequence.frameCount;
        durationSec = totalFrames / fps;
        input.push('-f', 'concat', '-safe', '0', '-i', listPath, '-r', String(fps), '-frames:v', String(totalFrames), '-an');
      } else {
        const inputPath = assertAbsolutePath(args.inputPath, 'input video path');
        if (!fs.existsSync(inputPath)) throw new Error('Input video not found.');
        const decoderArgs = format.alpha ? await probeConversionInput(ffmpegPath, inputPath, reservedJob) : [];
        if (reservedJob.cancelled) throw new Error('Conversion cancelled.');
        input.push('-fflags', '+genpts', ...decoderArgs, '-i', inputPath, '-map', '0:v:0', '-map', '0:a:0?');
      }
      let outputOptions = args;
      let hdrSkipped = false;
      if (format.id === 'playback' && mode !== 'sequence') {
        const playback = await playbackConversionOptions(ffmpegPath, args.inputPath, reservedJob, args.longEdge);
        if (reservedJob.cancelled) throw new Error('Conversion cancelled.');
        outputOptions = { ...args, ...playback.options };
        hdrSkipped = playback.hdrSkipped;
      }
      const result = await spawnFfmpegConversion({ sender: event.sender, jobId, durationSec, totalFrames, outputPath, reservedJob, ffmpegPath,
        startMessage: `Converting to ${format.label}...`, completeMessage: `${format.label} conversion complete.`,
        progressMode: mode === 'sequence' ? 'frames' : 'time', cleanup, finalize: () => staged.complete(),
        args: ['-hide_banner', '-nostdin', '-n', '-progress', 'pipe:2', '-nostats', ...input,
          ...conversionOutputArgs(format.id, outputOptions), staged.temporaryPath],
      });
      return { ...result, hdrSkipped };
    } catch (error) {
      if (ctx.activeVideoConverterJob === reservedJob) ctx.activeVideoConverterJob = null;
      cleanup(); throw error;
    }
  });

  // Settings > Performance > Video Decoding: short clips in common formats
  // for the render core to probe, so the panel reports what really plays in
  // hardware here. Made once with the bundled ffmpeg and reused.
  ipcMain.handle('video_decode_test_clips', async () => {
    const dir = path.join(app.getPath('temp'), 'ghost-arcade-decode-check-v1');
    return require('../decode-test-clips.cjs').ensureDecodeTestClips(resolveFfmpegPath(), dir);
  });

  // "Convert for smooth playback" on a clip the core decodes in software:
  // the Playback preset, written beside the original (the renderer cannot
  // choose where), or under Videos/Ghost Arcade/Converted when that folder
  // is read-only. The renderer then points its layers and clips at it.
  ipcMain.handle('video_convert_for_playback', async (event, args = {}) => {
    if (ctx.activeVideoConverterJob) throw new Error('Another video conversion is running. Try again when it finishes.');
    const inputPath = assertAbsolutePath(args.inputPath, 'input video path');
    let stat = null;
    try { stat = fs.statSync(inputPath); } catch { /* reported below */ }
    if (!stat?.isFile()) throw new Error('The video file was not found.');
    const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : `vp-${Date.now().toString(36)}`;
    let outputPath = playbackOutputPath(inputPath);
    let staged;
    try {
      staged = stageConversionOutput(outputPath, 'playback');
    } catch (error) {
      if (!['EACCES', 'EPERM', 'EROFS'].includes(error?.code)) throw error;
      const fallbackDir = path.join(app.getPath('videos'), 'Ghost Arcade', 'Converted');
      outputPath = playbackOutputPath(inputPath, fallbackDir);
      staged = stageConversionOutput(outputPath, 'playback');
    }
    const cleanup = () => staged.cleanup();
    const reservedJob = { id: jobId, process: null, cancelled: false, cleanup };
    ctx.activeVideoConverterJob = reservedJob;
    try {
      const ffmpegPath = resolveFfmpegPath();
      const playback = await playbackConversionOptions(ffmpegPath, inputPath, reservedJob, args.longEdge);
      if (reservedJob.cancelled) throw new Error('Conversion cancelled.');
      const result = await spawnFfmpegConversion({ sender: event.sender, jobId, durationSec: 0, totalFrames: 0, outputPath, reservedJob, ffmpegPath,
        startMessage: 'Converting for smooth playback...', completeMessage: 'Converted for smooth playback.',
        progressMode: 'time', cleanup, finalize: () => staged.complete(),
        args: ['-hide_banner', '-nostdin', '-n', '-progress', 'pipe:2', '-nostats', '-fflags', '+genpts',
          '-i', inputPath, '-map', '0:v:0', '-map', '0:a:0?',
          ...conversionOutputArgs('playback', playback.options), staged.temporaryPath],
      });
      // The renderer swaps its layers and clips over to the new file: it has to
      // be readable (ghost-asset://, project media) like a file the user picked.
      pathGrants.allowRead(outputPath);
      return { ...result, outputPath, hdrSkipped: playback.hdrSkipped, encoder: playback.encoder };
    } catch (error) {
      if (ctx.activeVideoConverterJob === reservedJob) ctx.activeVideoConverterJob = null;
      cleanup(); throw error;
    }
  });

  // ── Native output live recording (main-process IOSurface capture) ──
  ipcMain.handle('native_output_recording_start', async (event, args = {}) => {
    try {
      const result = await startNativeOutputRecording(args);
      if (result?.success) watchNativeRecordingOwner(ctx.nativeOutputRecording, event.sender);
      return result;
    } catch (err) {
      return { success: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('native_recording_codecs', async () => {
    try {
      return { success: true, ...(await nativeRecordingCodecs()) };
    } catch (err) {
      return { success: false, error: err?.message || String(err), codecs: [] };
    }
  });
  ipcMain.handle('native_output_recording_stop', async () => {
    try {
      return await stopNativeOutputRecording();
    } catch (err) {
      return { success: false, error: err?.message || String(err) };
    }
  });
}

module.exports = { register };
