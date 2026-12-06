/**
 * The Automation group's state and the way into each lane's editor
 * (see automationLanesModel.ts). Folded by default; a view preference of
 * this computer, never the project's.
 */
import { writable } from 'svelte/store';
import { showTimeline } from '../../../stores/showTimeline';
import { keyframeTimeline } from '../../../stores/keyframeTimeline';
import { layerSequencer } from '../../../stores/layerSequencer';
import { AUTOMATION_OPEN_KEY, parseAutomationOpen, type AutomationLane } from './automationLanesModel';

export * from './automationLanesModel';

function load(): boolean {
  try { return parseAutomationOpen(typeof localStorage !== 'undefined' ? localStorage.getItem(AUTOMATION_OPEN_KEY) : null); } catch { return false; }
}

const open = writable<boolean>(load());
export const automationOpen = { subscribe: open.subscribe };

export function setAutomationOpen(on: boolean): void {
  open.set(on);
  try { localStorage.setItem(AUTOMATION_OPEN_KEY, on ? '1' : '0'); } catch { /* private window */ }
}

/** Open the editor a lane summarises: the Show document, the Keyframes or
 *  Sequencer tray. Lyrics are blocks on the Timeline itself: selecting one
 *  shows it in the Inspector. */
export function openAutomationEditor(lane: AutomationLane, lyricId?: string): void {
  if (lane === 'show') showTimeline.openDoc('show');
  else if (lane === 'keyframes') keyframeTimeline.setOpen(true);
  else if (lane === 'sequencer') layerSequencer.setOpen(true);
  else if (lyricId) showTimeline.selectLayerClips([lyricId]);
}
