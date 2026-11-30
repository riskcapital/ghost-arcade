/**
 * Display assignment: the rig this exists for is a laptop, a projector and an
 * external monitor, where the show goes to the projector and Stage Sim goes to
 * the monitor. Before this, all three surfaces resolved the same
 * `find(d => d.id !== primary.id)` and stacked on one screen.
 */

import { describe, expect, it } from 'vitest';
import {
  collidingSurfaces,
  displayForBounds,
  displayFingerprint,
  isWindowed,
  liveOutputDisplay,
  resolveDisplayForSurface,
  resolveStoredDisplay,
  surfacesDisplacedBy,
  type DisplayAssignments,
  type DisplayInfo,
} from './displayAssignment';

const LAPTOP: DisplayInfo = { id: 1, label: 'Built-in', width: 1512, height: 982, x: 0, y: 0, isPrimary: true };
const MONITOR: DisplayInfo = { id: 2, label: 'Studio Display', width: 2560, height: 1440, x: 1512, y: 0, isPrimary: false };
const PROJECTOR: DisplayInfo = { id: 3, label: 'EPSON', width: 1920, height: 1080, x: 4072, y: 0, isPrimary: false };

const NONE: DisplayAssignments = { liveOutput: null, stageSim: null, mapSim: null };

describe('resolveDisplayForSurface', () => {
  it('honours an explicit assignment', () => {
    const assignments = { ...NONE, liveOutput: PROJECTOR.id, stageSim: MONITOR.id };
    const displays = [LAPTOP, MONITOR, PROJECTOR];
    expect(resolveDisplayForSurface(displays, assignments, 'liveOutput')?.id).toBe(PROJECTOR.id);
    expect(resolveDisplayForSurface(displays, assignments, 'stageSim')?.id).toBe(MONITOR.id);
  });

  it('spreads auto surfaces across spare displays instead of stacking', () => {
    const displays = [LAPTOP, MONITOR, PROJECTOR];
    const live = resolveDisplayForSurface(displays, NONE, 'liveOutput');
    const stage = resolveDisplayForSurface(displays, NONE, 'stageSim');
    expect(live?.isPrimary).toBe(false);
    expect(stage?.isPrimary).toBe(false);
    expect(live?.id).not.toBe(stage?.id);
  });

  it('gives the single spare screen to live output, not to a sim', () => {
    // One projector and nothing else: the audience-facing surface wins it.
    const displays = [LAPTOP, PROJECTOR];
    expect(resolveDisplayForSurface(displays, NONE, 'liveOutput')?.id).toBe(PROJECTOR.id);
    expect(resolveDisplayForSurface(displays, NONE, 'stageSim')?.id).toBe(PROJECTOR.id);
  });

  it('does not auto-claim a display another surface has explicitly taken', () => {
    // Live output pinned to the monitor; Stage Sim on auto must take the
    // projector rather than landing on top of the show.
    const assignments = { ...NONE, liveOutput: MONITOR.id };
    const displays = [LAPTOP, MONITOR, PROJECTOR];
    expect(resolveDisplayForSurface(displays, assignments, 'stageSim')?.id).toBe(PROJECTOR.id);
  });

  it('falls back to auto when the assigned display has been unplugged', () => {
    // Stored ids do not survive a replug. Opening nothing would look like a bug.
    const assignments = { ...NONE, stageSim: 99 };
    const displays = [LAPTOP, MONITOR];
    expect(resolveDisplayForSurface(displays, assignments, 'stageSim')).toBeTruthy();
  });

  it('uses the primary when it is the only screen', () => {
    expect(resolveDisplayForSurface([LAPTOP], NONE, 'liveOutput')?.id).toBe(LAPTOP.id);
    expect(resolveDisplayForSurface([LAPTOP], NONE, 'mapSim')?.id).toBe(LAPTOP.id);
  });
});

describe('displayForBounds', () => {
  it('identifies the screen a window was dragged onto by its centre', () => {
    const displays = [LAPTOP, MONITOR, PROJECTOR];
    expect(displayForBounds(displays, { x: 4200, y: 100, width: 800, height: 600 })?.id)
      .toBe(PROJECTOR.id);
    expect(displayForBounds(displays, { x: 100, y: 100, width: 800, height: 600 })?.id)
      .toBe(LAPTOP.id);
  });
});

describe('collidingSurfaces', () => {
  it('is quiet when every surface has its own screen', () => {
    const assignments = { ...NONE, liveOutput: PROJECTOR.id, stageSim: MONITOR.id, mapSim: LAPTOP.id };
    expect(collidingSurfaces([LAPTOP, MONITOR, PROJECTOR], assignments)).toEqual([]);
  });

  it('names both surfaces when two are pointed at one screen', () => {
    const assignments = { ...NONE, liveOutput: PROJECTOR.id, stageSim: PROJECTOR.id };
    const clash = collidingSurfaces([LAPTOP, MONITOR, PROJECTOR], assignments);
    expect(clash).toContain('liveOutput');
    expect(clash).toContain('stageSim');
  });
});

