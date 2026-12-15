/**
 * Export for iPad, pre-render: frames on the deterministic offline clock.
 *
 * The same clock the offline render uses (recording/offlineRender.ts): frame
 * i is show time `start + i / fps` exactly, every clock the app has is moved
 * to it (renderClock.ts for the live engines, ISF, Screen FX, the audio
 * analysis at a fixed 60 a second, the core's render clock, the three.js / p5
 * pages), and the core steps its simulations once to that time before the
 * frame is read. Frames stream from the core to the native encoder; none are
 * kept.
 *
 * Differences from the offline render: nothing goes to the media library and
 * no save dialog is shown; the sound the content reacts to is the show's
 * soundtrack or silence (never a live input, which can't be repeated); the
 * Show is only moved when the caller asks (the Show video), never for a
 * single layer.
 */
import { get } from 'svelte/store';
import { setISFManualTime } from '../../isf/renderer';
import { setStageEffectsManualTime } from '../../stores/stageEffects';
import { getVisualAudioSnapshot, pumpVisualAudio, setVisualAudioManualTime } from '../../audio/visualAudio';
import { nativeJsCanvasHosts, pageAudioFields } from '../../renderer/nativeJsCanvasHosts';
import { project } from '../../stores/layers';
import { audioStore } from '../../stores/audio';
import { audioAnalyzer } from '../../audio/analyzer';
import { OfflineFileAudioAnalyzer, offlineFileAudioTime, type OfflineFileAudioSession } from '../../audio/offlineFileAudio';
import { getActiveNativeRendererSync } from '../../sync/nativeRendererSync';
import { prepareShowOfflineAudio } from '../../audio/showAudio';
import { keyframeTimeline } from '../../stores/keyframeTimeline';
import { layerSequencer } from '../../stores/layerSequencer';
import { vjLayerSequencer } from '../../stores/vjLayerSequencer';
import { currentShowTrackFrame, showTimeline } from '../../stores/showTimeline';
import { EXPORT_SAMPLE_RATE, TimelineSoundStream } from '../../timeline/sound/soundExport';
import { analysisStepsUpTo, frameCount, frameTime, framesDuration } from '../../recording/renderRate';
import { beginRenderClock, endRenderClock, setRenderClockSeconds } from '../../recording/renderClock';
import {
  cancelNativeMp4FrameEncoder,
  finishNativeMp4FrameEncoder,
  startNativeMp4FrameEncoder,
  writeNativeRendererMp4Frame,
  type NativeMp4FrameEncoderSession,
} from '../../recording/offlineRender';
import { getNativeRendererCapabilities, getNativeRendererStatus, submitNativeRendererCommands } from '../../api/native-renderer';

/** How long a pre-render waits for a core that is still starting. */
const SYNC_WAIT_MS = 30_000;

export class PrerenderCancelled extends Error {
  readonly code = 'cancelled';
  constructor() { super('Pre-render cancelled'); }
}

export interface FrameLoopOptions {
  width: number;
  height: number;
  fps: number;
  /** Show time of frame 0. */
  start: number;
  seconds: number;
  /** What audio-reactive content hears: the show's soundtrack (in show time) or silence. */
  audio: 'soundtrack' | 'silence';
  /** Move the Show / Timeline with the clock (the Show video). Off: the show stays where it is. */
  driveShow: boolean;
  /** Encoder file name, without extension (main puts it in its generated-video folder). */
  filename: string;
  signal?: AbortSignal;
  onFrame?: (done: number, total: number) => void;
  /**
   * Instead of encoding, hand each made frame to this (reference captures
   * for checks): it must read the frame from the core itself, stepping it to
   * `time` by `step`.
   */
  frameSink?: (index: number, time: number, step: number) => Promise<void>;
  /** Runs after each frame is made and written, before the next (checks read the frame back here). */
  afterFrame?: (index: number, time: number) => Promise<void> | void;
  /** Runs once the clocks are held and the core is at the render's size, before frame 0. */
  beforeFirstFrame?: () => Promise<void> | void;
}

