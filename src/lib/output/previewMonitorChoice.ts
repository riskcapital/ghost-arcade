/**
 * Which display the Preview monitor goes on, remembered on this machine.
 * Shared by the Preview monitor button and Rig setup. The display is found
 * again through resolveStoredDisplay, so a replug that renumbers displays
 * (or swaps two identical ones) does not move it. With nothing remembered it
 * is this computer's own screen, the one the operator looks at.
 */
import { displayFingerprint, resolveStoredDisplay, type DisplayFingerprint, type DisplayInfo } from './displayAssignment';
import type { PreviewMonitorLayout } from './previewMonitorLayout';

const STORAGE_KEY = 'ga.previewMonitor';

interface Stored { displayLabel?: string; displayId?: number; fingerprint?: DisplayFingerprint; layout?: PreviewMonitorLayout }

function read(): Stored {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') ?? {}; } catch { return {}; }
}
function write(next: Stored) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* private window */ }
}

export function readPreviewMonitorLayout(): PreviewMonitorLayout | undefined {
  return read().layout;
}

/** The remembered display, if it is connected; null when none is remembered or it is gone. */
export function readPreviewMonitorChoice(displays: readonly DisplayInfo[]): number | null {
  const r = read();
  if (r.fingerprint || r.displayId != null) {
    return resolveStoredDisplay(displays as DisplayInfo[], r.displayId ?? null, r.fingerprint ?? null)?.id ?? null;
  }
  // Older entry: the label only.
  if (r.displayLabel) return displays.find((d) => d.label === r.displayLabel)?.id ?? null;
  return null;
}

export function writePreviewMonitorChoice(display: DisplayInfo | undefined, displays: readonly DisplayInfo[], layout?: PreviewMonitorLayout) {
  const prev = read();
  write({
    displayLabel: display?.label,
    displayId: display?.id,
    fingerprint: display ? displayFingerprint(display, displays) : undefined,
    layout: layout ?? prev.layout,
  });
}
