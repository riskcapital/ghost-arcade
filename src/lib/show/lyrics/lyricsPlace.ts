/**
 * Putting lyrics on the Timeline: a lyric file (or lyrics found online)
 * becomes text clips on a Text layer's row, timed against the song.
 */
import { get } from 'svelte/store';
import { showTimeline } from '../../stores/showTimeline';
import { project } from '../../stores/layers';
import { showToast } from '../../stores/errorToast';
import { lyricClips, parseLyricsFile, parsePlainLyrics, type LyricLine } from './lyricsImport';

export const LYRIC_FILE = /\.(lrc|srt|vtt|txt)$/i;
export const isLyricFile = (f: { name?: string }) => LYRIC_FILE.test(f.name ?? '');

/** The song the lyrics belong to: the first audio track on the Timeline (its start and in-point). */
export function songOnTimeline(): { startTime: number; offset: number; duration: number; name: string } | null {
  const tracks = get(showTimeline).audioTracks ?? [];
  if (!tracks.length) return null;
  const song = [...tracks].sort((a, b) => a.startTime - b.startTime)[0];
  return { startTime: song.startTime, offset: song.offset ?? 0, duration: song.sourceDuration || song.duration, name: song.name };
}

/** True when the row drives a Text layer. */
export function isTextRow(trackId: string | null): boolean {
  if (!trackId) return false;
  const track = get(showTimeline).layerTracks.find((t) => t.id === trackId);
  const layer = track ? get(project).layers.find((l) => l.id === track.layerId) : null;
  return layer?.type === 'text';
}

/** Lines in song time to clips on the row, shifted to where the song sits on the Timeline. */
export function placeLyricLines(trackId: string, lines: LyricLine[], label: string): number {
  if (!lines.length) {
    showToast(`${label}: no lyric lines found.`, 'warning');
    return 0;
  }
  const song = songOnTimeline();
  const shift = song ? song.startTime - song.offset : 0;
  const shifted = lines.map((l) => ({
    ...l,
    start: l.start + shift,
    end: l.end + shift,
    words: l.words?.map((w) => ({ ...w, start: w.start + shift, end: w.end + shift })),
  })).filter((l) => l.end > 0);
  const ids = showTimeline.placeTextClips(trackId, lyricClips(shifted, { spreadUntimed: true }));
  if (ids.length) {
    const timed = lines.some((l) => l.words?.length);
    showToast(`${ids.length} lyric lines placed${timed ? ' with word timing' : ''}.`, 'info');
  }
  return ids.length;
}

/** A lyric file dropped on a row. Plain text is spread over the song (or from `at`). */
export async function dropLyricFile(file: File, trackId: string | null, at: number): Promise<void> {
  if (!trackId || !isTextRow(trackId)) {
    showToast('Drop lyrics on a Text layer\'s row: add a Text layer in Mapping, it gets a row here.', 'info');
    return;
  }
  const text = await file.text();
  const song = songOnTimeline();
  let lines: LyricLine[];
  if (/\.txt$/i.test(file.name) && !/^\s*\[\d{1,3}:\d/m.test(text) && !/-->/.test(text)) {
    // Untimed: spread over the song from the drop point (song time).
    const songStart = song ? at - (song.startTime - song.offset) : at;
    const length = song ? Math.max(10, song.duration - songStart) : 180;
    lines = parsePlainLyrics(text, songStart, length);
  } else {
    lines = parseLyricsFile(file.name, text);
  }
  placeLyricLines(trackId, lines, file.name);
}
