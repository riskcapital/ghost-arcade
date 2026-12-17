import { describe, expect, it } from 'vitest';
import { buildDemoSongs, demoLooks } from './demoSongs';
import { hasVisuals } from './clipStack';
import { readFileSync } from 'node:fs';
import { kitById } from './tone/kits';
import { toneById } from './tone/tones';
import { specterVoiceCode } from './specterVoices';
import { shaderInputs, voiceShaderByFile } from './visualScenes';
import { patternBeats } from './drumPattern';
import { TRACK_IDS, normalizeSession } from './session';
import { normalizeSections, sectionAtBar, sectionsBars } from './songs';
import { SCALES } from './studioSets';

let n = 0;
const songs = buildDemoSongs(() => `id${n++}`);

describe('demo songs', () => {
  it('is a set of ten songs, each with eight rows and an arrangement over them', () => {
    expect(songs).toHaveLength(10);
    for (const song of songs) {
      for (const track of TRACK_IDS) expect(song.session[track]).toHaveLength(8);
      expect(song.sections.length).toBeGreaterThanOrEqual(8);
      // Every row is played, and every section has something on its row.
      expect(new Set(song.sections.map((s) => s.row)).size).toBe(8);
      for (const section of song.sections) {
        expect(TRACK_IDS.some((t) => song.session[t][section.row])).toBe(true);
        expect(section.bars % 4).toBe(0);
      }
    }
  });

  it('opens with the four preview arrangements, then gives every cut its own running order and break', () => {
    const previews = [
      ['Feather / Splice', 'Chorus', 'Verse', 'Drop'],
      ['Moonshine / Black River', 'Verse', 'Chorus', 'Dub'],
      ['Mountain / High Wire', 'Verse', 'Chorus'],
      ['Birdyzeena / After Rain', 'Verse', 'Chorus'],
    ];
    previews.forEach(([name, ...opening], i) => {
      expect(songs[i].name).toBe(name);
      expect(songs[i].sections.slice(0, opening.length).map(s => s.name)).toEqual(opening);
    });
    expect(new Set(songs.map(s => s.sections.map(section => section.row).join())).size).toBe(10);
    for (const song of songs) {
      const row = song.sections.find(s => s.name === 'Break')!.row;
      const handoff = Array.from({ length: 8 }, (_, bar) =>
        [song.session.lead[row], song.session.chords[row]].filter(c =>
          c?.kind === 'notes' && c.notes.some(n => Math.floor(n.beat / 4) === bar)
        ).length);
      expect(handoff, song.name).toEqual(Array(8).fill(1));
      for (const track of TRACK_IDS) for (const clip of song.session[track]) {
        if (clip?.kind === 'notes') expect(toneById(clip.tone), clip.tone).toBeDefined();
        if (clip?.kind === 'beat') expect(kitById(clip.kit), clip.kit).toBeDefined();
      }
    }
  });

  it('keeps every part of a song in its key', () => {
    for (const song of songs) {
      const scale = new Set(SCALES[song.key.scale].steps.map((s) => (s + song.key.root) % 12));
      for (const track of ['bass', 'lead', 'chords'] as const) {
        for (const clip of song.session[track]) {
          if (clip?.kind !== 'notes') continue;
          expect(clip.key).toEqual(song.key);
          for (const note of clip.notes) expect(scale.has(note.note % 12), `${song.name} ${clip.name}`).toBe(true);
        }
      }
    }
  });

  it('keeps the hook at or under C5 and the bass under the chords', () => {
    for (const song of songs) {
      for (const clip of song.session.lead) if (clip?.kind === 'notes') expect(Math.max(...clip.notes.map((x) => x.note))).toBeLessThanOrEqual(72);
      for (const clip of song.session.bass) if (clip?.kind === 'notes') expect(Math.max(...clip.notes.map((x) => x.note))).toBeLessThan(60);
    }
  });

  it('builds the song up: no drums in the break, the hook only from the bridge on, drums whose length divides the bar count', () => {
    for (const song of songs) {
      const row = (name: string) => song.sections.find((s) => s.name === name)!.row;
      expect(song.session.beats[row('Break')]).toBeNull();
      expect(song.session.lead[row('Intro')]).toBeNull();
      expect(song.session.lead[row('Verse')]).toBeNull();
      expect(song.session.lead[row('Chorus')]).not.toBeNull();
      expect(song.session.bass[row('Intro')]).toBeNull();
      for (const section of song.sections) {
        const beat = song.session.beats[section.row];
        if (beat?.kind === 'beat') expect((section.bars * 4) % patternBeats(beat.pattern)).toBe(0);
      }
    }
  });

  it('survives a save and load', () => {
    for (const song of songs) {
      expect(normalizeSession(JSON.parse(JSON.stringify(song.session)))).toEqual(song.session);
      expect(normalizeSections(JSON.parse(JSON.stringify(song.sections)))).toEqual(song.sections);
    }
  });
});

