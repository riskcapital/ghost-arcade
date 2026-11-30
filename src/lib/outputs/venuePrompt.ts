/**
 * "Which screens?" -- asked when a project opens on a machine with a venue
 * rig and the file's screens differ from it. The venue rig stays on while
 * the question is open (and is the default answer); "Load project screens"
 * applies what the file carried.
 */
import { writable, get } from 'svelte/store';
import { settings, type OutputStageSnapshot } from '../stores/settings';
import { recordDiscreteAction } from '../stores/historyHooks';

export interface VenuePrompt {
  projectName: string;
  /** The file's screens, master canvas and master warp. */
  projectStage: OutputStageSnapshot;
}

export const venuePrompt = writable<VenuePrompt | null>(null);

export function askVenueOrProject(prompt: VenuePrompt) {
  venuePrompt.set(prompt);
}

export function keepVenueRig() {
  venuePrompt.set(null);
}

export function loadProjectScreens() {
  const prompt = get(venuePrompt);
  venuePrompt.set(null);
  if (!prompt) return;
  settings.applyOutputStage(prompt.projectStage);
  recordDiscreteAction();
}