describe('single external display — surfaces take turns', () => {
  // The rig this is really about: laptop plus one projector. All three
  // surfaces want the projector, so opening one has to evict whoever holds it.
  const displays = [LAPTOP, PROJECTOR];

  it('evicts the surface currently holding the shared screen', () => {
    const displaced = surfacesDisplacedBy(displays, NONE, 'stageSim', ['liveOutput']);
    expect(displaced).toEqual(['liveOutput']);
  });

  it('leaves a windowed surface alone — that is why you chose windowed', () => {
    const assignments = { ...NONE, stageSim: 'windowed' as const };
    // Live output taking the projector must not close a floating Stage Sim.
    expect(surfacesDisplacedBy(displays, assignments, 'liveOutput', ['stageSim'])).toEqual([]);
    // And a windowed surface opening displaces nothing.
    expect(surfacesDisplacedBy(displays, assignments, 'stageSim', ['liveOutput'])).toEqual([]);
  });

  it('puts a windowed surface on the primary, beside the editor', () => {
    const assignments = { ...NONE, mapSim: 'windowed' as const };
    expect(isWindowed(assignments, 'mapSim')).toBe(true);
    expect(resolveDisplayForSurface(displays, assignments, 'mapSim')?.id).toBe(LAPTOP.id);
    // ...and it stops competing, so live output still gets the projector.
    expect(resolveDisplayForSurface(displays, assignments, 'liveOutput')?.id).toBe(PROJECTOR.id);
  });

  it('does not evict across different screens', () => {
    // Two spare screens: nobody has to yield.
    const three = [LAPTOP, MONITOR, PROJECTOR];
    const assignments = { ...NONE, liveOutput: PROJECTOR.id, stageSim: MONITOR.id };
    expect(surfacesDisplacedBy(three, assignments, 'stageSim', ['liveOutput'])).toEqual([]);
  });
});

describe('one external screen, another surface pinned to it', () => {
  const displays = [LAPTOP, PROJECTOR];

  it('still gives live output the projector rather than the laptop', () => {
    // Stage Sim pinned to the only external. Live Output on auto must NOT get
    // quietly demoted to the built-in screen -- it is the show.
    const assignments = { ...NONE, stageSim: PROJECTOR.id };
    expect(resolveDisplayForSurface(displays, assignments, 'liveOutput')?.id).toBe(PROJECTOR.id);
  });

  it('and they take turns on it', () => {
    const assignments = { ...NONE, stageSim: PROJECTOR.id };
    expect(surfacesDisplacedBy(displays, assignments, 'liveOutput', ['stageSim'])).toEqual(['stageSim']);
  });
});

describe('liveOutputDisplay', () => {
  const displays = [LAPTOP, MONITOR, PROJECTOR];

  it('opens Live Output on the display assigned to it, not the first external one', () => {
    // The OS lists the monitor before the projector; the show is pinned to the projector.
    const assignments = { ...NONE, liveOutput: PROJECTOR.id };
    expect(liveOutputDisplay(displays, assignments, true)?.id).toBe(PROJECTOR.id);
  });

  it('keeps clear of a display a sim has claimed when on auto', () => {
    const assignments = { ...NONE, stageSim: MONITOR.id };
    expect(liveOutputDisplay(displays, assignments, true)?.id).toBe(PROJECTOR.id);
  });

  it('stays on the primary for a windowed preview', () => {
    const assignments = { ...NONE, liveOutput: PROJECTOR.id };
    expect(liveOutputDisplay(displays, assignments, false)?.id).toBe(LAPTOP.id);
  });

  it('falls back to auto when the assigned display is gone', () => {
    const assignments = { ...NONE, liveOutput: 99 };
    expect(liveOutputDisplay(displays, assignments, true)?.isPrimary).toBe(false);
    expect(liveOutputDisplay([], assignments, true)).toBeNull();
  });
});

