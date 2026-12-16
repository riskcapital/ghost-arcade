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

/** Two frames `gap` ms apart after `settle` ms; null when the renderer gives none or `cancelled()` turns true. */
export async function renderAndJudge(
  scene: unknown,
  cancelled: () => boolean,
  { settle = 1500, gap = 600, limit = 9000 } = {},
): Promise<(Verdict & { jpeg: string }) | null> {
  const session = 'random-' + Math.random().toString(36).slice(2);
  const ask = (data: Record<string, unknown>) =>
    invoke<Frame | null>('native_renderer_apparition_validate', { studioPreview: { session, ...data } });
  const shots: string[] = [];
  const start = performance.now();
  let sent = false;
  let last = 0;
  try {
    while (!cancelled() && shots.length < 2 && performance.now() - start < limit) {
      const reply = await ask({ revision: 1, ...(sent ? {} : { scene }) });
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
  }
  if (shots.length < 2 || cancelled()) return null;
  const a = await pixels(shots[0]);
  const b = await pixels(shots[1]);
  const first = frameStats(a.data, a.width, a.height);
  const { L: _L, ...second } = frameStats(b.data, b.width, b.height, first.L);
  return { ...judgeFrame(second), jpeg: shots[1] };
}
