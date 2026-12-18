import { mediaLibrary } from '../stores/media';
import { pathToFileUrl, type AssetRef } from '../storage/assetRegistry';
import { generateUUID } from '../utils/uuid';
import { isElectron, invoke } from '../bridge';
import {
  getNativeRendererCapabilities,
  getNativeRendererFrameSnapshot,
  getNativeRendererStatus,
  submitNativeRendererCommands,
} from '../api/native-renderer';
import type { OfflineRenderSettings } from './offlineRender';
import { createLiveFramePacer, liveFrameRepeat, streamFramesInFlight, type LiveFrameSlot } from './liveFramePacing';
import type { StageFrameSink } from '../stage3d/store';
import type { RecorderHandle } from './recorder';
import { epochFromPerformance } from '../utils/epochClock';
import {
  recordingRequest,
  recordTargetParams,
  type RecordingCodecId,
  type RecordingSource,
} from './recordingSources';
import {
  cancelNativeMp4FrameEncoder,
  finishNativeMp4FrameEncoder,
  formatErr,
  promptSaveMp4,
  startNativeMp4FrameEncoder,
  thumbnailFromVideoUrl,
  writeNativeMp4Frame,
  writeNativeRendererMp4Frame,
  type NativeMp4FrameEncoderSession,
} from './offlineRender';

export type NativeLiveFrame = { data: Uint8Array; width: number; height: number };

export interface NativeLiveFrameRecorderOptions {
  captureFrame: (width: number, height: number) => Promise<NativeLiveFrame>;
  /** A live view that can hand over its renders as they are drawn (the
   *  Stage Sim): used instead of `captureFrame`, so every frame slot gets
   *  its own render and the read-back never stalls the view. */
  streamFrames?: (width: number, height: number, sink: StageFrameSink) => () => void;
  /** Stream only: a render was kept for the frame due at this instant
   *  (epoch ms). Runs in that render, before its pixels arrive. */
  onFrameDue?: (dueAtEpochMs: number) => void;
  width: number;
  height: number;
  fps?: number;
  quality?: OfflineRenderSettings['quality'];
  namePrefix?: string;
  unavailableMessage?: string;
  /** After saving to the media library, show a Save dialog and copy the
   *  MP4 to the chosen path (same as the main recorder's Auto-download). */
  promptSave?: boolean;
  onDurationUpdate?: (seconds: number) => void;
  /** `savedPath` is where the Save dialog copied the file, or null when
   *  it was cancelled / not shown (the recording is in the media library). */
  onComplete?: (savedPath?: string | null) => void;
  onError?: (error: Error) => void;
  /** Runs after the MP4 is finalized on disk but before it is registered
   *  in the media library — the hook the audio-sidecar mux uses so the
   *  library entry already carries its audio track. */
  finalizeOutput?: (outputPath: string, result?: { nativeAudio: boolean }) => Promise<void> | void;
  /** Frame 0 of the file stands for this wall-clock instant (epoch ms, see
   *  utils/epochClock); frames are paced from it. */
  onStart?: (startedAtEpochMs: number) => void;
}

export interface NativeRendererLiveFrameRecorderOptions {
  width: number;
  height: number;
  /** Record the core's LIVE clock output as-is: no output resize, no
   *  manual frame times — each frame snapshots whatever the core is
   *  presenting right now. Used by the app's REC button. The default
   *  (false) is the deterministic manual-clock path used by the
   *  projection-sim reel recorder. */
  liveClock?: boolean;
  /** Live clock only: wall-clock instant (Date.now()) frame 0 stands for,
   *  normally the REC press. Setup before the first capture is covered by
   *  the first captured frame instead of being cut from the file. */
  requestedAtUnixMs?: number;
  /** After saving to the media library, show a Save dialog and copy the
   *  MP4 to the chosen path (live REC parity with the old recorder's
   *  auto-download prompt). */
  promptSave?: boolean;
  /** Live clock only: tap the core's clip audio mix for the duration of the
   *  recording; `finalizeOutput` then receives `nativeAudio: true`. */
  nativeAudio?: boolean;
  /** Live clock with `nativeAudio`: whether the main process got the core's
   *  clip audio tap running. */
  onNativeAudioStart?: (running: boolean) => void;
  /** Live clock only: record one layer / VJ row / Screen instead of the
   *  program output (the core's record target or slice output). */
  source?: RecordingSource;
  /** Live clock only: codec (H.264 MP4 unless given). */
  codec?: RecordingCodecId;
  fps?: number;
  quality?: OfflineRenderSettings['quality'];
  namePrefix?: string;
  unavailableMessage?: string;
  prepareFrame?: (frameIndex: number, timeSeconds: number) => Promise<void> | void;
  restore?: () => Promise<void> | void;
  onDurationUpdate?: (seconds: number) => void;
  onComplete?: () => void;
  onError?: (error: Error) => void;
  /** Runs after the MP4 is finalized on disk but before it is registered
   *  in the media library — the hook the audio-sidecar mux uses so the
   *  library entry already carries its audio track. */
  finalizeOutput?: (outputPath: string, result?: { nativeAudio: boolean }) => Promise<void> | void;
}

