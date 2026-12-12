/**
 * Export for iPad, pre-render (spec 3.3): content the iPad can't run, made
 * into a video the package carries.
 *
 *   const size = prerenderSize(need, tier);
 *   const r = await prerenderLayer(layer, { size, span }, { onProgress, signal });
 *   plan.media.push(prerenderMediaItem(r, { path: 'media/video/<id>.mp4', need, target }));
 *
 *   const v = await prerenderShowVideo(screen, { seconds: programLength }, { size }, { onProgress, signal });
 *
 * A layer renders alone in its own picture (plan.ts isolatePrerenderLayer) on
 * the offline clock (frameLoop.ts), for 20 s or its Timeline span (≤ 3 min),
 * then the loop maker (video_loop_create, 1 s cross-fade) makes it seamless
 * and main moves it into the export temp folder. The package writer converts
 * it for the iPad (D3) like any other video. The user's scene is never
 * changed (sceneHold.ts); the Show video puts the project back as it was.
 *
 * One pre-render runs at a time; a second call waits for the first.
 */
import { get } from 'svelte/store';
import type { Layer } from '../../types';
import { invoke } from '../../bridge';
import { project } from '../../stores/layers';
import { mappingSolo } from '../../stores/mappingSolo';
import { showTimeline } from '../../stores/showTimeline';
import { offlineRender } from '../../recording/offlineRender';
import { isRunning } from '../../recording/renderFlow';
import { getNativeLayerSourceReadiness, getNativeRendererStatus } from '../../api/native-renderer';
import { getActiveNativeRendererSync } from '../../sync/nativeRendererSync';
import { PrerenderCancelled, renderFrames } from './frameLoop';
import { holdIsolatedScene, holdProject } from './sceneHold';
import {
  loopTiming,
  PRERENDER_FPS,
  PRERENDER_LOOP_CROSSFADE,
  prerenderBaseName,
  prerenderSeconds,
  showVideoRender,
  type CanvasCrop,
  type PixelSize,
  type PrerenderSpan,
  type PrerenderTier,
} from './plan';

export { PrerenderCancelled } from './frameLoop';
export { prerenderSize, prerenderSeconds, isolatePrerenderLayer, loopTiming } from './plan';
export type { PixelSize, PrerenderSpan, PrerenderTier, CanvasCrop } from './plan';

/** How long to wait for a layer's source (a video, a page) to show its first frame. */
const WARM_UP_MS = 10_000;

export interface PrerenderProgress {
  /** rendering: frames on the clock (done/total in seconds); looping: the seamless loop; finishing: into the export. */
  phase: 'rendering' | 'looping' | 'finishing';
  done: number;
  total: number;
  /** The layer's name, or the Screen's for the Show video ("Pre-rendering Particles · 8 of 20 s"). */
  item: string;
}

export interface PrerenderCallbacks {
  onProgress?: (progress: PrerenderProgress) => void;
  signal?: AbortSignal;
}

export interface PrerenderLayerOptions {
  /** Render size in pixels (prerenderSize(need, tier) gives the iPad's). */
  size: PixelSize;
  /** Per-item override of the length (seconds); else the span, else 20 s. */
  seconds?: number | null;
  /** The Timeline span the layer plays for: the render starts at its start, on its sound. */
  span?: PrerenderSpan | null;
  /** What audio-reactive content hears. Default: the soundtrack on a span, else silence. */
  audio?: 'soundtrack' | 'silence';
  /** Make it a seamless loop (default). Off: the render as it is (a span played once). */
  loop?: boolean;
  /** Runs after each frame is made, before the next (checks read the frame back here). */
  afterFrame?: (index: number, time: number) => Promise<void> | void;
}

export interface PrerenderResult {
  /** File name in main's export temp folder: the writer's `{ temp }` source. */
  tempName: string;
  bytes: number;
  /** Length of the file (the loop is the render less the cross-fade). */
  durationSec: number;
  /** Seconds rendered, from show time `start`. */
  renderedSec: number;
  start: number;
  width: number;
  height: number;
  fps: number;
  /**
   * Where rendered time sits in the loop (null without a loop): loop time 0
   * shows rendered time `startsAt`; rendered time s ≥ 1 s sits at loop time
   * `(s + renderedZeroAt) mod durationSec`. A span pre-render starts its
   * clip at media time `renderedZeroAt` to stay on the music.
   */
  loop: { startsAt: number; renderedZeroAt: number; crossfade: number } | null;
}

let queue: Promise<unknown> = Promise.resolve();

/** Run one pre-render at a time, in call order. */
function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
}

