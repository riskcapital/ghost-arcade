/**
 * Export for iPad: what the exporter core takes in and what it hands on.
 *
 * The core is pure: the caller (the export dialog) passes the project export, the show
 * documents and the show control as plain data, and gets back the plan: `show.json` and
 * `report.json` as objects, the work list for media conversion (D3), pre-render (D4) and
 * thumbnails, which the package writer (D5, `electron/ipad-export.cjs`) turns into a file.
 *
 * Plan shape (the core defines it here; the package writer reads it):
 *
 *   {
 *     version: 1,
 *     name, projectId,
 *     target: { tier, output: { sliceId, name, width, height }, fps },   // manifest.target
 *     requires: string[],                                                 // manifest.requires
 *     show: IpadShow,            // show.json; media sizes and codecs are planned values until
 *                                // conversion: patch them with `applyConvertedMedia`
 *     report: IpadReportItem[],  // report.json
 *     media: IpadExportMediaItem[],   // one entry per package media file to make
 *     thumbs: IpadExportThumb[],      // thumbnails to write
 *     stats: { … }                    // counts and timings for the dialog
 *   }
 *
 * The package writer (electron/ipad-export.cjs) takes its own, narrower plan; `toPackagePlan`
 * (packagePlan.ts) makes it once the dialog has the conversion jobs and the temp files.
 */
import type { IpadReportItem, IpadShow, IpadShowManifest } from '../ipadShowSchema';
import type { AssetRef } from '../../storage/assetRegistry';

/** The .gha envelope `exportProject()` returns (project + root sections). Loosely typed:
 *  the exporter reads only what it needs and tolerates anything missing. */
export interface ExportedProject {
  version?: string;
  project: {
    id?: string;
    name?: string;
    width?: number;
    height?: number;
    layers?: unknown[];
    vjMode?: { compositions?: unknown[]; activeCompositionId?: string | null } | null;
    mapSurfaces?: unknown[];
    outputSlices?: unknown[];
    outputMasterCanvasWidth?: number;
    outputMasterCanvasHeight?: number;
    outputMasterWarp?: unknown;
    outputSettings?: unknown;
    mappingComposition?: unknown;
    showTimeline?: unknown;
    showControl?: unknown;
    [key: string]: unknown;
  };
  mediaLibrary?: Array<{ id: string; name?: string; src?: string; type?: string; thumbnail?: string; durationSeconds?: number; videoWidth?: number; videoHeight?: number; _assetRef?: AssetRef }>;
  [key: string]: unknown;
}

export interface IpadExportInput {
  /** `project.exportProject()` (or a parsed .gha file). */
  exported: ExportedProject;
  /** `showTimeline.serialize()`; falls back to `exported.project.showTimeline`. */
  showTimeline?: unknown;
  /** `serializeShowControl()`; falls back to `exported.project.showControl`. */
  showControl?: unknown;
  /** The media library; falls back to `exported.mediaLibrary`. */
  mediaLibrary?: ExportedProject['mediaLibrary'];
  /** Offline song features for lines that follow the music (optional). */
  songs?: import('../../timeline/lines/lineEvaluator').PlacedSong[];
  /** Paints a layer's painted mask into a 512 px PNG (Canvas 2D, in the renderer) and returns
   *  its package path. Without one, painted masks are left out and reported. */
  rasterizePaintMask?: import('./geometry').PaintMaskRasterizer;
  /** The app's version, for the manifest's producer line. */
  appVersion?: string;
}

export type IpadExportTier = 'all' | 'high';

