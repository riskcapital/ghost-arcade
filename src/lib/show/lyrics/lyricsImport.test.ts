import { describe, expect, it } from 'vitest';
import { lyricClips, parseLrc, parseLyricsFile, parsePlainLyrics, parseSubtitles, spreadWords } from './lyricsImport';

describe('lyrics import', () => {
  it('reads line-timed LRC, repeated tags and the offset header', () => {
    const lines = parseLrc('[ti:Song]\n[offset:+500]\n[00:12.00]First line\n[00:15.50][01:02.25]Chorus line\n[00:18.000]Third');
    expect(lines.map((l) => [l.start, l.text])).toEqual([[11.5, 'First line'], [15, 'Chorus line'], [17.5, 'Third'], [61.75, 'Chorus line']]);
    expect(lines[0].end).toBe(15);
    expect(lines[1].end).toBe(17.5);
  });

  it('reads word-timed (enhanced) LRC', () => {
    const [line] = parseLrc('[00:10.00]<00:10.00> Hello <00:10.60> bright <00:11.20> world');
    expect(line.text).toBe('Hello bright world');
    expect(line.words?.map((w) => [w.text, w.start, w.end])).toEqual([['Hello', 10, 10.6], ['bright', 10.6, 11.2], ['world', 11.2, 11.7]]);
  });

  it('reads SRT and VTT cues, keeping their own ends and dropping markup', () => {
    const srt = parseSubtitles('1\n00:00:01,000 --> 00:00:03,500\n<i>Hello</i> there\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond\n');
    expect(srt).toEqual([{ start: 1, end: 3.5, text: 'Hello there' }, { start: 4, end: 6, text: 'Second' }]);
    const vtt = parseLyricsFile('a.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.500\nOne\n');
    expect(vtt[0]).toMatchObject({ start: 1, end: 2.5, text: 'One' });
  });

  it('spreads plain lyrics, and untimed words across their line', () => {
    const lines = parsePlainLyrics('one\n\ntwo\nthree', 10, 30);
    expect(lines.map((l) => [l.start, l.end])).toEqual([[10, 20], [20, 30], [30, 40]]);
    const words = spreadWords({ start: 0, end: 10, text: 'a bb' });
    expect(words[0].start).toBe(0);
    expect(words[1].end).toBeCloseTo(8.5);
    expect(words[1].end - words[1].start).toBeGreaterThan(words[0].end - words[0].start);
  });

  it('makes one text clip per line, word times relative to the clip, never overlapping', () => {
    const clips = lyricClips(parseLrc('[00:10.00]<00:10.00> Hi <00:10.50> there\n[00:10.20]Next'));
    expect(clips).toHaveLength(2);
    expect(clips[0].startTime).toBeCloseTo(9.75);
    expect(clips[0].media.kind).toBe('text');
    expect(clips[0].media.words?.[0].start).toBeCloseTo(0.25);
    expect(clips[1].startTime).toBeGreaterThanOrEqual(clips[0].startTime + clips[0].duration - 1e-9);
  });
});

import { pickRecord, songQuery } from './lyricsLookup';

describe('lyrics lookup helpers', () => {
  it('reads artist and title from a song file name', () => {
    expect(songQuery('Daft Punk - Digital Love (Official Audio).mp3')).toEqual({ artist: 'Daft Punk', title: 'Digital Love' });
    expect(songQuery('my_song.wav')).toEqual({ artist: '', title: 'my song' });
  });
  it('prefers timed lyrics of the same length', () => {
    const r = pickRecord([
      { duration: 240, plainLyrics: 'a' },
      { duration: 301, syncedLyrics: '[00:01.00]x' },
      { duration: 200, syncedLyrics: '[00:01.00]y' },
    ], 199);
    expect(r?.syncedLyrics).toBe('[00:01.00]y');
  });
});
