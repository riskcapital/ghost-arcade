/**
 * Export for iPad: what the dialog reads from the open project, gathered the way Export package
 * does (the project export, `showTimeline.serialize()`, `serializeShowControl()`, the media
 * library), plus the songs the Timeline's lines already analysed. Taken once when the dialog
 * opens, so every option change re-plans the same snapshot.
 */
import { get } from 'svelte/store';
import { project } from '../../stores/layers';
import { mediaLibrary } from '../../stores/media';
import { showTimeline } from '../../stores/showTimeline';
import { serializeShowControl } from '../../show/showControlPersistence';
import { currentLineSession } from '../../timeline/lines/timelineLines';
import type { ExportedProject, IpadExportInput } from '../export/types';

export { projectFacts, type ProjectFacts, type ScreenChoice } from './facts';

export interface IpadExportSource {
  input: Omit<IpadExportInput, 'rasterizePaintMask'>;
  /** The project as Save writes it (for main to find the media: `mediaEntries()`). */
  json: string;
}

/** The open project, as the exporter core takes it. */
export function gatherExportSource(): IpadExportSource {
  const exported = project.exportProject() as ExportedProject;
  const timeline = showTimeline.serialize();
  const control = serializeShowControl();
  const library = exported.mediaLibrary ?? (get(mediaLibrary) as unknown as ExportedProject['mediaLibrary']);
  const songs = currentLineSession()?.songs();
  // exportProjectJSON adds the save-only sections to what it is given: a copy keeps `exported` as is.
  const json = project.exportProjectJSON({ exported: structuredClone(exported), showTimeline: timeline, showControl: control });
  return {
    input: {
      exported, showTimeline: timeline, showControl: control, mediaLibrary: library,
      ...(songs?.length ? { songs: [...songs] } : {}),
    },
    json,
  };
}
