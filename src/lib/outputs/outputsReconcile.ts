/** What the outputs watcher does after displays or windows change. Pure. */
import { resolveStoredDisplay, type DisplayInfo } from '../output/displayAssignment';

type ReconcileScreen = {
  id: string; enabled: boolean; targetType?: 'sender' | 'display';
  displayId?: number | null; displayFingerprint?: import('../output/displayAssignment').DisplayFingerprint | null;
};

/**
 * What the watcher does after a change of displays or windows. Pure
 * (outputsLive.test.ts).
 *  - close: open Screens whose display is gone (they wait instead).
 *  - reopen: waiting Screens whose display is back.
 *  - drop: wanted Screens the operator closed themselves (display present,
 *    was open, now closed) or that are no longer display Screens.
 */
export function reconcileOutputs(input: {
  screens: readonly ReconcileScreen[];
  displays: readonly DisplayInfo[];
  openIds: readonly string[];
  wantedIds: readonly string[];
  seenOpenIds: readonly string[];
  inFlightIds?: readonly string[];
}): { close: string[]; reopen: string[]; drop: string[]; missing: string[] } {
  const out = { close: [] as string[], reopen: [] as string[], drop: [] as string[], missing: [] as string[] };
  const open = new Set(input.openIds);
  const inFlight = new Set(input.inFlightIds ?? []);
  const byId = new Map(input.screens.map((s) => [s.id, s]));
  const present = (s: ReconcileScreen) =>
    !input.displays.length || !!resolveStoredDisplay(input.displays as DisplayInfo[], s.displayId ?? null, s.displayFingerprint ?? null);
  for (const id of input.openIds) {
    const s = byId.get(id);
    if (s && (s.targetType ?? 'sender') === 'display' && s.displayId != null && !present(s)) {
      out.close.push(id);
      out.missing.push(id);
    }
  }
  for (const id of input.wantedIds) {
    const s = byId.get(id);
    if (!s || !s.enabled || (s.targetType ?? 'sender') !== 'display' || s.displayId == null) { out.drop.push(id); continue; }
    if (open.has(id) || inFlight.has(id)) continue;
    if (!present(s)) { if (!out.missing.includes(id)) out.missing.push(id); continue; }
    if (input.seenOpenIds.includes(id)) out.drop.push(id);
    else out.reopen.push(id);
  }
  return out;
}