const MAX_WRITES_IN_FLIGHT = 2;
/** Stop waits for queued stage frames as long as one arrives or is written
 *  at least this often. */
const STREAM_STALL_MS = 5000;
function delay(ms: number): Promise<void> {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(formatErr(err));
}

function recordingName(prefix: string): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `${prefix} ${timestamp}`;
}

function nativePixelFormatForOutput(format: string | null | undefined): 'rgba' | 'bgra' {
  return /bgra/i.test(String(format ?? '')) ? 'bgra' : 'rgba';
}

async function ensureNativeFrameExportReady(message?: string): Promise<void> {
  const caps = await getNativeRendererCapabilities();
  const methods = Array.isArray(caps?.implemented_methods) ? caps.implemented_methods : [];
  const features = caps?.features ?? {};
  const ready = !!(
    caps?.core_capabilities_confirmed &&
    features.native_recording &&
    features.native_frame_export &&
    features.frame_snapshot_export &&
    methods.includes('export_frame_snapshot')
  );
  if (!ready) {
    throw new Error(message || 'Native renderer frame recording is not available in this build.');
  }
}

async function saveMp4ToLibrary(
  session: NativeMp4FrameEncoderSession,
  frames: number,
  namePrefix: string,
  finalizeOutput?: (outputPath: string, result?: { nativeAudio: boolean }) => Promise<void> | void,
): Promise<{ outputPath: string; name: string; extension: string }> {
  const encoded = await finishNativeMp4FrameEncoder(session);
  const extension = session.extension || 'mp4';
  if (finalizeOutput) {
    try {
      await finalizeOutput(encoded.outputPath, { nativeAudio: encoded.nativeAudio });
    } catch (err) {
      // The video is already safe on disk; a failed finalize (audio mux)
      // degrades to a silent recording rather than losing the capture.
      console.warn('[NativeLiveRec] finalizeOutput failed:', err);
    }
  }
  const url = pathToFileUrl(encoded.outputPath);
  const durationSeconds = encoded.frames / Math.max(1, session.fps);
  const thumbnail = await thumbnailFromVideoUrl(url, Math.min(2, durationSeconds * 0.4));
  const name = recordingName(namePrefix);
  const assetRef: AssetRef = {
    kind: 'local-file',
    originalPath: encoded.outputPath,
    name: `${name}.${extension}`,
    mime: session.mime || 'video/mp4',
    size: encoded.size,
    lastModified: Date.now(),
  };

  mediaLibrary.addItem({
    id: generateUUID(),
    name,
    type: 'video',
    src: url,
    thumbnail,
    _assetRef: assetRef,
  });
  return { outputPath: encoded.outputPath, name, extension };
}

/** Poll until a shared texture the core is about to render (record target
 *  or Screen slice) exists and has drawn; returns its size. */
async function waitForCaptureSource(captureSource: string, timeoutMs = 4000): Promise<{ width: number; height: number }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let state: { width?: number; height?: number; frame?: number } | null = null;
    if (captureSource === 'record_target') {
      state = await invoke<any>('native_renderer_get_record_target_state', {}).catch(() => null);
    } else {
      const id = captureSource.slice('slice:'.length);
      const slices = await invoke<any>('native_renderer_get_slice_output_state', {}).catch(() => null);
      state = Array.isArray(slices?.slices) ? slices.slices.find((entry: any) => entry?.id === id) ?? null : null;
    }
    if (state && Number(state.width) > 0 && Number(state.height) > 0 && Number(state.frame ?? 1) > 0) {
      return { width: Number(state.width), height: Number(state.height) };
    }
    if (Date.now() > deadline) throw new Error('The recording source is not rendering.');
    await delay(50);
  }
}

