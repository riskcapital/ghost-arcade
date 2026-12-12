/**
 * Export for iPad: the dialog's way to the pre-render (D4, `../prerender/prerender.ts`).
 *
 * The dialog asks through this port only, so it keeps working while the pre-render is not in
 * the build: with no pre-renderer, content the iPad can't run is left out (as "Leave it out"
 * does) and the option is not offered.
 */
import type { IpadExportMediaItem, IpadExportTier } from '../export/types';

export interface PrerenderStep {
  /** Seconds rendered so far of `total` ("Pre-rendering Particles · 8 of 20 s"). */
  done: number;
  total: number;
  item: string;
}

export interface PrerenderOutcome {
  /** File name in main's export temp folder (the package writer's `{ temp }` source). */
  tempName: string;
  /** The media conversion spec for it (ipad-export-media.cjs). */
  job: Record<string, unknown>;
  /** What the render made, for show.json (`applyPrerenderResults`). */
  rendered: { durationSec: number; start: number; width: number; height: number; fps: number; loop: { startsAt: number; renderedZeroAt: number; crossfade: number } | null };
}

export interface Prerenderer {
  /** Render one plan item (`action: 'prerender'`) alone into a seamless video loop. */
  layer(
    item: IpadExportMediaItem,
    target: { tier: IpadExportTier; fps: 30 | 60 },
    cb: { onProgress?: (step: PrerenderStep) => void; signal?: AbortSignal },
  ): Promise<PrerenderOutcome>;
  /** Remove a pre-render from the temp folder (after the export, or when it is cancelled). */
  discard(tempName: string): Promise<void>;
}

let current: Prerenderer | null = null;

/** The pre-renderer, or null when this build has none. */
export function prerenderer(): Prerenderer | null {
  return current;
}

/** Plug the pre-render in (and out, with null). */
export function setPrerenderer(next: Prerenderer | null): void {
  current = next;
}