describe("the demo set's pictures", () => {
  it('uses only shaders the library has, and no song shares one with another', () => {
    const looks = demoLooks();
    for (const file of looks) expect(voiceShaderByFile(file), file).toBeDefined();
    expect(new Set(looks).size).toBe(looks.length);
  });

  it('ships every cue, with a playable accent, a visible base and at most one 3D scene per row', () => {
    const seen = new Set<string>();
    let scenes = 0;
    for (const song of songs) {
      for (let row = 0; row < 8; row++) {
        const items = TRACK_IDS.flatMap(t => song.session[t][row]?.stack?.items ?? []);
        expect(items.filter(i => i.voice?.auto && i.voice.follow === 'played')).toHaveLength(1);
        expect(items.some(i => i.voice?.file.startsWith('VX-') && !i.voice.auto && !i.voice.clear)).toBe(true);
        expect(items.length).toBeLessThanOrEqual(3);
        expect(items.filter(i => i.voice?.bind).length).toBeLessThanOrEqual(1);
        for (const item of items) {
          const file = item.voice!.file;
          seen.add(file);
          const spec = specterVoiceCode(file);
          const code = spec ?? readFileSync('public/ISF/' + file, 'utf8');
          const inputs = shaderInputs(code);
          if (spec) {
            scenes++;
            expect(item.voice?.bind?.hits).toBeTruthy();
            expect(item.voice?.bind?.swell).toBeTruthy();
            if (inputs.some(i => i.NAME === 'look')) expect(item.params.look, file).toBeGreaterThan(0);
          }
          for (const [key, value] of Object.entries(item.params)) {
            const input = inputs.find(i => i.NAME === key);
            expect(input, file + '/' + key).toBeDefined();
            if (input?.VALUES) expect(input.VALUES).toContain(value);
            if (input?.MIN !== undefined) expect(value).toBeGreaterThanOrEqual(input.MIN);
            if (input?.MAX !== undefined) expect(value).toBeLessThanOrEqual(input.MAX);
          }
        }
      }
    }
    expect(scenes).toBe(24);
    expect(seen).toEqual(new Set(demoLooks()));
  });

  it('gives every section of every song a look of its own', () => {
    for (const song of songs) {
      const seen: string[] = [];
      for (let row = 0; row < 8; row++) {
        const files = TRACK_IDS.flatMap((t) => { const stack = song.session[t][row]?.stack; return hasVisuals(stack) ? stack.items.map((i) => i.voice?.file ?? '') : []; });
        expect(files.length, `${song.name} row ${row + 1}`).toBeGreaterThan(0);
        seen.push(files.sort().join('+'));
      }
      expect(new Set(seen).size, song.name).toBe(8);
    }
  });
});

describe('arrangement', () => {
  const sections = [{ name: 'A', row: 0, bars: 8 }, { name: 'B', row: 1, bars: 16 }];
  it('finds the section a bar falls in', () => {
    expect(sectionsBars(sections)).toBe(24);
    expect(sectionAtBar(sections, 0)).toEqual({ index: 0, start: 0 });
    expect(sectionAtBar(sections, 8)).toEqual({ index: 1, start: 8 });
    expect(sectionAtBar(sections, 24)).toBeNull();
  });
});