/**
 * Desktop live recorder backed by native FFmpeg.
 *
 * Callers provide a synchronous-with-render capture hook returning
 * top-down RGBA frames. The recorder throttles to the requested FPS and
 * streams raw frames into the native MP4 pipe, avoiding MediaRecorder
 * and browser compositor capture.
 */
export async function startNativeLiveFrameRecording(
  options: NativeLiveFrameRecorderOptions,
): Promise<RecorderHandle | null> {
  if (!isElectron) {
    throw new Error(options.unavailableMessage || 'Native live recording requires the desktop app.');
  }

  const width = Math.max(2, Math.round(options.width));
  const height = Math.max(2, Math.round(options.height));
  const fps = Math.max(1, Math.min(60, Math.round(options.fps ?? 30)));
  const namePrefix = options.namePrefix || 'Recording';
  const session = await startNativeMp4FrameEncoder({
    width,
    height,
    fps,
    quality: options.quality ?? 'high',
    filename: namePrefix,
  }, 0, 'rgba');

  let active = true;
  let finishing = false;
  let duration = 0;
  /** Frames handed to the encoder queue (written or in flight). */
  let frameIndex = 0;
  let rafId = 0;
  let pumpPromise: Promise<void> | null = null;
  // Writes stay in order on one chain; a capture may run while the
  // previous frame is still crossing IPC, at most MAX_WRITES_IN_FLIGHT deep.
  let writeChain: Promise<void> = Promise.resolve();
  let writesInFlight = 0;
  let writeError: unknown = null;
  const startedAt = performance.now();
  options.onStart?.(epochFromPerformance(startedAt));
  const frameMs = 1000 / fps;
  let nextFrameAt = startedAt;

  const durationTimer = window.setInterval(() => {
    if (!active && !finishing) return;
    duration = Math.max(0, Math.floor((performance.now() - startedAt) / 1000));
    options.onDurationUpdate?.(duration);
  }, 250);

  const cleanupTimers = () => {
    window.clearInterval(durationTimer);
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = 0;
  };

  const fail = async (err: unknown) => {
    if (!active && !finishing) return;
    active = false;
    finishing = false;
    cleanupTimers();
    stopStream?.();
    stopStream = null;
    await cancelNativeMp4FrameEncoder(session);
    options.onError?.(toError(err));
  };

  const captureAndWrite = async () => {
    try {
      if (writeError) throw writeError;
      if (writesInFlight >= MAX_WRITES_IN_FLIGHT) await writeChain;
      const frame = await options.captureFrame(width, height);
      if (!active || finishing) return;
      // Wall-clock pacing: a capture that arrives late also covers the
      // frame slots it missed, so the file plays back in real time instead
      // of sped up when the view renders slower than the recording rate.
      const repeat = liveFrameRepeat(frameIndex, performance.now() - startedAt, fps);
      const first = frameIndex;
      frameIndex += repeat;
      writesInFlight++;
      writeChain = writeChain
        .then(() => writeNativeMp4Frame(session, first, frame, repeat))
        .catch((err) => { writeError ??= err; })
        .finally(() => { writesInFlight--; });
    } catch (err) {
      if (!active || finishing) return;
      await fail(err);
    }
  };

  const schedule = () => {
    if (!active || finishing) return;
    rafId = window.requestAnimationFrame(() => {
      if (!active || finishing) return;
      const now = performance.now();
      if (now + 1 < nextFrameAt) {
        schedule();
        return;
      }
      nextFrameAt = Math.max(nextFrameAt + frameMs, now + frameMs);
      pumpPromise = captureAndWrite().finally(() => {
        pumpPromise = null;
        schedule();
      });
    });
  };

  // ── Stream mode: the view offers every render; the pacer keeps the one
  // nearest each frame slot. Pixels arrive a frame or two later, in order.
  let stopStream: (() => void) | null = null;
  let framesInFlight = 0;
  /** Frames the encoder has taken (stream mode). */
  let framesWritten = 0;
  /** Stop gave up waiting for the view: frames still queued are dropped. */
  let abandonWrites = false;
  let streamProgress: (() => void) | null = null;
  const frameSettled = () => {
    framesInFlight--;
    streamProgress?.();
  };
  const pacer = createLiveFramePacer(fps, startedAt);
  const maxFramesInFlight = streamFramesInFlight(width, height, fps);
  const streamSink: StageFrameSink = {
    beforeRender(nowMs) {
      if (!active || finishing) return null;
      if (writeError) {
        void fail(writeError);
        return null;
      }
      // Backed up (encoder or IPC slower than real time): let this render
      // pass; a later one fills the slots with its picture.
      if (framesInFlight >= maxFramesInFlight) return null;
      const slot = pacer.take(nowMs);
      if (!slot) return null;
      framesInFlight++;
      frameIndex = pacer.queued;
      options.onFrameDue?.(epochFromPerformance(slot.dueAtMs));
      return slot;
    },
    frame(frame, tag) {
      const slot = tag as LiveFrameSlot;
      writeChain = writeChain
        .then(async () => {
          if (writeError || abandonWrites) return;
          // A kept render that never arrived (lost) left its slots open:
          // this picture fills them, so the encoder's frame order holds.
          const end = slot.first + slot.repeat;
          if (end <= framesWritten) return;
          await writeNativeMp4Frame(session, framesWritten, frame, end - framesWritten);
          framesWritten = end;
        })
        .catch((err) => { writeError ??= err; })
        .finally(() => {
          // The bytes have gone to the encoder: the view may reuse them.
          frame.release?.();
          frameSettled();
        });
    },
    lost() {
      frameSettled();
    },
    error(err) {
      if (!active || finishing) {
        writeError ??= err;
        return;
      }
      void fail(err);
    },
  };
  // Waits while frames keep arriving and being written, however many are
  // queued (a loaded machine can have seconds of footage waiting for the
  // encoder); gives up only when nothing moves for STREAM_STALL_MS.
  const waitStreamIdle = () => new Promise<void>((resolve) => {
    if (framesInFlight <= 0) { resolve(); return; }
    let timer = 0;
    const done = () => { window.clearTimeout(timer); streamProgress = null; resolve(); };
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(done, STREAM_STALL_MS);
    };
    streamProgress = () => {
      if (framesInFlight <= 0) done();
      else arm();
    };
    arm();
  });

  const finish = async () => {
    if (finishing || !active) return;
    active = false;
    finishing = true;
    cleanupTimers();
    if (pumpPromise) {
      await Promise.race([pumpPromise.catch(() => {}), delay(1500)]);
    }
    try {
      const streamed = !!stopStream;
      if (stopStream) {
        stopStream();
        stopStream = null;
        await waitStreamIdle();
        if (framesInFlight > 0) {
          // The view stopped handing frames over (window hidden, context
          // lost). Keep what the encoder has rather than losing the take.
          console.warn(`[NativeLiveRec] ${framesInFlight} frame(s) never arrived; saving the ${framesWritten} written.`);
          abandonWrites = true;
        }
      }
      await writeChain;
      if (streamed) frameIndex = framesWritten;
      if (writeError) {
        // A failed write leaves the frames before it intact: save those.
        console.warn('[NativeLiveRec] a frame write failed; saving the frames before it:', writeError);
      }
      if (frameIndex <= 0) {
        await cancelNativeMp4FrameEncoder(session);
        throw writeError ?? new Error('Recording stopped before any frames were captured.');
      }
      const saved = await saveMp4ToLibrary(session, frameIndex, namePrefix, options.finalizeOutput);
      const savedPath = options.promptSave
        ? await promptSaveMp4(saved.outputPath, saved.name, 'Save Recording', saved.extension)
        : null;
      options.onComplete?.(savedPath);
    } catch (err) {
      await cancelNativeMp4FrameEncoder(session);
      options.onError?.(toError(err));
    } finally {
      finishing = false;
    }
  };

  if (options.streamFrames) stopStream = options.streamFrames(width, height, streamSink);
  else schedule();

  return {
    stop() {
      void finish();
    },
    get isRecording() {
      return active;
    },
    get duration() {
      return duration;
    },
    get hasAudio() {
      return false;
    },
  };
}

