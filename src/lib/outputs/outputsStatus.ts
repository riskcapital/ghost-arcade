/**
 * What the Outputs button and the Screens rows say. Pure (outputsStatus.test.ts).
 *
 * A Screen sent to a display is "live" while its window is open, "missing"
 * while it should be open but its display is unplugged (it waits for the
 * display and reopens on it), and "closed" otherwise. Syphon / Spout and NDI
 * Screens are published by the core whenever they are enabled, so their
 * chip names the transport instead.
 */
import type { DisplayInfo } from '../output/displayAssignment';
import { resolveStoredDisplay } from '../output/displayAssignment';
import type { ScreenStats } from './screenStats';

export type ScreenTransport = 'display' | 'texshare' | 'ndi';

type ScreenLike = {
  id: string;
  enabled: boolean;
  targetType?: 'sender' | 'display';
  outputType?: 'spout' | 'syphon' | 'ndi';
  displayId?: number | null;
  displayFingerprint?: import('../output/displayAssignment').DisplayFingerprint | null;
};

export function screenTransport(screen: Pick<ScreenLike, 'targetType' | 'outputType'>): ScreenTransport {
  if ((screen.targetType ?? 'sender') === 'display') return 'display';
  return screen.outputType === 'ndi' ? 'ndi' : 'texshare';
}

/** Screens Go Live opens: enabled, sent to a display. */
export function rigDisplayScreens<T extends ScreenLike>(screens: readonly T[]): T[] {
  return screens.filter((s) => s.enabled && screenTransport(s) === 'display');
}

export type ScreenChip =
  | { kind: 'live'; fps: number | null; dropping: boolean }
  | { kind: 'missing' }
  | { kind: 'closed' }
  | { kind: 'off' }
  | { kind: 'ndi' }
  | { kind: 'texshare' };

export interface LiveContext {
  displays: readonly DisplayInfo[];
  openIds: ReadonlySet<string> | readonly string[];
  /** Screens that should be open (Go Live, or turned on in the menu). */
  wantedIds: ReadonlySet<string> | readonly string[];
  stats: Record<string, ScreenStats>;
}

function has(set: ReadonlySet<string> | readonly string[], id: string): boolean {
  return Array.isArray(set) ? set.includes(id) : (set as ReadonlySet<string>).has(id);
}

/** True when the Screen's display cannot be found among the connected ones. */
export function screenDisplayMissing(screen: ScreenLike, displays: readonly DisplayInfo[]): boolean {
  if (screenTransport(screen) !== 'display' || screen.displayId == null) return false;
  if (!displays.length) return false;
  return !resolveStoredDisplay(displays as DisplayInfo[], screen.displayId, screen.displayFingerprint ?? null);
}

export function screenChip(screen: ScreenLike, ctx: LiveContext): ScreenChip {
  if (!screen.enabled) return { kind: 'off' };
  const transport = screenTransport(screen);
  if (transport === 'ndi') return { kind: 'ndi' };
  if (transport === 'texshare') return { kind: 'texshare' };
  if (has(ctx.openIds, screen.id)) {
    const stats = ctx.stats[screen.id];
    const fps = typeof stats?.fps === 'number' ? Math.round(stats.fps) : null;
    return { kind: 'live', fps, dropping: (stats?.dropped ?? 0) > 0 && fps !== null && fps < 55 };
  }
  if (has(ctx.wantedIds, screen.id) || screenDisplayMissing(screen, ctx.displays)) {
    if (screenDisplayMissing(screen, ctx.displays)) return { kind: 'missing' };
  }
  return { kind: 'closed' };
}

export type OutputsPill =
  | { kind: 'idle'; count: number }
  | { kind: 'live'; count: number; fps: number | null }
  | { kind: 'missing'; missing: number };

/**
 * The Outputs button. With no rig (no Screen sent to a display), the count
 * is 0 and Go Live opens the single main output; that output being open
 * reads as one screen live.
 */
export function outputsPill(
  screens: readonly ScreenLike[],
  ctx: LiveContext & { mainOutputOpen: boolean; rigFps: number | null },
): OutputsPill {
  const rig = rigDisplayScreens(screens);
  const open = rig.filter((s) => has(ctx.openIds, s.id));
  const waiting = rig.filter((s) => has(ctx.wantedIds, s.id) && !has(ctx.openIds, s.id) && screenDisplayMissing(s, ctx.displays));
  if (waiting.length) return { kind: 'missing', missing: waiting.length };
  if (open.length) return { kind: 'live', count: open.length, fps: ctx.rigFps };
  if (ctx.mainOutputOpen) return { kind: 'live', count: 1, fps: ctx.rigFps };
  return { kind: 'idle', count: rig.length };
}