export interface FrameLoopResult {
  /** The encoded file (H.264, main's generated-video folder), or null with a frameSink. */
  outputPath: string | null;
  frames: number;
  seconds: number;
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function pixelFormat(format: string): 'rgba' | 'bgra' {
  const f = String(format || '').toLowerCase();
  if (f.includes('bgra')) return 'bgra';
  if (f.includes('rgba')) return 'rgba';
  throw new Error(`The render core's output format can't be recorded: ${format || 'unknown'}`);
}

function pageName(sourceId: string): string {
  const layer = get(project).layers.find((l) => l.source?.id === sourceId);
  return layer?.name || layer?.source?.name || sourceId;
}

/** The show's soundtrack as analysis frames in show time, or null when it has none. */
async function soundtrackSession(endT: number): Promise<{ session: OfflineFileAudioSession; stream: TimelineSoundStream | null } | null> {
  const show = get(showTimeline);
  if (show.doc === 'timeline' && show.audioTracks.some((t) => !t.muted && t.url && t.volume > 0)) {
    const stream = await TimelineSoundStream.open(show, endT, { sampleRate: EXPORT_SAMPLE_RATE, sink: null });
    if (!stream) return null;
    return {
      stream,
      session: {
        analyzer: new OfflineFileAudioAnalyzer(stream.mono, stream.sampleRate, { bandSmoothing: audioAnalyzer.getSmoothing() }),
        startOffsetSeconds: 0,
        loop: false,
        durationSeconds: stream.frames / stream.sampleRate,
        label: 'Timeline sound rows',
      },
    };
  }
  if (show.audioTracks.some((t) => !t.muted && t.url && t.duration > 0)) {
    const session = await prepareShowOfflineAudio(show.audioTracks, show.duration, { loop: show.loop, bandSmoothing: audioAnalyzer.getSmoothing() });
    return session ? { session, stream: null } : null;
  }
  return null;
}

function silenceSession(): OfflineFileAudioSession {
  return {
    analyzer: new OfflineFileAudioAnalyzer(new Float32Array(1), EXPORT_SAMPLE_RATE, { bandSmoothing: audioAnalyzer.getSmoothing() }),
    startOffsetSeconds: 0,
    loop: false,
    durationSeconds: 0,
    label: 'Silence',
  };
}

/**
 * Render `seconds` from show time `start` on the offline clock and encode it.
 * Whatever happens, every clock, the core's size and the show are handed
 * back as they were.
 */
export async function renderFrames(opts: FrameLoopOptions): Promise<FrameLoopResult> {
  const { width, height, fps } = opts;
  const startT = Math.max(0, opts.start);
  const totalFrames = frameCount(opts.seconds, fps);
  const seconds = framesDuration(totalFrames, fps);
  const step = framesDuration(1, fps);
  const endT = startT + seconds;
  const checkStop = () => { if (opts.signal?.aborted) throw new PrerenderCancelled(); };
  const sync = () => getActiveNativeRendererSync();

  const caps = await getNativeRendererCapabilities();
  if (!caps?.features?.frame_snapshot_export || !caps.implemented_methods?.includes('export_frame_snapshot')) {
    throw new Error('Pre-rendering needs the render core, and this one can\'t export frames.');
  }

  const show = get(showTimeline);
  const showWasPlaying = show.isPlaying;
  const showParkedAt = show.isPlaying ? null : show.currentTime;
  let restoreWidth = 0;
  let restoreHeight = 0;
  let restoreHz = 60;
  let outputChanged = false;
  let clockHeld = false;
  let pagesOnClock = false;
  let renderClockOn = false;
  let analysisHeld = false;
  let encoder: NativeMp4FrameEncoderSession | null = null;
  let encoderFinished = false;

  try {
    if (showWasPlaying) showTimeline.pause();

    // ─── What the content hears ─────────────────────────────────────
    let audio: { session: OfflineFileAudioSession; stream: TimelineSoundStream | null; showTime: boolean } | null = null;
    if (opts.audio === 'soundtrack') {
      const found = await soundtrackSession(endT);
      if (found) audio = { ...found, showTime: true };
    }
    if (!audio) audio = { session: silenceSession(), stream: null, showTime: false };
    audioAnalyzer.beginAnalysisHold();
    analysisHeld = true;
    checkStop();

    // ─── The core at the render's size, on the render's clock ───────
    const pre = await getNativeRendererStatus();
    restoreWidth = pre.output_width;
    restoreHeight = pre.output_height;
    if (pre.output_refresh_hz > 0) restoreHz = pre.output_refresh_hz;
    await submitNativeRendererCommands([{ type: 'set_output', width, height, refresh_hz: Math.round(fps) }]);
    outputChanged = true;
    for (let waited = 0; !sync()?.readyForFrames(); waited += 100) {
      if (waited >= SYNC_WAIT_MS) throw new Error('The render core is still starting. Try again in a moment.');
      await new Promise((resolve) => setTimeout(resolve, 100));
      checkStop();
    }
    const format = pixelFormat((await getNativeRendererStatus()).output_format);
    sync()?.beginManualClockExport({ width, height });
    clockHeld = true;

    if (!opts.frameSink) {
      encoder = await startNativeMp4FrameEncoder({ width, height, fps, quality: 'archive', filename: opts.filename, codec: 'h264' }, totalFrames, format);
    }
    await nativeJsCanvasHosts.setRenderClock(true, Date.now());
    pagesOnClock = true;
    beginRenderClock(startT);
    renderClockOn = true;
    setVisualAudioManualTime(startT);
    await opts.beforeFirstFrame?.();
    checkStop();
    opts.onFrame?.(0, totalFrames);
    await nextAnimationFrame();

    let analysisStep = 0;
    for (let i = 0; i < totalFrames; i++) {
      checkStop();
      const t = frameTime(i, fps, startT);
      setRenderClockSeconds(t);
      setISFManualTime(t);
      setStageEffectsManualTime(t);
      const due = analysisStepsUpTo(startT, analysisStep, t);
      analysisStep = due.nextStep;
      if (audio.stream && due.times.length) await audio.stream.ensure(due.times[due.times.length - 1]);
      for (const at of due.times) {
        const local = audio.showTime ? at : at - startT;
        audioStore.injectAnalysisFrame(audio.session.analyzer.frameAt(offlineFileAudioTime(audio.session, local)));
      }
      pumpVisualAudio(t);
      if (opts.driveShow) {
        layerSequencer.seek(t);
        vjLayerSequencer.seek(t);
        showTimeline.seek(t);
        if (currentShowTrackFrame()?.manualClock === false) {
          throw new Error(`The Timeline left the render's clock at ${t.toFixed(2)} s. Try again.`);
        }
        await Promise.resolve();
        keyframeTimeline.seek(showTimeline.keyframeTimeFor(t));
      }
      await nextAnimationFrame();
      const frameSync = sync();
      if (!frameSync) throw new Error('The render core is not connected, so this frame could not be made. Try again.');
      await frameSync.renderManualFrame(t, { index: i, step });
      await nativeJsCanvasHosts.stepRender(t, pageAudioFields(getVisualAudioSnapshot()), pageName);
      if (opts.frameSink) await opts.frameSink(i, t, step);
      else if (encoder) await writeNativeRendererMp4Frame(encoder, i, t, step);
      await opts.afterFrame?.(i, t);
      opts.onFrame?.(i + 1, totalFrames);
    }
    checkStop();

    if (!encoder) return { outputPath: null, frames: totalFrames, seconds };
    const encoded = await finishNativeMp4FrameEncoder(encoder);
    encoderFinished = true;
    return { outputPath: encoded.outputPath, frames: totalFrames, seconds };
  } finally {
    if (encoder && !encoderFinished) await cancelNativeMp4FrameEncoder(encoder);
    if (pagesOnClock) await nativeJsCanvasHosts.setRenderClock(false).catch(() => {});
    if (renderClockOn) endRenderClock();
    if (outputChanged && restoreWidth > 0 && restoreHeight > 0) {
      await submitNativeRendererCommands([{ type: 'set_output', width: restoreWidth, height: restoreHeight, refresh_hz: restoreHz }]).catch(() => {});
    }
    sync()?.setRenderClock(null);
    if (clockHeld) sync()?.endManualClockExport();
    setISFManualTime(null);
    setStageEffectsManualTime(null);
    setVisualAudioManualTime(null);
    if (analysisHeld) audioAnalyzer.endAnalysisHold();
    if (opts.driveShow) {
      if (showWasPlaying) {
        showTimeline.stop();
        showTimeline.play();
      } else if (showParkedAt !== null) {
        showTimeline.seek(showParkedAt);
      }
    } else if (showWasPlaying) {
      showTimeline.play();
    }
  }
}
