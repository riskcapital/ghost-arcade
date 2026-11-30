import { describe, expect, it } from 'vitest';

import { reconcileOutputs } from './outputsReconcile';
import { displayFingerprint, type DisplayInfo } from '../output/displayAssignment';
import { outputsPill, screenChip } from './outputsStatus';
import { readScreenStats, rigFps } from './screenStats';

const MAC: DisplayInfo = { id: 1, label: 'Built-in', width: 1728, height: 1117, x: 0, y: 0, isPrimary: true, internal: true, scaleFactor: 2 };
const TV: DisplayInfo = { id: 5, label: 'INSIGNIA', width: 1920, height: 1080, x: 1728, y: 0, isPrimary: false, scaleFactor: 2 };
const screen = { id: 's2', enabled: true, targetType: 'display' as const, displayId: 5, displayFingerprint: displayFingerprint(TV, [MAC, TV]) };

describe('unplugged display', () => {
  it('closes the window and waits instead of moving to the laptop', () => {
    const plan = reconcileOutputs({ screens: [screen], displays: [MAC], openIds: ['s2'], wantedIds: ['s2'], seenOpenIds: ['s2'] });
    expect(plan.close).toEqual(['s2']);
    expect(plan.missing).toEqual(['s2']);
    expect(plan.reopen).toEqual([]);
  });

  it('reopens by itself when the display returns', () => {
    // The watcher forgets "seen open" when it closes a window for a lost display.
    const plan = reconcileOutputs({ screens: [screen], displays: [MAC, { ...TV, id: 9 }], openIds: [], wantedIds: ['s2'], seenOpenIds: [] });
    expect(plan.reopen).toEqual(['s2']);
    expect(plan.missing).toEqual([]);
  });

  it('stops wanting a Screen the operator closed with its display present', () => {
    const plan = reconcileOutputs({ screens: [screen], displays: [MAC, TV], openIds: [], wantedIds: ['s2'], seenOpenIds: ['s2'] });
    expect(plan.drop).toEqual(['s2']);
  });

  it('does not reopen one already opening', () => {
    const plan = reconcileOutputs({ screens: [screen], displays: [MAC, TV], openIds: [], wantedIds: ['s2'], seenOpenIds: [], inFlightIds: ['s2'] });
    expect(plan.reopen).toEqual([]);
  });
});

describe('Outputs button and chips', () => {
  const ctx = { displays: [MAC, TV], openIds: [] as string[], wantedIds: [] as string[], stats: {}, mainOutputOpen: false, rigFps: null };

  it('Go Live N with nothing open; 0 with no rig', () => {
    expect(outputsPill([screen], ctx)).toEqual({ kind: 'idle', count: 1 });
    expect(outputsPill([], ctx)).toEqual({ kind: 'idle', count: 0 });
    expect(outputsPill([], { ...ctx, mainOutputOpen: true })).toMatchObject({ kind: 'live', count: 1 });
  });

  it('live with fps, missing when a wanted display is gone', () => {
    expect(outputsPill([screen], { ...ctx, openIds: ['s2'], rigFps: 60 })).toEqual({ kind: 'live', count: 1, fps: 60 });
    expect(outputsPill([screen], { ...ctx, displays: [MAC], wantedIds: ['s2'] })).toEqual({ kind: 'missing', missing: 1 });
  });

  it('chip per transport', () => {
    expect(screenChip({ ...screen, targetType: 'sender', outputType: 'ndi' }, ctx).kind).toBe('ndi');
    expect(screenChip({ ...screen, targetType: 'sender' }, ctx).kind).toBe('texshare');
    expect(screenChip(screen, { ...ctx, openIds: ['s2'], stats: { s2: { fps: 52.4, dropped: 14 } } })).toEqual({ kind: 'live', fps: 52, dropping: true });
    expect(screenChip(screen, { ...ctx, openIds: ['s2'] })).toEqual({ kind: 'live', fps: null, dropping: false });
    expect(screenChip(screen, { ...ctx, displays: [MAC] }).kind).toBe('missing');
    expect(screenChip(screen, ctx).kind).toBe('closed');
  });
});

describe('screen stats adapter', () => {
  it('tolerates the field being absent', () => {
    expect(readScreenStats({})).toEqual({});
    expect(readScreenStats(null)).toEqual({});
  });
  it('reads the array and record shapes', () => {
    expect(readScreenStats({ screens: [{ id: 'a', fps: 60, dropped_frames: 2, width: 3840, height: 2160 }] }))
      .toEqual({ a: { fps: 60, dropped: 2, width: 3840, height: 2160 } });
    expect(readScreenStats({ screen_stats: { b: { fps: 30, droppedFrames: 0 } } }).b).toMatchObject({ fps: 30, dropped: 0 });
    expect(rigFps({ a: { fps: 59.9 }, b: { fps: 30.2 } }, ['a', 'b'])).toBe(30);
  });
});

describe('screen stats from the core', () => {
  it('reads the core status shape (screen_outputs.screens)', () => {
    const stats = readScreenStats({ screen_outputs: { frame_gpu_ms: 9.1, screens: [{ id: 'screen-1', fps: 29.9, dropped_frames: 3, width: 3840, height: 2160, mode: 'shared' }] } });
    expect(stats['screen-1']).toEqual({ fps: 29.9, dropped: 3, width: 3840, height: 2160 });
  });
});
