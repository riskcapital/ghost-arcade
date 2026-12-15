/**
 * Export for iPad: what the dialog's options offer for a project (its Screens, and which of the
 * Show, Timeline, presets and cue list it has). Pure.
 */
import { readCueSnapshot } from '../export/cues';
import { readShowDoc } from '../export/doc';
import { chooseScreen, projectScreens } from '../export/geometryPort';
import type { IpadExportInput } from '../export/types';

export interface ScreenChoice {
  sliceId: string | null;
  name: string;
}

/** What the options offer for this project. */
export interface ProjectFacts {
  name: string;
  /** The Screens (enabled output slices), then "Whole canvas"; empty with fewer than two Screens. */
  screens: ScreenChoice[];
  /** The Screen proposed: the one with the largest area. */
  defaultScreen: string | null;
  screenCount: number;
  hasShow: boolean;
  hasTimeline: boolean;
  hasPresets: boolean;
  hasCues: boolean;
}

export function projectFacts(input: Pick<IpadExportInput, 'exported' | 'showTimeline' | 'showControl'>): ProjectFacts {
  const p = input.exported.project ?? {};
  const all = projectScreens(p);
  const snapshot = input.showTimeline ?? p.showTimeline;
  const docHas = (kind: 'show' | 'timeline') => (readShowDoc(snapshot, kind)?.duration ?? 0) > 0;
  const cues = readCueSnapshot(input.showControl ?? p.showControl);
  return {
    name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Show',
    screens: all.length > 1 ? [...all.map((s) => ({ sliceId: s.sliceId, name: s.name })), { sliceId: null, name: 'Whole canvas' }] : [],
    defaultScreen: all.length > 1 ? chooseScreen(p, undefined).sliceId : null,
    screenCount: all.length,
    hasShow: docHas('show'),
    hasTimeline: docHas('timeline'),
    hasPresets: (p.vjMode?.compositions?.length ?? 0) > 0,
    hasCues: (cues?.cues.length ?? 0) > 0,
  };
}
