/**
 * Lyrics for the Timeline: read the common timed-lyric files into lines,
 * and turn lines into text clips for a Text layer's row.
 *
 * Formats:
 *   .lrc          [mm:ss.xx] line            (line times)
 *   enhanced .lrc [mm:ss.xx] <mm:ss.xx> word <mm:ss.xx> word ...  (word times)
 *   .srt / .vtt   numbered cues with "00:00:01,000 --> 00:00:03,500"
 *   plain text    one line per line, spread evenly over a given length
 */
import type { LyricWord, ShowClipMedia, ShowLayerClip } from '../../types';
import { generateUUID } from '../../utils/uuid';

/** One lyric line, times in seconds from the start of the song. */
export interface LyricLine {
  start: number;
  /** When the line goes (the next line's start, or its last word's end). */
  end: number;
  text: string;
  /** Word times (song seconds), when the file has them. */
  words?: LyricWord[];
}

const TIME = /(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?/;

function seconds(m: RegExpMatchArray | null): number | null {
  if (!m) return null;
  const min = Number(m[1]);
  const sec = Number(m[2]);
  const frac = m[3] ? Number(m[3]) / 10 ** m[3].length : 0;
  return min * 60 + sec + frac;
}

/** [offset:+/-ms] in the header shifts every time (positive = earlier, per the LRC convention). */
function lrcOffset(text: string): number {
  const m = text.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im);
  return m ? -Number(m[1]) / 1000 : 0;
}

export function parseLrc(text: string): LyricLine[] {
  const offset = lrcOffset(text);
  const out: LyricLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    // A line can carry several [time] tags (a repeated chorus).
    const tags = [...raw.matchAll(/\[(\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!tags.length) continue;
    const body = raw.slice((tags[tags.length - 1].index ?? 0) + tags[tags.length - 1][0].length);
    // Enhanced LRC: <mm:ss.xx> before each word.
    const wordTags = [...body.matchAll(/<(\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?)>([^<]*)/g)];
    const plain = (wordTags.length ? wordTags.map((w) => w[2]).join('') : body).replace(/\s+/g, ' ').trim();
    for (const tag of tags) {
      const start = seconds(tag[1].match(TIME));
      if (start === null) continue;
      const line: LyricLine = { start: Math.max(0, start + offset), end: 0, text: plain };
      if (wordTags.length) {
        const words: LyricWord[] = [];
        for (let i = 0; i < wordTags.length; i++) {
          const ws = seconds(wordTags[i][1].match(TIME));
          const word = wordTags[i][2].trim();
          if (ws === null || !word) continue;
          const next = wordTags[i + 1] ? seconds(wordTags[i + 1][1].match(TIME)) : null;
          words.push({ text: word, start: Math.max(0, ws + offset), end: Math.max(0, (next ?? ws + 0.5) + offset) });
        }
        if (words.length) line.words = words;
      }
      out.push(line);
    }
  }
  return finishLines(out);
}

export function parseSubtitles(text: string): LyricLine[] {
  const out: LyricLine[] = [];
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/);
  const cue = /(\d{1,2}:)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})\s*-->\s*(\d{1,2}:)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/;
  const t = (h: string | undefined, m: string, s: string, ms: string) => (h ? Number(h.slice(0, -1)) * 3600 : 0) + Number(m) * 60 + Number(s) + Number(ms) / 10 ** ms.length;
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => cue.test(l));
    if (at < 0) continue;
    const m = lines[at].match(cue)!;
    const body = lines.slice(at + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '').replace(/\s+/g, ' ').trim();
    if (!body) continue;
    out.push({ start: t(m[1], m[2], m[3], m[4]), end: t(m[5], m[6], m[7], m[8]), text: body });
  }
  return finishLines(out, true);
}

/** Plain lyrics: one line per non-empty line, spread evenly from `start` over `length` seconds. */
export function parsePlainLyrics(text: string, start: number, length: number): LyricLine[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const step = Math.max(0.5, length / lines.length);
  return lines.map((l, i) => ({ start: start + i * step, end: start + (i + 1) * step, text: l }));
}

/** Read a lyric file by its name and text. */
export function parseLyricsFile(name: string, text: string, plainLength = 180): LyricLine[] {
  const lower = name.toLowerCase();
  if (lower.endsWith('.srt') || lower.endsWith('.vtt') || /-->/.test(text)) return parseSubtitles(text);
  if (lower.endsWith('.lrc') || /^\s*\[\d{1,3}:\d{1,2}/m.test(text)) return parseLrc(text);
  return parsePlainLyrics(text, 0, plainLength);
}

/** Sort, drop empty lines, and give each line an end: its own (cues), or the next line's start. */
function finishLines(lines: LyricLine[], keepEnds = false): LyricLine[] {
  const sorted = lines.filter((l) => l.text).sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length; i++) {
    const line = sorted[i];
    const nextStart = sorted[i + 1]?.start;
    const lastWord = line.words?.[line.words.length - 1]?.end;
    if (!keepEnds || !(line.end > line.start)) {
      line.end = nextStart ?? (lastWord !== undefined ? lastWord + 1 : line.start + 4);
    }
    if (lastWord !== undefined && nextStart === undefined) line.end = Math.max(line.end, lastWord + 0.5);
    if (nextStart !== undefined) line.end = Math.min(line.end, nextStart);
    line.end = Math.max(line.end, line.start + 0.25);
  }
  return sorted;
}

/** Lines whose words came without times: spread each line's words over the line. */
export function spreadWords(line: LyricLine): LyricWord[] {
  if (line.words?.length) return line.words;
  const words = line.text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  // Sung across 85% of the line, weighted by length so long words take longer.
  const span = (line.end - line.start) * 0.85;
  const total = words.reduce((n, w) => n + w.length + 1, 0);
  let t = line.start;
  return words.map((w) => {
    const d = (span * (w.length + 1)) / total;
    const word = { text: w, start: t, end: t + d };
    t += d;
    return word;
  });
}

export interface LyricClipOptions {
  /** Seconds the line shows before its first word, for its entrance (taken from the gap before it). */
  preRoll?: number;
  /** Fade in/out seconds. */
  fade?: number;
  /** Give lines without word times evenly spread ones, so the highlight still moves. */
  spreadUntimed?: boolean;
}

/** Text clips for a Text layer's row: one per line, word times relative to the clip. */
export function lyricClips(lines: readonly LyricLine[], opts: LyricClipOptions = {}): ShowLayerClip[] {
  const preRoll = Math.max(0, opts.preRoll ?? 0.25);
  const fade = Math.max(0, opts.fade ?? 0.12);
  const clips: ShowLayerClip[] = [];
  let prevEnd = 0;
  for (const line of lines) {
    const start = Math.max(prevEnd, line.start - preRoll, 0);
    const end = Math.max(start + 0.25, line.end);
    const words = line.words?.length ? line.words : opts.spreadUntimed ? spreadWords(line) : undefined;
    const media: ShowClipMedia = {
      kind: 'text',
      name: line.text.length > 40 ? `${line.text.slice(0, 39)}…` : line.text,
      src: '',
      text: line.text,
      ...(words?.length ? { words: words.map((w) => ({ text: w.text, start: Math.max(0, w.start - start), end: Math.max(0, w.end - start) })) } : {}),
    };
    clips.push({
      id: generateUUID(),
      startTime: start,
      duration: end - start,
      media,
      inPoint: 0,
      endBehaviour: 'hold',
      fadeIn: Math.min(fade, (end - start) / 3),
      fadeOut: Math.min(fade, (end - start) / 3),
      label: media.name,
    });
    prevEnd = end;
  }
  return clips;
}