function assertFree(): void {
  if (isRunning(get(offlineRender).flow)) throw new Error('A render is running. Pre-render again when it has finished.');
  if (!getActiveNativeRendererSync()) throw new Error('The render core is not running, so nothing can be pre-rendered.');
}

/** The layer by id: the editor's, else the first preset that has it. */
function findLayer(layerId: string): Layer | null {
  const p = get(project);
  const editor = p.layers.find((l) => l.id === layerId);
  if (editor) return editor;
  for (const composition of p.vjMode?.compositions ?? []) {
    const found = (composition.layers ?? []).find((l: Layer) => l.id === layerId);
    if (found) return found;
  }
  return null;
}

async function discardGenerated(path: string | null | undefined): Promise<void> {
  if (path) await invoke('ipad_export_prerender_discard', { path }).catch(() => {});
}

/** Delete a pre-render from the export temp folder (a cancelled or replaced item). */
export async function discardPrerender(tempName: string): Promise<void> {
  await invoke('ipad_export_prerender_discard', { tempName }).catch(() => {});
}

async function adopt(path: string, crop: { x: number; y: number; width: number; height: number } | null) {
  const result = await invoke<{ tempName: string; bytes: number }>('ipad_export_prerender_adopt', { path, ...(crop ? { crop } : {}) });
  if (!result?.tempName) throw new Error('The pre-render could not be added to the export.');
  return result;
}

