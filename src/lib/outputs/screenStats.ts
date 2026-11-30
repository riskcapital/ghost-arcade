/**
 * Per-Screen output telemetry, read from the render core's status.
 *
 * The core adds one entry per Screen it renders, under
 * `status.screen_outputs.screens` (native-renderer/src/status.rs):
 *
 *   status.screen_outputs.screens = [
 *     { id: 'screen-…',          // the Screen (slice) id
 *       fps: 59.94,              // frames presented per second, recent
 *       dropped_frames: 14,      // frames dropped since the window opened
 *       width: 3840, height: 2160 },
 *     …
 *   ]
 *
 * Also accepted, so the merge is a no-op whichever spelling lands:
 * `status.screen_stats` / `status.screenStats` as an array or a record keyed
 * by Screen id, and camelCase `droppedFrames`. Until the field exists this
 * returns {} and the rows show their status chip without a frame rate.
 */

export interface ScreenStats {
  fps?: number;
  dropped?: number;
  width?: number;
  height?: number;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function one(raw: unknown): ScreenStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const stats: ScreenStats = {
    fps: num(r.fps),
    dropped: num(r.dropped_frames) ?? num(r.droppedFrames) ?? num(r.dropped),
    width: num(r.width),
    height: num(r.height),
  };
  return Object.values(stats).some((v) => v !== undefined) ? stats : null;
}

/** Per-Screen stats keyed by Screen id; {} when the core does not report them. */
export function readScreenStats(status: unknown): Record<string, ScreenStats> {
  if (!status || typeof status !== 'object') return {};
  const s = status as Record<string, unknown>;
  // The core reports them as screen_outputs.screens (status.rs).
  const outputs = s.screen_outputs as Record<string, unknown> | null | undefined;
  const source = (outputs && typeof outputs === 'object' ? outputs.screens : undefined) ?? s.screens ?? s.screen_stats ?? s.screenStats;
  const out: Record<string, ScreenStats> = {};
  if (Array.isArray(source)) {
    for (const entry of source) {
      const id = entry && typeof entry === 'object' ? (entry as Record<string, unknown>).id : undefined;
      const stats = one(entry);
      if (typeof id === 'string' && stats) out[id] = stats;
    }
  } else if (source && typeof source === 'object') {
    for (const [id, entry] of Object.entries(source as Record<string, unknown>)) {
      const stats = one(entry);
      if (stats) out[id] = stats;
    }
  }
  return out;
}

/** The rig's frame rate for the Outputs button: the slowest live Screen. */
export function rigFps(stats: Record<string, ScreenStats>, liveIds: readonly string[]): number | null {
  const rates = liveIds.map((id) => stats[id]?.fps).filter((v): v is number => typeof v === 'number' && v > 0);
  return rates.length ? Math.round(Math.min(...rates)) : null;
}
