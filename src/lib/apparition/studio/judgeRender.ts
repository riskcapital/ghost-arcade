/**
 * Renders a candidate in a private Studio preview session (never program
 * output) and judges two frames of it (judge.ts). Browser-only: frames are
 * decoded on a canvas. Used by Random to keep the best of several draws.
 */
import { invoke } from '$lib/bridge';
import { frameStats, judgeFrame, type Verdict } from './judge';

type Frame = { accepted?: boolean; restart?: boolean; jpeg?: string; revision?: number; error?: string };

async function pixels(b64: string): Promise<ImageData> {
  const img = new Image();
  img.src = 'data:image/jpeg;base64,' + b64;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, canvas.width, canvas.height);
}

/** Renders in flight: the Studio's monitor holds while one runs (the core keeps one private preview). */
let busy = 0;
export const previewBusy = () => busy > 0;

/** Two frames `gap` ms apart after `settle` ms; null when the renderer gives none or `cancelled()` turns true. */
export async function renderAndJudge(
  scene: unknown,
  cancelled: () => boolean,
  { settle = 1500, gap = 600, limit = 9000, audio }: { settle?: number; gap?: number; limit?: number; audio?: number[][] } = {},
): Promise<(Verdict & { jpeg: string }) | null> {
  const session = 'random-' + Math.random().toString(36).slice(2);
  const ask = (data: Record<string, unknown>) =>
    invoke<Frame | null>('native_renderer_apparition_validate', { studioPreview: { session, ...data } });
  const shots: string[] = [];
  busy++;
  const start = performance.now();
  let sent = false;
  let last = 0;
  try {
    while (!cancelled() && shots.length < 2 && performance.now() - start < limit) {
      const reply = await ask({ revision: 1, ...(audio ? { audio } : {}), ...(sent ? {} : { scene }) });
      if (reply?.accepted) sent = true;
      if (reply?.restart) sent = false;
      if (reply?.error) return null;
      const now = performance.now();
      if (reply?.jpeg && now - start > settle && now - last > gap) {
        shots.push(reply.jpeg);
        last = now;
      }
      await new Promise((r) => setTimeout(r, 35));
    }
  } finally {
    await ask({ close: true }).catch(() => {});
    busy--;
  }
  if (shots.length < 2 || cancelled()) return null;
  const a = await pixels(shots[0]);
  const b = await pixels(shots[1]);
  const first = frameStats(a.data, a.width, a.height);
  const { L: _L, ...second } = frameStats(b.data, b.width, b.height, first.L);
  return { ...judgeFrame(second), jpeg: shots[1] };
}

/** How different two preview frames are: mean absolute luminance change (0..255) and the share of pixels that moved. */
export async function frameDelta(jpegA: string, jpegB: string): Promise<{ meanDelta: number; changed: number }> {
  const a = await pixels(jpegA);
  const b = await pixels(jpegB);
  const n = Math.min(a.data.length, b.data.length) / 4;
  let sum = 0, moved = 0;
  const lum = (d: Uint8ClampedArray, i: number) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  for (let i = 0; i < n; i++) {
    const dv = Math.abs(lum(a.data, i * 4) - lum(b.data, i * 4));
    sum += dv;
    if (dv > 12) moved++;
  }
  return { meanDelta: Math.round((sum / Math.max(1, n)) * 100) / 100, changed: Math.round((moved / Math.max(1, n)) * 1000) / 1000 };
}
