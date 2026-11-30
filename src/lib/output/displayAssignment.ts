/*
 * Which display each output surface opens on.
 *
 * Live Output, Stage Sim and Map Sim each used to resolve their own target with
 * the same line — `allDisplays.find(d => d.id !== primary.id)` — so on a rig
 * with a projector AND an external monitor all three picked whichever display
 * the OS listed first and stacked on top of each other, with the live output on
 * top. There was no way to say "projector runs the show, monitor runs Stage
 * Sim".
 *
 * This module is the one place that answers "where does surface X go", for both
 * the explicit assignment and the auto case.
 */

export type OutputSurface = 'liveOutput' | 'stageSim' | 'mapSim';

export type DisplayInfo = {
  id: number;
  /** The OS's own name for the display; may be empty. */
  label: string;
  /** What the interface shows: the label, or "Display N" without one. */
  name?: string;
  width: number;
  height: number;
  x: number;
  y: number;
  isPrimary: boolean;
  scaleFactor?: number;
  /** The laptop's own panel (Electron's Display.internal). */
  internal?: boolean;
  /** Refresh rate in Hz, when the OS reports one. */
  refreshRate?: number;
  /** Serial number or port, when the OS reports one. */
  serial?: string;
};

/**
 * Where a surface goes: a display id, `'windowed'` for a floating window on the
 * primary, or null for auto.
 *
 * `'windowed'` exists because with a single external screen the three surfaces
 * have to share it, and sharing means taking turns. A sim set to windowed opts
 * out of that contest entirely and sits beside the editor, so the show can hold
 * the projector while Stage Sim stays visible.
 */
export type SurfaceTarget = number | 'windowed' | null;

export type DisplayAssignments = Record<OutputSurface, SurfaceTarget>;

/**
 * Priority when handing out displays automatically.
 *
 * Live output first: it is the one the audience sees, and it is the only one
 * that must land on the projector if there is exactly one spare screen.
 */
const AUTO_PRIORITY: OutputSurface[] = ['liveOutput', 'stageSim', 'mapSim'];

export const SURFACE_LABELS: Record<OutputSurface, string> = {
  liveOutput: 'Live Output',
  stageSim: 'Stage Sim',
  mapSim: 'Map Sim',
};

/** True when the surface should float beside the editor rather than own a screen. */
export function isWindowed(
  assignments: Partial<DisplayAssignments> | null | undefined,
  surface: OutputSurface,
): boolean {
  return assignments?.[surface] === 'windowed';
}

/** An explicit assignment only counts if that display is still plugged in. */
export function assignedDisplay(
  displays: DisplayInfo[],
  assignments: Partial<DisplayAssignments> | null | undefined,
  surface: OutputSurface,
): DisplayInfo | null {
  const id = assignments?.[surface];
  if (id == null || id === 'windowed') return null;
  return displays.find((display) => display.id === id) ?? null;
}

/**
 * The display a surface should open on.
 *
 * Explicit assignment wins when the display is present. Otherwise the surface
 * takes the first non-primary display that no OTHER surface has explicitly
 * claimed and that no higher-priority auto surface would take — so opening all
 * three on a two-screen rig spreads them instead of stacking, and the primary
 * is the last resort rather than the first collision.
 */
export function resolveDisplayForSurface(
  displays: DisplayInfo[],
  assignments: Partial<DisplayAssignments> | null | undefined,
  surface: OutputSurface,
): DisplayInfo | null {
  if (!displays.length) return null;
  const primary = displays.find((display) => display.isPrimary) ?? displays[0];
  if (isWindowed(assignments, surface)) return primary;

  const explicit = assignedDisplay(displays, assignments, surface);
  if (explicit) return explicit;

  // Displays another surface has explicitly claimed are off the table for auto.
  const claimed = new Set<number>();
  for (const other of AUTO_PRIORITY) {
    if (other === surface) continue;
    const display = assignedDisplay(displays, assignments, other);
    if (display) claimed.add(display.id);
  }

  const external = displays.filter((display) => !display.isPrimary);
  if (!external.length) return primary;

  /*
   * Prefer a display nobody has explicitly claimed. If they are all claimed,
   * still take an external one rather than the primary: on a laptop with one
   * projector, "Stage Sim is pinned to the projector" must not quietly demote
   * the SHOW to the built-in screen. Sharing is resolved by taking turns --
   * see surfacesDisplacedBy -- not by pushing the loser onto the laptop.
   */
  const spare = external.filter((display) => !claimed.has(display.id));
  if (!spare.length) return external[0];

  // Walk the priority list, handing each auto surface the next spare display.
  // A surface further down the list than there are screens falls back to the
  // primary, windowed, which is visible and movable rather than hidden behind
  // the live output.
  let index = 0;
  for (const candidate of AUTO_PRIORITY) {
    if (assignedDisplay(displays, assignments, candidate)) continue; // explicit, skip
    if (candidate === surface) return spare[Math.min(index, spare.length - 1)] ?? primary;
    index += 1;
  }
  return primary;
}