describe('resolveStoredDisplay', () => {
  const projector = { ...PROJECTOR, scaleFactor: 1 };
  const laptop = { ...LAPTOP, scaleFactor: 2 };
  const monitor = { ...MONITOR, scaleFactor: 1 };
  const fingerprint = displayFingerprint(projector);

  it('keeps the stored id while it names the same display', () => {
    expect(resolveStoredDisplay([laptop, monitor, projector], projector.id, fingerprint)?.id).toBe(projector.id);
  });

  it('follows the projector when Windows swaps display ids', () => {
    // After a re-plug the projector's old id belongs to the laptop panel.
    const swapped = [{ ...laptop, id: projector.id }, monitor, { ...projector, id: 7 }];
    expect(resolveStoredDisplay(swapped, projector.id, fingerprint)?.id).toBe(7);
  });

  it('finds a renumbered projector whose old id is gone', () => {
    expect(resolveStoredDisplay([laptop, monitor, { ...projector, id: 9 }], projector.id, fingerprint)?.id).toBe(9);
  });

  it('keeps the id when the projector\'s resolution was changed on purpose', () => {
    const changed = { ...projector, width: 1280, height: 720 };
    expect(resolveStoredDisplay([laptop, monitor, changed], projector.id, fingerprint)?.id).toBe(projector.id);
  });

  it('reports the projector missing when its old id now names the laptop and it is unplugged', () => {
    // Opening on the laptop would cover the editor and save the laptop over
    // the projector the Screen was set up for.
    const swapped = [{ ...laptop, id: projector.id }, monitor];
    expect(resolveStoredDisplay(swapped, projector.id, fingerprint)).toBeNull();
  });

  it('without OS names, matches on size and scale', () => {
    const bare = (display: DisplayInfo) => ({ ...display, label: '' });
    const stored = displayFingerprint(bare(projector));
    expect(stored.label).toBe('');
    // Ids swapped, projector present: found by size.
    const swapped = [{ ...bare(laptop), id: projector.id }, bare(monitor), { ...bare(projector), id: 7 }];
    expect(resolveStoredDisplay(swapped, projector.id, stored)?.id).toBe(7);
    // Ids swapped, projector absent: the laptop under its old id is not it.
    expect(resolveStoredDisplay(swapped.slice(0, 2), projector.id, stored)).toBeNull();
    // Same id, same size: still it.
    expect(resolveStoredDisplay([bare(laptop), bare(projector)], projector.id, stored)?.id).toBe(projector.id);
  });

  it('treats an old generated "Display N" label as no name', () => {
    const old = { ...fingerprint, label: `Display ${projector.id}` };
    const renamed = [{ ...laptop, id: projector.id }, monitor, { ...projector, id: 7, label: '' }];
    expect(resolveStoredDisplay(renamed, projector.id, old)?.id).toBe(7);
    expect(resolveStoredDisplay(renamed.slice(0, 2), projector.id, old)).toBeNull();
  });

  it('lets the id decide between two identical projectors', () => {
    const twin = { ...projector, id: 11, x: 6000 };
    expect(resolveStoredDisplay([laptop, projector, twin], twin.id, displayFingerprint(twin))?.id).toBe(11);
  });

  it('works without a fingerprint, as older projects have none', () => {
    expect(resolveStoredDisplay([laptop, projector], projector.id, null)?.id).toBe(projector.id);
    expect(resolveStoredDisplay([laptop, projector], 99, null)).toBeNull();
  });

  it('records physical size, so a scale change reads as a different display', () => {
    expect(displayFingerprint(laptop)).toMatchObject({ label: 'Built-in', width: 3024, height: 1964, scaleFactor: 2 });
  });

  it('tells two identical projectors apart by position when their ids swap on a replug', () => {
    const left = { ...projector, id: 21, x: 1512 };
    const right = { ...projector, id: 22, x: 3432 };
    const all = [laptop, left, right];
    const leftPrint = displayFingerprint(left, all);
    const rightPrint = displayFingerprint(right, all);
    expect(leftPrint).toMatchObject({ x: 1512, sortIndex: 0 });
    // Same ids: each finds its own.
    expect(resolveStoredDisplay(all, 21, leftPrint)?.id).toBe(21);
    expect(resolveStoredDisplay(all, 22, rightPrint)?.id).toBe(22);
    // Replugged: the OS handed the ids out the other way round.
    const swapped = [laptop, { ...left, id: 22 }, { ...right, id: 21 }];
    expect(resolveStoredDisplay(swapped, 21, leftPrint)?.id).toBe(22);
    expect(resolveStoredDisplay(swapped, 22, rightPrint)?.id).toBe(21);
  });

  it('falls back to the left-to-right place when the desktop moved', () => {
    const left = { ...projector, id: 21, x: 1512 };
    const right = { ...projector, id: 22, x: 3432 };
    const leftPrint = displayFingerprint(left, [laptop, left, right]);
    // The whole arrangement shifted (laptop now on the right) and ids are new.
    const moved = [{ ...laptop, x: 3840 }, { ...right, id: 31, x: 1920 }, { ...left, id: 30, x: 0 }];
    expect(resolveStoredDisplay(moved, 21, leftPrint)?.id).toBe(30);
  });

  it('one of two identical projectors unplugged: the other one is not taken for it', () => {
    const left = { ...projector, id: 21, x: 1512 };
    const right = { ...projector, id: 22, x: 3432 };
    const all = [laptop, left, right];
    const rightPrint = displayFingerprint(right, all);
    // Only the left one is still connected. It matches by name and size, but
    // sits elsewhere under another id: the right Screen waits instead of
    // doubling up on the left projector.
    expect(resolveStoredDisplay([laptop, left], 22, rightPrint)).toBeNull();
  });
});