/** Wait until the core shows the layer's source (a video or page that was not on screen yet). */
async function warmUp(layer: Layer, signal?: AbortSignal): Promise<void> {
  getActiveNativeRendererSync()?.requestFrame();
  const sourceId = layer.source?.id;
  const deadline = Date.now() + WARM_UP_MS;
  while (sourceId && Date.now() < deadline) {
    if (signal?.aborted) throw new PrerenderCancelled();
    const readiness = await getNativeLayerSourceReadiness(layer.id, sourceId).catch(() => null);
    if (readiness?.ready) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // A few live frames so generated content (particles, instruments) is built.
  for (let i = 0; i < 6; i++) await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
}

async function makeLoop(renderedPath: string, name: string): Promise<{ path: string; inputSeconds: number }> {
  const result = await invoke<{ success?: boolean; error?: string; outputPath?: string; duration?: number }>('video_loop_create', {
    inputPath: renderedPath,
    inputName: name,
    outputName: `${name}-loop.mp4`,
    crossfadeDuration: PRERENDER_LOOP_CROSSFADE,
    transitionType: 'fade',
  });
  if (!result?.success || !result.outputPath) throw new Error(result?.error || 'The seamless loop could not be made.');
  return { path: result.outputPath, inputSeconds: Number(result.duration) || 0 };
}

/**
 * Pre-render one layer (by id, or the layer itself, e.g. a preset's or one
 * the Timeline builds) into the export temp folder.
 */
export function prerenderLayer(subject: string | Layer, opts: PrerenderLayerOptions, cb: PrerenderCallbacks = {}): Promise<PrerenderResult> {
  return exclusive(async () => {
    assertFree();
    const layer = typeof subject === 'string' ? findLayer(subject) : subject;
    if (!layer) throw new Error('That layer is no longer in the project.');
    const item = layer.name || 'Layer';
    const seconds = prerenderSeconds({ seconds: opts.seconds, span: opts.span });
    const start = Math.max(0, opts.span?.start ?? 0);
    const width = Math.max(2, Math.round(opts.size.width / 2) * 2);
    const height = Math.max(2, Math.round(opts.size.height / 2) * 2);
    const name = prerenderBaseName(layer.id);
    const wantLoop = opts.loop !== false;
    let rendered: string | null = null;
    let looped: string | null = null;
    const release = await holdIsolatedScene(layer);
    try {
      await warmUp(layer, cb.signal);
      const frames = await renderFrames({
        width, height, fps: PRERENDER_FPS, start, seconds,
        audio: opts.audio ?? (opts.span ? 'soundtrack' : 'silence'),
        driveShow: false,
        filename: name,
        signal: cb.signal,
        afterFrame: opts.afterFrame,
        onFrame: (done, total) => cb.onProgress?.({ phase: 'rendering', done: (done / total) * seconds, total: seconds, item }),
      });
      release();
      rendered = frames.outputPath;
      if (!rendered) throw new Error('The pre-render made no file.');
      if (cb.signal?.aborted) throw new PrerenderCancelled();
      let source = rendered;
      let loop: PrerenderResult['loop'] = null;
      let durationSec = frames.seconds;
      if (wantLoop) {
        cb.onProgress?.({ phase: 'looping', done: 0, total: 1, item });
        const made = await makeLoop(rendered, name);
        looped = made.path;
        if (cb.signal?.aborted) throw new PrerenderCancelled();
        const timing = loopTiming(made.inputSeconds || frames.seconds);
        loop = { startsAt: timing.loopStartsAt, renderedZeroAt: timing.renderedZeroAt, crossfade: timing.fade };
        durationSec = timing.loopSeconds;
        source = looped;
      }
      cb.onProgress?.({ phase: 'finishing', done: 0, total: 1, item });
      const adopted = await adopt(source, null);
      if (source === looped) looped = null;
      else rendered = null;
      return {
        tempName: adopted.tempName, bytes: adopted.bytes, durationSec, renderedSec: frames.seconds, start,
        width, height, fps: PRERENDER_FPS, loop,
      };
    } finally {
      release();
      await discardGenerated(rendered);
      await discardGenerated(looped);
    }
  });
}

export interface ShowVideoOptions {
  /** Size of the program frame (the Screen's crop, or the canvas) in pixels. */
  size: PixelSize;
  /** The master canvas's aspect; default: the core's output as it is now. */
  canvasAspect?: number;
}

/**
 * The Show video (spec 3.3): the program from `program.start` (default 0) for
 * `program.seconds`, the Show / Timeline playing on the offline clock with
 * its soundtrack, as one video of the Screen's program frame (its crop of the
 * canvas, before its warp: the iPad's output warp places it). `screen` null:
 * the whole canvas. No loop; the soundtrack travels separately.
 */
export function prerenderShowVideo(
  screen: (CanvasCrop & { name?: string }) | null,
  program: { seconds: number; start?: number },
  opts: ShowVideoOptions,
  cb: PrerenderCallbacks = {},
): Promise<PrerenderResult> {
  return exclusive(async () => {
    assertFree();
    const item = screen?.name || 'Show';
    const seconds = Math.max(1, Number(program.seconds) || get(showTimeline).duration || 0);
    const start = Math.max(0, program.start ?? 0);
    let aspect = opts.canvasAspect ?? 0;
    if (!(aspect > 0)) {
      const status = await getNativeRendererStatus();
      aspect = status.output_width > 0 && status.output_height > 0 ? status.output_width / status.output_height : 16 / 9;
    }
    const { canvas, crop } = showVideoRender(opts.size, screen, aspect);
    const name = prerenderBaseName(screen ? `show-${item}` : 'show');
    let rendered: string | null = null;
    const restoreProject = holdProject();
    const solo = get(mappingSolo);
    if (solo !== null) mappingSolo.set(null);
    try {
      const frames = await renderFrames({
        width: canvas.width, height: canvas.height, fps: PRERENDER_FPS, start, seconds,
        audio: 'soundtrack',
        driveShow: true,
        filename: name,
        signal: cb.signal,
        onFrame: (done, total) => cb.onProgress?.({ phase: 'rendering', done: (done / total) * seconds, total: seconds, item }),
      });
      restoreProject();
      rendered = frames.outputPath;
      if (!rendered) throw new Error('The Show video made no file.');
      if (cb.signal?.aborted) throw new PrerenderCancelled();
      cb.onProgress?.({ phase: 'finishing', done: 0, total: 1, item });
      const adopted = await adopt(rendered, crop);
      rendered = null;
      return {
        tempName: adopted.tempName, bytes: adopted.bytes, durationSec: frames.seconds, renderedSec: frames.seconds, start,
        width: crop?.width ?? canvas.width, height: crop?.height ?? canvas.height, fps: PRERENDER_FPS, loop: null,
      };
    } finally {
      restoreProject();
      if (solo !== null && get(mappingSolo) === null) mappingSolo.set(solo);
      await discardGenerated(rendered);
    }
  });
}

/**
 * The package writer's media item for a pre-render (electron/ipad-export.cjs
 * plan.media): the file from the export temp folder, converted for the iPad
 * by D3 at the size it is shown at.
 */
export function prerenderMediaItem(
  result: Pick<PrerenderResult, 'tempName'>,
  item: { path: string; name?: string; need?: number | PixelSize | { longEdge: number }; target?: { tier: PrerenderTier; fps: 30 | 60 } },
): { path: string; name?: string; source: { temp: string }; job: Record<string, unknown> } {
  const need = item.need;
  const longEdge = typeof need === 'number' ? need
    : need && 'longEdge' in need ? need.longEdge
      : need ? Math.max(need.width, need.height) : 0;
  return {
    path: item.path,
    ...(item.name ? { name: item.name } : {}),
    source: { temp: result.tempName },
    job: { kind: 'video', ...(longEdge > 0 ? { need: { longEdge } } : {}), target: item.target ?? { tier: 'all', fps: 30 } },
  };
}