export interface IpadExportOptions {
  /** "Every iPad" (the floor tier) or "M-series iPad Pro". Default 'all'. */
  tier?: IpadExportTier;
  /** The Screen (output slice id) the iPad replaces; null = whole canvas; undefined = the
   *  default (the slice with the largest area, else the whole canvas). */
  sliceId?: string | null;
  include?: { show?: boolean; timeline?: boolean; presets?: boolean; cues?: boolean };
  /** Content the iPad can't run: pre-render as video loops (default) or leave it out. */
  prerender?: 'video' | 'leave';
  fps?: 30 | 60;
  /** Pre-render length when a layer has no Timeline span, seconds (default 20). */
  prerenderSeconds?: number;
  /** Per layer id: a pre-render length the dialog set. */
  prerenderOverrides?: Record<string, number>;
  /** The preset player's transition (presets recalled by hand). */
  presetTransition?: { style: 'dissolve' | 'dipToBlack' | 'additive'; duration: number } | null;
  /** Sample rate of continuous values (lines, lanes, fades), Hz. Default 20. */
  sampleHz?: number;
}

/** How a source reaches the package. */
export type IpadExportMediaAction =
  /** D3 converts a video file (HEVC/H.264 MP4). */
  | 'convert-video'
  /** D3 converts an image file (JPEG/PNG), or an animated image to video. */
  | 'convert-image'
  /** D5 writes `text` (an ISF shader) as the file. */
  | 'write-shader'
  /** D4 renders the layer alone into a video loop, then D3 converts it. */
  | 'prerender'
  /** D5 writes the soundtrack mix the renderer produced. */
  | 'soundtrack'
  /** Nothing to write (colour, camera, a voice from the iPad's own library). */
  | 'none';

export interface IpadExportMediaItem {
  /** The package media id (show.media[].id), or for a soundtrack the program id. */
  id: string;
  kind: 'video' | 'image' | 'shader' | 'voice' | 'color' | 'camera' | 'audio';
  name: string;
  action: IpadExportMediaAction;
  /** Package path the result goes to (IPAD_SHOW_PATH), when there is a file. */
  file?: string;
  /** Where the source is, for D5 to resolve with `mediaEntries()` in main: never a path the
   *  renderer made up, only these references. */
  source?: { libraryId?: string; src?: string; assetRef?: AssetRef; type?: string };
  /** Largest size it is shown at on the output, program px (surface box × placement zoom),
   *  over every preset and program segment. D3 sizes from this. */
  need: { width: number; height: number };
  /** Video: trim (0..1 of the file), playback mode and rate baked by D3. */
  trim?: { start: number; end: number };
  playbackMode?: 'loop' | 'once' | 'bounce' | 'timelapse';
  rate?: number;
  /** Source metadata when known. */
  duration?: number;
  width?: number;
  height?: number;
  /** write-shader: the ISF source. */
  text?: string;
  /** prerender: the layer to render alone and for how long. */
  prerender?: {
    layerId: string; presetId: string | null; surface: string; seconds: number; span?: [number, number]; reason: string;
    /** A shader's fallback video (addShaderFallbacks): render this shader alone, full frame, at
     *  `need`, rather than the layer; `layerId`/`surface` name the first surface showing it. */
    shader?: { media: string; text?: string; libraryPath?: string; params?: Record<string, number | boolean | number[]> };
  };
  /** soundtrack: which document's music. */
  soundtrack?: { doc: 'show' | 'timeline'; duration: number };
  /** Surfaces it appears on. */
  usedBy: string[];
}

export interface IpadExportThumb {
  /** thumbs/<…>.jpg */
  file: string;
  /** What it shows: a preset or a media item. */
  of: { preset: string } | { media: string };
  /** A data URL the project already holds (preset thumbnails, library thumbnails). */
  dataUrl?: string;
}

export interface IpadExportStats {
  surfaces: number;
  presets: number;
  programs: Array<{ label: 'Show' | 'Timeline'; duration: number; segments: number; envelopes: number }>;
  cues: number;
  media: number;
  /** Milliseconds the bake took. */
  bakeMs: number;
}

export interface IpadExportPlan {
  version: 1;
  name: string;
  projectId: string;
  target: IpadShowManifest['target'];
  requires: string[];
  show: IpadShow;
  report: IpadReportItem[];
  media: IpadExportMediaItem[];
  thumbs: IpadExportThumb[];
  stats: IpadExportStats;
}