/**
 * Desktop live recorder backed by native renderer snapshots.
 *
 * This path keeps rendering and readback inside the Rust render core,
 * then streams raw snapshots directly to the desktop MP4 frame
 * encoder. It is the live-recording equivalent of the offline native
 * render path and avoids browser canvas capture entirely.
 */
export async function startNativeRendererLiveFrameRecording(
  options: NativeRendererLiveFrameRecorderOptions,
): Promise<RecorderHandle | null> {
  if (!isElectron) {
    throw new Error(options.unavailableMessage || 'Native renderer recording requires the desktop app.');
  }

  await ensureNativeFrameExportReady(options.unavailableMessage);

  const liveClock = !!options.liveClock;
  const fps = Math.max(1, Math.min(60, Math.round(options.fps ?? 30)));
  const namePrefix = options.namePrefix || 'Recording';
  // Live REC of one layer / Screen, or a transparent composition, reads the
  // core's record target or slice output instead of the program output.
  const request = liveClock && (options.source || options.codec)
    ? recordingRequest(options.source ?? { kind: 'composition' }, options.codec)
    : null;
  const captureSource = request?.captureSource ?? 'output';
  const recordTarget = request ? recordTargetParams(request.source, request.alpha) : null;

  // Start-up is one transaction. Every change it makes to the core (record
  // target, offline output size) registers its undo before the next await,
  // so a failure at any step rolls back exactly what had been done. Once the
  // encoder runs, the running job owns the same undo list.
  const undo: Array<{ what: string; run: () => Promise<unknown> }> = [];
  let restorePromise: Promise<void> | null = null;
  const restoreOnce = (): Promise<void> => (restorePromise ??= (async () => {
    for (const step of undo.splice(0).reverse()) {
      try {
        await step.run();
      } catch (error) {
        console.warn(`[Recorder] could not undo ${step.what}:`, error);
      }
    }
    try {
      await options.restore?.();
    } catch (error) {
      console.warn('[Recorder] restore failed:', error);
    }
  })());

  let width = 0;
  let height = 0;
  let startedSession: Awaited<ReturnType<typeof startNativeMp4FrameEncoder>> | null = null;
  try {
    let sourceSize: { width: number; height: number } | null = null;
    if (recordTarget) {
      // One layer, or a composition with transparency, records from a shared
      // texture, which the core only has on macOS and Windows. On Linux it
      // refuses at once; say so instead of waiting for a source that never renders.
      const linux = /Linux/i.test(globalThis.navigator?.userAgent ?? '');
      undo.push({ what: 'the record target', run: () => invoke('native_renderer_set_record_target', { kind: 'none' }) });
      const applied = await invoke<unknown>('native_renderer_set_record_target', recordTarget)
        .catch((error) => { if (linux) return null; throw error; });
      if (applied == null && linux) {
        throw new Error('Recording a single layer or transparency is not available on Linux. Record the composition instead.');
      }
    }
    if (captureSource !== 'output') sourceSize = await waitForCaptureSource(captureSource);

    const restoreStatus = await getNativeRendererStatus().catch(() => null);
    // Live REC records the output exactly as it is being presented —
    // never resize the projector output mid-show.
    width = sourceSize ? sourceSize.width : liveClock && restoreStatus
      ? Math.max(2, Math.round(restoreStatus.output_width))
      : Math.max(2, Math.round(options.width));
    height = sourceSize ? sourceSize.height : liveClock && restoreStatus
      ? Math.max(2, Math.round(restoreStatus.output_height))
      : Math.max(2, Math.round(options.height));

    if (!liveClock) {
      if (restoreStatus) {
        undo.push({
          what: 'the output size',
          run: () => submitNativeRendererCommands([{
            type: 'set_output',
            width: restoreStatus.output_width,
            height: restoreStatus.output_height,
            refresh_hz: restoreStatus.output_refresh_hz || restoreStatus.target_fps || 60,
          }]),
        });
      }
      await submitNativeRendererCommands([{ type: 'set_output', width, height, refresh_hz: fps }]);
      await options.prepareFrame?.(0, 0);
      // Offline renders keep the blank-frame check: a dark first frame
      // means the scene never reached the core.
      const probe = await getNativeRendererFrameSnapshot(false, { time: 0, frame_index: 0 });
      if (probe.width !== width || probe.height !== height || probe.dark_frame || Number(probe.nonzero_pixels ?? 0) <= 0) {
        throw new Error(
          `Native renderer stage capture probe failed (${probe.width}x${probe.height}, dark=${probe.dark_frame}, nonzero=${probe.nonzero_pixels})`,
        );
      }
    }
    // Live capture only needs the source's readiness and size, which the
    // status and the capture source already gave: no frame read for it.

    const nativeStatus = await getNativeRendererStatus();
    const pixelFormat = nativePixelFormatForOutput(nativeStatus.output_format);
    const started = await startNativeMp4FrameEncoder({
      width,
      height,
      fps,
      quality: options.quality ?? 'high',
      filename: namePrefix,
      codec: request?.codec.id,
    }, 0, pixelFormat, captureSource);
    startedSession = started;
    undo.push({ what: 'the encoder', run: () => cancelNativeMp4FrameEncoder(started) });
  } catch (err) {
    await restoreOnce();
    throw err;
  }
  const session = startedSession!;
  // The encoder now outlives start-up: its cancel stays with stop/fail, not
  // with the start-up undo.
  undo.pop();

  const liveControl = (action: 'start' | 'stop' | 'status') => invoke<{ success: boolean; frames: number; error?: string; nativeAudio?: boolean }>(
    'mp4_frame_encoder_live_control', { jobId: session.jobId, action,
      ...(action === 'start' && options.nativeAudio ? { nativeAudio: true } : {}),
      ...(action === 'start' && options.requestedAtUnixMs ? { startedAtUnixMs: options.requestedAtUnixMs } : {}) });
  if (liveClock) {
    try {
      const result = await liveControl('start');
      if (!result.success) throw new Error(result.error || 'Could not start live recording');
      if (options.nativeAudio) options.onNativeAudioStart?.(result.nativeAudio === true);
    } catch (error) {
      await cancelNativeMp4FrameEncoder(session).catch((e) => console.warn('[Recorder] could not cancel the encoder:', e));
      await restoreOnce();
      throw error;
    }
  }

  let active = true;
  let finishing = false;
  let duration = 0;
  let frameIndex = 0;
  let rafId = 0;
  let pumpPromise: Promise<void> | null = null;
  const startedAt = performance.now();
  const frameMs = 1000 / fps;
  let nextFrameAt = startedAt;

  let statusPending = false;
  const durationTimer = window.setInterval(() => {
    if (!active && !finishing) return;
    duration = Math.max(0, Math.floor((performance.now() - startedAt) / 1000));
    options.onDurationUpdate?.(duration);
    if (liveClock && active && !statusPending) {
      statusPending = true;
      void liveControl('status').then(async result => {
        if (active && (!result.success || result.error)) await fail(new Error(result.error || 'Recording stopped'));
      }).catch(async error => { if (active) await fail(error); }).finally(() => { statusPending = false; });
    }
  }, 250);

  const cleanupTimers = () => {
    window.clearInterval(durationTimer);
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = 0;
  };

  const fail = async (err: unknown) => {
    if (!active && !finishing) return;
    active = false;
    finishing = false;
    cleanupTimers();
    await cancelNativeMp4FrameEncoder(session);
    await restoreOnce().catch(() => {});
    options.onError?.(toError(err));
  };

  const captureAndWrite = async () => {
    try {
      const timeSeconds = frameIndex / fps;
      if (!liveClock) await options.prepareFrame?.(frameIndex, timeSeconds);
      if (!active || finishing) return;
      await writeNativeRendererMp4Frame(session, frameIndex, timeSeconds);
      frameIndex++;
    } catch (err) {
      if (!active || finishing) return;
      await fail(err);
    }
  };

  const schedule = () => {
    if (!active || finishing) return;
    rafId = window.requestAnimationFrame(() => {
      if (!active || finishing) return;
      const now = performance.now();
      if (now + 1 < nextFrameAt) {
        schedule();
        return;
      }
      nextFrameAt = Math.max(nextFrameAt + frameMs, now + frameMs);
      pumpPromise = captureAndWrite().finally(() => {
        pumpPromise = null;
        schedule();
      });
    });
  };

  const finish = async () => {
    if (finishing || !active) return;
    active = false;
    finishing = true;
    cleanupTimers();
    if (pumpPromise) {
      await Promise.race([pumpPromise.catch(() => {}), delay(1500)]);
    }
    try {
      if (liveClock) {
        const result = await liveControl('stop');
        if (!result.success || result.error) throw new Error(result.error || 'Recording stopped');
        frameIndex = result.frames;
      }
      if (frameIndex <= 0) {
        await cancelNativeMp4FrameEncoder(session);
        throw new Error('Recording stopped before any native renderer frames were captured.');
      }
      const saved = await saveMp4ToLibrary(session, frameIndex, namePrefix, options.finalizeOutput);
      await restoreOnce();
      if (options.promptSave) await promptSaveMp4(saved.outputPath, saved.name, 'Save Recording', saved.extension);
      options.onComplete?.();
    } catch (err) {
      await cancelNativeMp4FrameEncoder(session);
      await restoreOnce().catch(() => {});
      options.onError?.(toError(err));
    } finally {
      finishing = false;
    }
  };

  if (!liveClock) schedule();

  return {
    stop() {
      void finish();
    },
    get isRecording() {
      return active;
    },
    get duration() {
      return duration;
    },
    get hasAudio() {
      return false;
    },
  };
}
