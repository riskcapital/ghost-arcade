/**
 * The Perform set's lifetime, apart from which workspace is in view.
 *
 * Switching workspace only changes the view: a live set keeps its output
 * (screens, NDI, Syphon/Spout, DMX, WLED), clips, live inputs and modulation
 * while Map, Timeline or Studio is on screen. The set ends only when:
 *   - the user ends it (Outputs menu → End Perform set),
 *   - the project closes (new / open / template),
 *   - Perform is left while the set is not live (nothing to interrupt).
 *
 * The teardown itself lives in the VJ panel (it owns the performer and the
 * live-source bookkeeping), so ending is an event the panel answers.
 */
import { get } from 'svelte/store';
import { vjClipLauncher, vjSetInBackground } from '../stores/vjClipLauncher';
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

/**
 * Take Perform out of view. A live set keeps running in the background; a set
 * that is not live has nothing on the outputs, so it ends as it always did.
 */
export function leavePerform(): void {
  const s = get(vjClipLauncher);
  if (!s.isOpen) return;
  if (!s.isLive && !s.takeoverLive) { endPerformSet(); return; }
  vjClipLauncher.setOpen(false, { fromWorkspace: true });
  workspace.closeAll();
}

export { vjSetInBackground };