/**
 * The display Live Output opens on. `preferExternal` false keeps it on the
 * primary (a windowed preview beside the editor); otherwise the assignment
 * from the Live Output display menu decides, and auto spreads it like the
 * sims. The native output used to take the first non-primary display the OS
 * listed, whatever had been chosen for it.
 */
export function liveOutputDisplay(
  displays: DisplayInfo[],
  assignments: Partial<DisplayAssignments> | null | undefined,
  preferExternal: boolean,
): DisplayInfo | null {
  if (!displays.length) return null;
  const primary = displays.find((display) => display.isPrimary) ?? displays[0];
  if (!preferExternal) return primary;
  return resolveDisplayForSurface(displays, assignments, 'liveOutput') ?? primary;
}

/** Which display a window at these bounds is sitting on, by centre point. */
export function displayForBounds(
  displays: DisplayInfo[],
  bounds: { x: number; y: number; width: number; height: number },
): DisplayInfo | null {
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const hit = displays.find(
    (d) => cx >= d.x && cx < d.x + d.width && cy >= d.y && cy < d.y + d.height,
  );
  return hit ?? null;
}

/**
 * Surfaces that must yield when `surface` opens.
 *
 * With one external display the three surfaces share it, and the toolbar
 * buttons behave as toggles: opening one takes the screen from whoever holds
 * it. Anything set to windowed is never displaced -- that is the whole point of
 * choosing it.
 */
export function surfacesDisplacedBy(
  displays: DisplayInfo[],
  assignments: Partial<DisplayAssignments> | null | undefined,
  surface: OutputSurface,
  openSurfaces: Iterable<OutputSurface>,
): OutputSurface[] {
  if (isWindowed(assignments, surface)) return [];
  const target = resolveDisplayForSurface(displays, assignments, surface);
  if (!target) return [];
  const displaced: OutputSurface[] = [];
  for (const other of openSurfaces) {
    if (other === surface) continue;
    if (isWindowed(assignments, other)) continue;
    const otherTarget = resolveDisplayForSurface(displays, assignments, other);
    if (otherTarget && otherTarget.id === target.id) displaced.push(other);
  }
  return displaced;
}

/** Surfaces that would end up sharing a screen, for the hint in the menu. */
export function collidingSurfaces(
  displays: DisplayInfo[],
  assignments: Partial<DisplayAssignments> | null | undefined,
): OutputSurface[] {
  const byDisplay = new Map<number, OutputSurface[]>();
  for (const surface of AUTO_PRIORITY) {
    const display = resolveDisplayForSurface(displays, assignments, surface);
    if (!display) continue;
    const list = byDisplay.get(display.id) ?? [];
    list.push(surface);
    byDisplay.set(display.id, list);
  }
  const clashing: OutputSurface[] = [];
  for (const list of byDisplay.values()) {
    if (list.length > 1) clashing.push(...list);
  }
  return clashing;
}

/**
 * What a display looked like when a Screen was routed to it. Windows can
 * renumber displays when a projector is re-plugged or the GPU driver resets,
 * so a stored id can come back pointing at a different panel -- the laptop's
 * own screen, say, which the Screen then covers. The id alone cannot tell.
 *
 * Two identical projectors share name, size and scale, so the fingerprint
 * also keeps where the display sat on the desktop (x, y) and its place in
 * the left-to-right order (sortIndex). A replug that swaps their ids still
 * finds each projector by its position. `serial` is the panel's serial or
 * port when the OS reports one (Electron does not today; it is matched when
 * present).
 */
export type DisplayFingerprint = {
  label: string;
  /** Physical pixels: DIP size times scale. */
  width: number;
  height: number;
  scaleFactor: number;
  /** Desktop position (DIP) when the Screen was routed. Absent on older files. */
  x?: number;
  y?: number;
  /** Place, left to right then top to bottom, among the connected displays
   *  that look the same (same name and size): which of two identical
   *  projectors this is. 0 for a display with no twin. */
  sortIndex?: number;
  /** OS serial number or port name, where available. */
  serial?: string;
};

/**
 * The name the OS gives a display, or '' when it gives none. Older builds
 * filled a missing name with "Display <id>", and that id is exactly what
 * Windows renumbers, so such a stored label says nothing about the display.
 */
function osLabel(label: string | null | undefined): string {
  const trimmed = (label ?? '').trim();
  return /^Display \d+$/.test(trimmed) ? '' : trimmed;
}

/** Displays in reading order: left to right, then top to bottom. */
export function displaysLeftToRight<T extends Pick<DisplayInfo, 'x' | 'y' | 'id'>>(displays: readonly T[]): T[] {
  return displays.slice().sort((a, b) => (a.x - b.x) || (a.y - b.y) || (a.id - b.id));
}

