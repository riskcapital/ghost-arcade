/**
 * Media dropped on the show: a media-tray card or files from the computer,
 * onto a piece's row (at the drop time): a block on that piece. Rows are the
 * mapping layers, so media dropped anywhere else is turned away with a hint.
 * Audio files are left to the audio lanes. A Map layer dragged from the
 * Layers panel or Perform's Map layers strip becomes a block of its own
 * content on its own row, at the drop time.
 */
import { get } from 'svelte/store';
import type { ShowClipMedia } from '../../../types';
import { showTimeline } from '../../../stores/showTimeline';
import { showToast } from '../../../stores/errorToast';
import { clipEnd } from '../../../show/tracks/showTrackEval';
import { clipMediaFromFile, clipMediaFromTrayPayload, isTrackMediaFile, MEDIA_SOURCE_DRAG_TYPE, withShaderDefaults } from './clipMedia';
import { focusedTrackId } from './trackLayout';
import { dropLyricFile, isLyricFile } from '../../../show/lyrics/lyricsPlace';
import { project } from '../../../stores/layers';
import { MAPPING_LAYER_DRAG_TYPE } from '../../../vj/clipFromLayer';
import { PATTERN_DRAG_TYPE, placePatternBlock, readPatternDrag } from '../../../patterns/patternPlace';

/** The drag may carry something a track can take (types only: dragover). */
export function mayCarryTrackMedia(dt: DataTransfer): boolean {
  const types = Array.from(dt.types ?? []);
  return types.includes(MEDIA_SOURCE_DRAG_TYPE) || types.includes(MAPPING_LAYER_DRAG_TYPE) || types.includes(PATTERN_DRAG_TYPE) || types.includes('Files');
}

/** The drop carries a tray card or files a track can take. */
export function carriesTrackMedia(dt: DataTransfer): boolean {
  if (dt.getData(MEDIA_SOURCE_DRAG_TYPE) || dt.getData(MAPPING_LAYER_DRAG_TYPE) || dt.getData(PATTERN_DRAG_TYPE)) return true;
  return Array.from(dt.files ?? []).some((f) => isTrackMediaFile(f) || isLyricFile(f));
}

function stem(name: string): string {
  return name.replace(/\.[a-z0-9]{1,5}$/i, '') || name;
}

/** The block on a row under show time `t`, if any. */
export function blockUnder(trackId: string, t: number): string | null {
  const track = get(showTimeline).layerTracks.find((tr) => tr.id === trackId);
  const clip = track?.clips.find((c) => t >= c.startTime && t < clipEnd(c));
  return clip?.id ?? null;
}

/** Put media on a row at `at`; after the last block when there is no room
 *  there. */
export function placeClipMedia(trackId: string | null, media: ShowClipMedia, at: number): { trackId: string; clipId: string | null } | null {
  const id = trackId;
  if (!id) {
    const rows = get(showTimeline).layerTracks.length;
    showToast(rows
      ? `Drop ${stem(media.name)} on a piece's row: each row is a mapping layer.`
      : 'Add a layer in Mapping first: each mapping layer gets a row here.', 'info');
    return null;
  }
  let clipId = showTimeline.addLayerClip(id, media, at);
  if (!clipId) {
    const track = get(showTimeline).layerTracks.find((t) => t.id === id);
    const end = track?.clips.length ? Math.max(...track.clips.map(clipEnd)) : 0;
    clipId = showTimeline.addLayerClip(id, media, end);
    if (clipId) showToast('No room there: the block went after the last one on the row.', 'info');
  }
  focusedTrackId.set(id);
  return { trackId: id, clipId };
}

/**
 * Handle a drop of tray cards or files. Several files go one after another
 * on the same track. Resolves when every file is placed.
 */
export async function dropTrackMedia(dt: DataTransfer, trackId: string | null, at: number, opts: { pointerAt?: number } = {}): Promise<void> {
  const pattern = readPatternDrag(dt);
  if (pattern) {
    const clipId = placePatternBlock(pattern.layerId, pattern.patternId, at, trackId);
    if (clipId) showTimeline.selectLayerClips([clipId]);
    return;
  }
  const layerId = dt.getData(MAPPING_LAYER_DRAG_TYPE);
  if (layerId) {
    dropMappingLayer(layerId, trackId, at);
    return;
  }
  const raw = dt.getData(MEDIA_SOURCE_DRAG_TYPE);
  if (raw) {
    let media: ShowClipMedia | null;
    try { media = clipMediaFromTrayPayload(JSON.parse(raw)); } catch { media = null; }
    if (!media) {
      showToast('That card cannot go on a track. Use a video, an image, a shader or a sketch.', 'warning');
      return;
    }
    // Dropped on a block: the card replaces that block's media.
    const hit = trackId ? blockUnder(trackId, opts.pointerAt ?? at) : null;
    if (hit) {
      if (showTimeline.replaceLayerClipMedia(hit, withShaderDefaults(media))) showTimeline.selectLayerClips([hit]);
      return;
    }
    placeClipMedia(trackId, media, at);
    return;
  }
  // Read the list now: the DataTransfer empties once the drop event ends.
  const all = Array.from(dt.files ?? []);
  // A lyric file (.lrc .srt .vtt .txt) on a Text layer's row: a text block per line.
  const lyrics = all.find((f) => isLyricFile(f) && !isTrackMediaFile(f));
  if (lyrics) {
    await dropLyricFile(lyrics, trackId, at);
    return;
  }
  const files = all.filter((f) => isTrackMediaFile(f));
  let target = trackId;
  let cursor = at;
  for (const file of files) {
    try {
      const media = await clipMediaFromFile(file);
      const placed = placeClipMedia(target, media, cursor);
      if (!placed) continue;
      target = placed.trackId;
      const clip = placed.clipId ? showTimeline.findLayerClip(placed.clipId)?.clip : null;
      if (clip) cursor = clipEnd(clip);
    } catch (err) {
      showToast(`${file.name}: ${err instanceof Error ? err.message : String(err)}`, 'warning');
    }
  }
}

/**
 * A Map layer dropped on the Timeline: a block of the layer's own content on
 * its own row (made when it has none) at `at`. A row plays one layer, so a
 * drop on another row still goes on the layer's own.
 */
export function dropMappingLayer(layerId: string, trackId: string | null, at: number): { trackId: string; clipId: string | null } | null {
  const layer = (get(project)?.layers ?? []).find((l) => l.id === layerId);
  if (!layer) return null;
  const tracks = get(showTimeline).layerTracks;
  // On one of its own rows (the piece's, or a layer added on it): that row.
  const onOwn = trackId ? tracks.find((t) => t.id === trackId && t.layerId === layer.id) : undefined;
  const own = onOwn ?? tracks.find((t) => t.layerId === layer.id && !t.subRow);
  const rowId = own?.id ?? showTimeline.addLayerTrack(layer);
  if (trackId && trackId !== rowId) showToast(`${layer.name} went on its own row: each row plays one layer.`, 'info');
  return placeClipMedia(rowId, { kind: 'layer', name: layer.name, src: '' }, at);
}
