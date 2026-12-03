/**
 * Timed lyrics from LRCLIB (lrclib.net, free, no key) for the song on the
 * Timeline. Asked only when the user presses Find lyrics; only the song's
 * name and length are sent.
 */
import { invoke } from '$lib/bridge';
import { parseLrc, parsePlainLyrics, type LyricLine } from './lyricsImport';

interface LrclibRecord {
  trackName?: string;
  artistName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  instrumental?: boolean;
}

const UA = 'Ghost Arcade (https://ghostarcade.live)';

/** "Artist - Title (Official Video).mp3" -> { artist, title }. */
export function songQuery(fileName: string): { artist: string; title: string } {
  const base = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ');
  const cleaned = base.replace(/\s*[([][^)\]]*(official|video|audio|lyric|remaster|hd|hq)[^)\]]*[)\]]/gi, '').trim();
  const dash = cleaned.split(/\s+[-–—]\s+/);
  if (dash.length >= 2) return { artist: dash[0].trim(), title: dash.slice(1).join(' - ').trim() };
  return { artist: '', title: cleaned };
}

async function getJson(url: string): Promise<unknown> {
  const res = await invoke<{ status: number; body: string }>('http_fetch', { method: 'GET', url, headers: { 'User-Agent': UA, 'Lrclib-Client': UA } });
  if (res.status === 404) return null;
  if (res.status < 200 || res.status >= 300) throw new Error(`lyrics lookup answered ${res.status}`);
  return JSON.parse(res.body);
}

/** The closest record: same length within 3 s when known, timed lyrics first. */
export function pickRecord(records: LrclibRecord[], duration: number | null): LrclibRecord | null {
  const usable = records.filter((r) => !r.instrumental && (r.syncedLyrics || r.plainLyrics));
  const near = duration ? usable.filter((r) => !r.duration || Math.abs(r.duration - duration) <= 3) : usable;
  const list = near.length ? near : usable;
  return list.find((r) => r.syncedLyrics) ?? list[0] ?? null;
}

export interface FoundLyrics { lines: LyricLine[]; timed: boolean; source: string }

/** Lyrics for a song file name and length (seconds), or null when none are found. */
export async function findLyrics(fileName: string, duration: number | null): Promise<FoundLyrics | null> {
  const { artist, title } = songQuery(fileName);
  if (!title) return null;
  let record: LrclibRecord | null = null;
  if (artist) {
    const params = new URLSearchParams({ artist_name: artist, track_name: title });
    if (duration) params.set('duration', String(Math.round(duration)));
    record = (await getJson(`https://lrclib.net/api/get?${params}`)) as LrclibRecord | null;
  }
  if (!record || (!record.syncedLyrics && !record.plainLyrics)) {
    const q = new URLSearchParams({ q: `${artist} ${title}`.trim() });
    const list = (await getJson(`https://lrclib.net/api/search?${q}`)) as LrclibRecord[] | null;
    record = pickRecord(Array.isArray(list) ? list : [], duration);
  }
  if (!record) return null;
  const source = [record.artistName, record.trackName].filter(Boolean).join(' - ');
  if (record.syncedLyrics) return { lines: parseLrc(record.syncedLyrics), timed: true, source };
  if (record.plainLyrics) return { lines: parsePlainLyrics(record.plainLyrics, 0, duration || 180), timed: false, source };
  return null;
}