/** A display's place in the left-to-right order of `displays` (-1 when absent). */
export function displaySortIndex(displays: readonly DisplayInfo[], display: DisplayInfo): number {
  return displaysLeftToRight(displays).findIndex((d) => d.id === display.id);
}

/**
 * The fingerprint of `display`. Pass every connected display as `all` so its
 * left-to-right place is recorded too.
 */
export function displayFingerprint(display: DisplayInfo, all?: readonly DisplayInfo[]): DisplayFingerprint {
  const scaleFactor = display.scaleFactor ?? 1;
  const fingerprint: DisplayFingerprint = {
    label: osLabel(display.label),
    width: Math.round(display.width * scaleFactor),
    height: Math.round(display.height * scaleFactor),
    scaleFactor,
    x: display.x,
    y: display.y,
  };
  if (display.serial) fingerprint.serial = display.serial;
  if (all && all.length) {
    const twins = all.filter((d) => d.id === display.id || matchesFingerprint(d, fingerprint));
    const index = displaySortIndex(twins, display);
    if (index >= 0) fingerprint.sortIndex = index;
  }
  return fingerprint;
}

function sameSizeAndScale(display: DisplayInfo, fingerprint: DisplayFingerprint): boolean {
  const own = displayFingerprint(display);
  return own.width === fingerprint.width
    && own.height === fingerprint.height
    && Math.abs(own.scaleFactor - fingerprint.scaleFactor) < 0.01;
}

/** Without a stored name, size and scale are all there is to go on. */
function matchesFingerprint(display: DisplayInfo, fingerprint: DisplayFingerprint): boolean {
  if (fingerprint.serial && display.serial) return fingerprint.serial === display.serial;
  const label = osLabel(fingerprint.label);
  if (label && osLabel(display.label) !== label) return false;
  return sameSizeAndScale(display, fingerprint);
}

function samePosition(display: DisplayInfo, fingerprint: DisplayFingerprint): boolean {
  return typeof fingerprint.x === 'number' && typeof fingerprint.y === 'number'
    && display.x === fingerprint.x && display.y === fingerprint.y;
}

/**
 * Several connected displays match the fingerprint (identical projectors):
 * the one at the stored position, else the one at the stored place in the
 * left-to-right order, else null.
 */
function pickTwin(
  twins: DisplayInfo[],
  fingerprint: DisplayFingerprint,
): DisplayInfo | null {
  const atPosition = twins.filter((display) => samePosition(display, fingerprint));
  if (atPosition.length === 1) return atPosition[0]!;
  if (typeof fingerprint.sortIndex === 'number') {
    const ordered = displaysLeftToRight(twins);
    return ordered[fingerprint.sortIndex] ?? null;
  }
  return null;
}

/**
 * The display a stored id and fingerprint mean now. The id wins while it
 * still names the same display. If it names another one (ids swapped) or none
 * (renumbered), the one display that matches the fingerprint is it. A display
 * whose resolution or scale was changed on purpose keeps its name, so the id
 * still stands while the name agrees. When the id now names a display with
 * another name -- the laptop panel that inherited the projector's id, say --
 * and nothing connected matches, the display is missing: opening there would
 * cover the editor and overwrite the stored projector.
 *
 * Two identical projectors match each other's fingerprint, and their ids can
 * swap on a replug. Between twins the stored position decides, then the
 * left-to-right place, and the id only when the fingerprint carries neither
 * (files saved before positions were recorded).
 */
export function resolveStoredDisplay(
  displays: DisplayInfo[],
  id: number | null | undefined,
  fingerprint: DisplayFingerprint | null | undefined,
): DisplayInfo | null {
  const byId = id == null ? null : displays.find((display) => display.id === id) ?? null;
  if (!fingerprint) return byId;
  const matching = displays.filter((display) => matchesFingerprint(display, fingerprint));
  if (matching.length > 1) {
    const twin = pickTwin(matching, fingerprint);
    if (twin) return twin;
    if (byId && matching.includes(byId)) return byId;
    return null;
  }
  if (byId && matchesFingerprint(byId, fingerprint)) return byId;
  if (matching.length === 1) {
    const only = matching[0]!;
    // Under another id AND somewhere else: with twin projectors that is the
    // OTHER twin, still plugged in while this one is not. Only a display at
    // the stored position or left-to-right place is taken for it.
    if (typeof fingerprint.x !== 'number' || samePosition(only, fingerprint)) return only;
    if (fingerprint.sortIndex === 0) return only;
    return null;
  }
  const label = osLabel(fingerprint.label);
  // No name stored: a display of another size under the old id is not it.
  if (!label) return null;
  if (byId && osLabel(byId.label) === label) return byId;
  const sameLabel = displays.filter((display) => osLabel(display.label) === label);
  return sameLabel.length === 1 ? sameLabel[0]! : null;
}
