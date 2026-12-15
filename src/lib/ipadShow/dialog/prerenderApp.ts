/**
 * Export for iPad: the app's pre-render (D4) behind the dialog's port (prerender.ts). Imported
 * by the dialog only, so planning stays importable without the render stores.
 */
import { discardPrerender } from '../prerender/prerender';
import { prerenderWorkItem } from '../prerender/workItem';
import { setPrerenderer, type Prerenderer } from './prerender';

export const appPrerenderer: Prerenderer = {
  async layer(item, target, cb) {
    const { result, media } = await prerenderWorkItem(item, { tier: target.tier, fps: target.fps }, {
      signal: cb.signal,
      onProgress: (p) => {
        // Rendering counts seconds; looping and finishing hold at the end of the render.
        const total = item.prerender?.seconds ?? p.total;
        cb.onProgress?.({ item: p.item, done: p.phase === 'rendering' ? p.done : total, total: p.phase === 'rendering' ? p.total : total });
      },
    });
    return {
      tempName: result.tempName, job: media.job,
      rendered: { durationSec: result.durationSec, start: result.start, width: result.width, height: result.height, fps: result.fps, loop: result.loop },
    };
  },
  discard: (tempName) => discardPrerender(tempName),
};

setPrerenderer(appPrerenderer);
