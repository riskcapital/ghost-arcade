/**
 * The four workspaces: Map, Perform, Timeline, Studio.
 *
 * Which one is in view is derived from the state that already decides what
 * is on screen, so every older way in (the Timeline pill, ⌘B / ⌘K trays, a
 * MIDI vj:mode button, a tour step) keeps the switch honest:
 *   perform  — the VJ panel is open
 *   studio   — the Studio workspace is open
 *   timeline — the Timeline's tray is open, or an editor its Automation
 *              lanes open (the Show document, Sequencer, Keyframes)
 *   map      — otherwise (the mapping editor)
 *
 * Switching is the view only. A live Perform set keeps playing on the outputs
 * in any workspace (see workspaces/performSet.ts).
 */
import { derived, get, writable } from 'svelte/store';
import { vjClipLauncher } from './vjClipLauncher';
import { showTimeline } from './showTimeline';
import { layerSequencer } from './layerSequencer';
import { keyframeTimeline } from './keyframeTimeline';
import { enterPerform, leavePerform } from '../workspaces/performSet';

import { viewOf, type WorkspaceView } from './workspaceViewModel';

export { WORKSPACE_VIEWS, viewOf, workspaceForShortcut, type WorkspaceView } from './workspaceViewModel';

/** The Studio workspace (Audio Lab, Analog Synth, Light Painting, Forge) is open. */
export const studioWorkspaceOpen = writable(false);

export const workspaceView = derived(
  [vjClipLauncher, showTimeline, studioWorkspaceOpen, layerSequencer, keyframeTimeline],
  ([vj, show, studio, seq, kf]) => viewOf(vj, show, studio, { sequencer: seq.isOpen, keyframes: kf.isOpen }),
);

/** Bring a workspace into view. Never starts or stops output, except that
 *  entering Perform with no set running starts it live (as VJ always did). */
export function setWorkspaceView(next: WorkspaceView): void {
  if (next === 'perform') {
    studioWorkspaceOpen.set(false);
    enterPerform();
    return;
  }
  leavePerform();
  studioWorkspaceOpen.set(next === 'studio');
  const show = get(showTimeline);
  const timelineOpen = show.isOpen && show.doc === 'timeline';
  if (next === 'timeline' && !timelineOpen) showTimeline.openDoc('timeline');
  if (next === 'map') {
    if (show.isOpen) showTimeline.setOpen(false);
    if (get(layerSequencer).isOpen) layerSequencer.setOpen(false);
    if (get(keyframeTimeline).isOpen) keyframeTimeline.setOpen(false);
  }
}
