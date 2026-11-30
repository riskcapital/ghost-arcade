/**
 * A painting out of the app: a still picture (PNG, on black or transparent) or a moving loop (a
 * video of a whole number of bars at the set's tempo, so it repeats without a jump). Both are drawn
 * by the brush engine on their own canvas at the chosen size, not copied from the screen.
 */
import { MemoryRecordingSink } from '../../recordingFiles';
import { ProgramRecorder, type RecordingResult } from '../../programRecorder';
import { BrushRenderer } from './brushRenderer';
import type { PaintDoc } from './paintDoc';

export type StillOptions = { width: number; transparent: boolean };
export type LoopOptions = { bars: number; bpm: number; width: number; fps?: number };

const heightFor = (doc: PaintDoc, width: number) => Math.round((width * doc.height) / doc.width);
const safeName = (name: string) => name.replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'Painting';
export const exportFilename = (doc: PaintDoc, ext: string) => `${safeName(doc.name)}.${ext}`;

/** The painting at rest: every stroke drawn in full, nothing moving. */
const still = (doc: PaintDoc): PaintDoc => ({ ...doc, layers: doc.layers.map((l) => ({ ...l, strokes: l.strokes.map((s) => (s.anim === 'none' ? s : { ...s, anim: 'none' as const })) })) });

/** Bars for a loop that repeats cleanly: long enough for every stroke's cycle (draw on: twice its beats). */
export function seamlessBars(doc: PaintDoc, beatsPerBar = 4): number {
  let beats = beatsPerBar;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  for (const l of doc.layers) for (const s of l.strokes) {
    if (s.anim === 'none' || s.anim === 'wiggle' || s.anim === 'shimmer') continue;
    const cycle = Math.max(1, Math.round(s.anim === 'draw' ? s.beats * 2 : s.beats));
    beats = (beats * cycle) / gcd(beats, cycle);
    if (beats > 64 * beatsPerBar) return 64;
  }
  return Math.max(1, Math.ceil(beats / beatsPerBar));
}

function canvasAndRenderer(width: number, height: number, keep: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: keep, antialias: false });
  if (!gl) throw new Error('This iPad could not draw the painting for export.');
  return { canvas, gl, renderer: new BrushRenderer(gl) };
}

/** A PNG of the painting at `width` (its own aspect). */
export async function exportStill(doc: PaintDoc, o: StillOptions): Promise<Blob> {
  const w = Math.round(o.width), h = heightFor(doc, w);
  const { gl, renderer } = canvasAndRenderer(w, h, false);
  try {
    const fb = gl.createFramebuffer()!, tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    renderer.render({ doc: still(doc), view: { scale: w / doc.width, rotate: 0, tx: 0, ty: 0 }, target: fb, width: w, height: h, time: 0, beat: 0, paper: !o.transparent });
    const px = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const ctx = out.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * w * 4, dst = y * w * 4;
      for (let x = 0; x < w * 4; x += 4) {
        const a = px[src + x + 3];
        if (o.transparent) {
          // Straight (not premultiplied) colour for the PNG.
          const k = a ? 255 / a : 0;
          img.data[dst + x] = Math.min(255, px[src + x] * k);
          img.data[dst + x + 1] = Math.min(255, px[src + x + 1] * k);
          img.data[dst + x + 2] = Math.min(255, px[src + x + 2] * k);
          img.data[dst + x + 3] = a;
        } else {
          img.data[dst + x] = px[src + x]; img.data[dst + x + 1] = px[src + x + 1]; img.data[dst + x + 2] = px[src + x + 2]; img.data[dst + x + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be made.'))), 'image/png'));
  } finally {
    renderer.dispose();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/**
 * A moving loop: the painting plays from beat 0 for `bars` bars and is recorded as it plays (in real
 * time, as the projector would show it). `onprogress` gets 0..1; `signal` cancels.
 */
export async function exportLoop(doc: PaintDoc, o: LoopOptions, onprogress: (p: number) => void, signal?: AbortSignal): Promise<RecordingResult> {
  const w = Math.round(o.width), h = heightFor(doc, w);
  const { canvas, gl, renderer } = canvasAndRenderer(w, h, true);
  const seconds = (o.bars * 4 * 60) / Math.max(20, o.bpm);
  const sink = new MemoryRecordingSink();
  const recorder = new ProgramRecorder({ source: () => canvas, options: { camera: 'off', mark: false }, sink, fps: o.fps ?? 30, maxMs: seconds * 1000 + 5000 });
  let raf = 0;
  try {
    await recorder.start();
    const t0 = performance.now();
    await new Promise<void>((resolve, reject) => {
      const frame = () => {
        if (signal?.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
        const t = (performance.now() - t0) / 1000;
        renderer.render({ doc, view: { scale: w / doc.width, rotate: 0, tx: 0, ty: 0 }, target: null, width: w, height: h, time: t, beat: (t * o.bpm) / 60, paper: true });
        onprogress(Math.min(1, t / seconds));
        if (t >= seconds) { resolve(); return; }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    });
    return await recorder.stop(exportFilename(doc, 'mp4'));
  } catch (e) {
    await recorder.cancel().catch(() => undefined);
    throw e;
  } finally {
    cancelAnimationFrame(raf);
    renderer.dispose();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
