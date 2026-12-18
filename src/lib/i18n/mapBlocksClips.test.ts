import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UI_LANGUAGES } from './index';

/** Every language pack covers the text of Map Blocks VJ clips (the clip
 *  inspector, the library hint and Send to VJ deck). */
const DIR = join(process.cwd(), 'src', 'lib', 'i18n');
const source = new Set<string>(JSON.parse(readFileSync(join(DIR, 'source.json'), 'utf8')));
const STRINGS = [
  'Look', 'Openings', 'Custom', 'My presets', 'Built-in looks', 'Transparent', 'Black', 'Glow', 'Motion', 'Behavior', 'Playback',
  'Ping-pong', 'Loop', 'Once', 'Manual', 'Speed', 'Progress', 'Symmetry', 'Depth', 'Density', 'Extrude', 'Bevel', 'Finish',
  'Material', 'Surface tint', 'Key light', 'Exposure', 'Bloom', 'Music motion', 'Follow the music', 'Amount',
  'Plaster', 'Limestone', 'Concrete', 'Alabaster', 'Brick', 'Obsidian', 'Chrome', 'Brass', 'Copper', 'Dichroic', 'Mercury', 'Frosted glass',
  'Map Blocks', 'BLK', 'Send to VJ deck',
  'Add this wall to the VJ deck as a clip with its own copy of the geometry and look',
  'Click to add to the VJ deck, or drag onto a cell. Each clip keeps its own copy of the wall.',
  'Map Blocks needs the Apparition engine, which this build does not include. The clip is kept.',
  'Sent to VJ deck A, layer {0}, column {1}.',
  'Sent to VJ deck B, layer {0}, column {1}.',
  'The VJ deck has no room for another clip.',
];

describe('Map Blocks VJ clip text', () => {
  it('is in source.json', () => {
    expect(STRINGS.filter((s) => !source.has(s))).toEqual([]);
  });
  for (const { code } of UI_LANGUAGES.filter((l) => l.code !== 'en')) {
    it(`is translated in ${code}`, () => {
      const pack = JSON.parse(readFileSync(join(DIR, 'locales', `${code}.json`), 'utf8')) as Record<string, string>;
      expect(STRINGS.filter((s) => !pack[s])).toEqual([]);
    });
  }
});
