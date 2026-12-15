/**
 * Export for iPad: the dialog's footer estimate, "About 1.8 GB · about 6 minutes to prepare".
 *
 * Sizes follow the media conversion's own rules (electron/ipad-export-media.cjs: long edge =
 * need × 1.25 within 640 and the tier cap, HEVC at 0.6 × of 0.12 bits per pixel per frame,
 * AAC at 256 kb/s); times are what a laptop typically takes: hardware HEVC at a few times real
 * time, a pre-render near real time plus its loop. Rounded up, never exact: a file already in
 * the conversion cache takes no time at all.
 */
import type { IpadExportMediaItem, IpadExportPlan, IpadExportTier } from '../export/types';

const LIMITS = { all: { video: 1920, image: 4096, fps: 30 }, high: { video: 3840, image: 8192, fps: 60 } } as const;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Converted size of a picture shown at `need`, keeping the source's aspect when known. */
function outSize(item: IpadExportMediaItem, longEdge: number): { w: number; h: number } {
  const aspect = item.width && item.height ? item.width / item.height
    : item.need.width > 0 && item.need.height > 0 ? item.need.width / item.need.height : 16 / 9;
  return aspect >= 1 ? { w: longEdge, h: longEdge / aspect } : { w: longEdge * aspect, h: longEdge };
}

function videoBitrate(w: number, h: number, fps: number): number {
  const h264 = clamp(w * h * fps * 0.12, 4e6, 40e6);
  return clamp(h264 * 0.6, 3e6, 25e6);
}

export interface ExportEstimate {
  bytes: number;
  seconds: number;
}

export function estimateExport(
  plan: Pick<IpadExportPlan, 'media' | 'thumbs'>,
  opts: { tier: IpadExportTier; fps: 30 | 60; prerender: boolean; prerenderSeconds?: number },
): ExportEstimate {
  const lim = LIMITS[opts.tier];
  const fps = Math.min(opts.fps, lim.fps);
  let bytes = 4096;
  let seconds = 2;
  for (const item of plan.media) {
    const need = Math.max(item.need.width, item.need.height);
    if (item.action === 'convert-video' || (item.action === 'prerender' && opts.prerender)) {
      const edge = Math.round(clamp(need ? need * 1.25 : lim.video, 640, lim.video));
      const { w, h } = outSize(item, edge);
      const trim = item.trim ? clamp(item.trim.end - item.trim.start, 0.01, 1) : 1;
      const length = item.action === 'prerender'
        ? item.prerender?.seconds ?? opts.prerenderSeconds ?? 20
        : (item.duration ?? 20) * trim;
      bytes += (videoBitrate(w, h, fps) / 8) * length;
      // Hardware HEVC runs a few times real time; a pre-render near real time, then its loop.
      seconds += item.action === 'prerender' ? length * 1.4 + 4 : 2 + length * 0.35;
    } else if (item.action === 'convert-image') {
      const edge = Math.round(clamp(need ? need * 1.5 : lim.image, 1024, lim.image));
      const { w, h } = outSize(item, edge);
      bytes += w * h * 0.35;
      seconds += 0.6;
    } else if (item.action === 'soundtrack') {
      const length = item.soundtrack?.duration ?? 0;
      bytes += (256e3 / 8) * length;
      seconds += 2 + length * 0.03;
    } else if (item.action === 'write-shader') {
      bytes += item.text?.length ?? 8192;
    }
  }
  for (const t of plan.thumbs) bytes += t.dataUrl ? Math.round(t.dataUrl.length * 0.75) : 20e3;
  // Packing streams every byte once more.
  seconds += bytes / 300e6;
  return { bytes: Math.round(bytes), seconds: Math.round(seconds) };
}

/** "1.8 GB", "640 MB", "12 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/** "about 6 minutes to prepare", "under a minute to prepare". */
export function formatPrepareTime(seconds: number): string {
  if (seconds < 60) return 'under a minute to prepare';
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return minutes === 1 ? 'about 1 minute to prepare' : `about ${minutes} minutes to prepare`;
  return `about ${Math.round(minutes / 60)} hours to prepare`;
}
