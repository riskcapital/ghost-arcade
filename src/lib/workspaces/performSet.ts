/**
 * The Perform set's lifetime, apart from which workspace is in view.
 *
 * Switching workspace only changes the view: a live set keeps its output
 * (screens, NDI, Syphon/Spout, DMX, WLED), clips, live inputs and modulation
 * while Map, Timeline or Studio is on screen. The set ends only when:
 *   - the user ends it (Outputs menu → End Perform set),
 *   - the project closes (new / open / template),
 *   - Perform is left while the set is not live, or live with nothing playing
 *     (nothing to interrupt: kept live, an empty set held the outputs black).
 *
 * The teardown itself lives in the VJ panel (it owns the performer and the
 * live-source bookkeeping), so ending is an event the panel answers.
 */
import { get } from 'svelte/store';
import { vjClipLauncher, vjSetInBackground, type VJClipLauncherState } from '../stores/vjClipLauncher';
import { vjClipTransitions } from '../stores/vjClipTransitions';
import { workspace } from '../stores/workspace';

import { END_PERFORM_SET_EVENT, dispatchEndPerformSet } from './performSetEvent';

export { END_PERFORM_SET_EVENT };

/** End the set: clips, live inputs, modulation and the performer stop and the
 *  outputs show the map composition again. */
export function endPerformSet(): void {
  dispatchEndPerformSet();
}

/** Bring Perform into view, starting the set live if none is running. */
export function enterPerform(): void {
  const s = get(vjClipLauncher);
  vjClipLauncher.setOpen(true);
  if (!s.isLive) vjClipLauncher.setLive(true);
}

/** Something of the set is on the outputs: a clip on either deck, a clip
 *  transition running out, or a show takeover sampling the rows. */
export function vjSetPlaying(
  s: Pick<VJClipLauncherState, 'layerStates' | 'bankBLayerStates' | 'takeoverLive'>,
  transitionsRunning = get(vjClipTransitions).size > 0,
): boolean {
  if (s.takeoverLive || transitionsRunning) return true;
  return [s.layerStates, s.bankBLayerStates].some((states) => Array.isArray(states) && states.some((layer) => !!layer?.activeClip));
}

/**
 * Take Perform out of view. A set that is playing keeps running in the
 * background; one that is not live, or live with nothing playing, has
 * nothing to keep on the outputs, so it ends and the map shows again.
 */
export function leavePerform(): void {
  const s = get(vjClipLauncher);
  if (!s.isOpen) return;
  if ((!s.isLive && !s.takeoverLive) || !vjSetPlaying(s)) { endPerformSet(); return; }
  vjClipLauncher.setOpen(false, { fromWorkspace: true });
  workspace.closeAll();
}

export { vjSetInBackground };
