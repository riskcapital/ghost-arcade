/**
 * Rig setup, step 2: which connected display is which.
 *
 * The operator's own screen (the laptop panel, or the primary display on a
 * desktop) runs the editor. It is shown on the map as "This Mac" / "This PC"
 * and never offered as an output. Every other display is numbered left to
 * right by its desktop position -- the same numbers Identify flashes on them
 * (identify_displays in electron/main.js numbers them the same way) -- and
 * Screens are handed out in that order.
 *
 * Pure (displayMap.test.ts).
 */
import { displaysLeftToRight, type DisplayInfo } from '../output/displayAssignment';

/** The display the operator works on: the built-in panel, else the primary. */
export function controlDisplay(displays: readonly DisplayInfo[]): DisplayInfo | null {
  return displays.find((d) => d.internal) ?? displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
}

/** Displays a Screen can go to, left to right. */
export function outputDisplays(displays: readonly DisplayInfo[]): DisplayInfo[] {
  const control = controlDisplay(displays);
  return displaysLeftToRight(displays.filter((d) => d.id !== control?.id));
}

/** "Display N": the display's place among the outputs, 1-based; 0 for the control display or none. */
export function displayNumber(displays: readonly DisplayInfo[], id: number | null | undefined): number {
  if (id == null) return 0;
  return outputDisplays(displays).findIndex((d) => d.id === id) + 1;
}

/** The make on a display's name: "INSIGNIA" from "INSIGNIA 4K TV". */
export function shortDisplayName(display: Pick<DisplayInfo, 'label'> | null | undefined): string {
  const label = (display?.label ?? '').trim();
  if (!label || /^Display \d+$/.test(label)) return '';
  return label.split(/\s+/)[0]!.slice(0, 18);
}

/** "Display 2 · INSIGNIA" (no raw ids). */
export function displayTitle(displays: readonly DisplayInfo[], display: DisplayInfo | null | undefined): string {
  if (!display) return '';
  const control = controlDisplay(displays);
  if (control && control.id === display.id) return 'This computer';
  const n = displayNumber(displays, display.id);
  const make = shortDisplayName(display);
  return make ? `Display ${n} · ${make}` : `Display ${n}`;
}

/** Physical pixels of a display. */
export function displayPixels(display: Pick<DisplayInfo, 'width' | 'height' | 'scaleFactor'>): { width: number; height: number } {
  const scale = display.scaleFactor && display.scaleFactor > 0 ? display.scaleFactor : 1;
  return { width: Math.round(display.width * scale), height: Math.round(display.height * scale) };
}

/**
 * Screens handed to displays left to right: the n-th Screen gets the n-th
 * output display, and Screens beyond the displays connected get none.
 */
export function autoAssignDisplays(screenCount: number, displays: readonly DisplayInfo[]): (number | null)[] {
  const outputs = outputDisplays(displays);
  return Array.from({ length: screenCount }, (_, i) => outputs[i]?.id ?? null);
}

/** Something on the rig that takes a whole display. */
export interface DisplayUse {
  /** What it is, as the conflict line names it ("Screen 2", "Map Sim"). */
  who: string;
  displayId: number | null | undefined;
}

export interface DisplayConflict {
  displayId: number;
  users: string[];
}

/**
 * Displays two things on the rig would both take. Screens, the Preview
 * monitor, Stage Sim and Map Sim each need a display to themselves.
 */
export function displayConflicts(uses: readonly DisplayUse[]): DisplayConflict[] {
  const byDisplay = new Map<number, string[]>();
  for (const use of uses) {
    if (use.displayId == null) continue;
    const list = byDisplay.get(use.displayId) ?? [];
    list.push(use.who);
    byDisplay.set(use.displayId, list);
  }
  return [...byDisplay.entries()]
    .filter(([, users]) => users.length > 1)
    .map(([displayId, users]) => ({ displayId, users }));
}

/** Map frame for the spatial display map: every display scaled into a box. */
export function displayMapLayout(
  displays: readonly DisplayInfo[],
  box: { width: number; height: number; padding: number },
): { id: number; x: number; y: number; width: number; height: number }[] {
  if (!displays.length) return [];
  const minX = Math.min(...displays.map((d) => d.x));
  const minY = Math.min(...displays.map((d) => d.y));
  const maxX = Math.max(...displays.map((d) => d.x + d.width));
  const maxY = Math.max(...displays.map((d) => d.y + d.height));
  const spanW = Math.max(1, maxX - minX);
  const spanH = Math.max(1, maxY - minY);
  const scale = Math.min((box.width - box.padding * 2) / spanW, (box.height - box.padding * 2) / spanH);
  const offX = (box.width - spanW * scale) / 2;
  const offY = (box.height - spanH * scale) / 2;
  return displays.map((d) => ({
    id: d.id,
    x: offX + (d.x - minX) * scale,
    y: offY + (d.y - minY) * scale,
    width: d.width * scale,
    height: d.height * scale,
  }));
}
