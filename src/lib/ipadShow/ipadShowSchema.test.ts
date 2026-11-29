import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  IPAD_SHOW_MESSAGES, formatShowTime, ipadReportText, missingFeatures, normalizeIpadManifest, normalizeIpadReport, normalizeIpadShow,
} from './ipadShowSchema';
import { sampleReport, sampleShow, samplePackage } from './sampleShow';
import { openShowPackage } from './showPackage';
import { readZipEntries, writeStoredZip } from './storedZip';

/** The desktop holds the same file: change this value on both sides together. */
const SCHEMA_SHA256 = '98b5da06368bac2227e99029745167b979aae2d452bd7d696947f79796764445';

const blob = (bytes: Uint8Array) => new Blob([bytes as BlobPart]);

describe('ipadShowSchema', () => {
  it('is the shared file, unchanged and with no imports', () => {
    const source = readFileSync(new URL('./ipadShowSchema.ts', import.meta.url));
    expect(/^\s*import\s/m.test(source.toString())).toBe(false);
    expect(createHash('sha256').update(source).digest('hex')).toBe(SCHEMA_SHA256);
  });

  it('opens the sample package and keeps everything in it', async () => {
    const opened = await openShowPackage(blob(await samplePackage()));
    expect(opened.manifest.name).toBe('Harbour Hall · Sample');
    expect(opened.show.surfaces.map((s) => s.kind)).toEqual(['quad', 'mesh', 'shape', 'quad']);
    expect(opened.show.presets).toHaveLength(3);
    expect(opened.show.programs[0].sections.map((s) => s.action)).toEqual(['through', 'hold', 'vamp', 'jump', 'through']);
    expect(opened.show.cues).toHaveLength(4);
    expect(opened.report).toHaveLength(4);
    expect(opened.show).toEqual(normalizeIpadShow(JSON.parse(JSON.stringify(sampleShow())), opened.manifest));
  });

  it('refuses a damaged file, a changed file, an unlisted file and a newer major', async () => {
    const good = await samplePackage();
    await expect(openShowPackage(blob(good.slice(0, good.length - 30)))).rejects.toThrow();
    const entries = await readZipEntries(blob(good));
    const showAt = entries.find((e) => e.name === 'show.json')!;
    const flipped = good.slice();
    flipped[showAt.offset + 5] ^= 1;
    await expect(openShowPackage(blob(flipped))).rejects.toThrow(IPAD_SHOW_MESSAGES.damaged);
    // An extra entry the manifest does not list.
    const parts = await Promise.all(entries.map(async (e) => ({ name: e.name, data: good.slice(e.offset, e.offset + e.size) })));
    await expect(openShowPackage(blob(writeStoredZip([...parts, { name: 'media/video/x.mp4', data: new Uint8Array(4) }])))).rejects.toThrow(IPAD_SHOW_MESSAGES.damaged);
    const manifest = JSON.parse(new TextDecoder().decode(parts[0].data));
    expect(() => normalizeIpadManifest({ ...manifest, version: 2 })).toThrow(IPAD_SHOW_MESSAGES.newer);
    expect(() => normalizeIpadManifest({ ...manifest, files: [...manifest.files, { path: '../etc/passwd', bytes: 1, sha256: 'a'.repeat(64) }] })).toThrow(IPAD_SHOW_MESSAGES.damaged);
    expect(() => normalizeIpadManifest({ format: 'something' })).toThrow(IPAD_SHOW_MESSAGES.notShow);
  });

  it('clamps values and drops references to things that are not there', () => {
    const manifest = normalizeIpadManifest({ format: 'ghost-arcade-show-package', version: 1, id: 'x', files: [{ path: 'show.json', bytes: 1, sha256: 'a'.repeat(64) }] });
    const show = normalizeIpadShow({
      format: 'ghost-arcade-show', version: 1, name: 'T',
      surfaces: [
        { id: 'a', name: 'A', kind: 'quad', corners: [{ x: -9, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] },
        { id: 'b', kind: 'mesh', grid: { cols: 3, rows: 3 }, points: [{ x: 0, y: 0 }] },
      ],
      media: [{ id: 'v', kind: 'video', file: 'media/video/v.mp4' }, { id: 'c', kind: 'color', rgba: [2, 0, 0, 1] }],
      presets: [{ id: 'p', states: [{ surface: 'a', content: { media: 'v' }, opacity: 7, blend: 'nonsense' }, { surface: 'zzz' }] }],
    }, manifest);
    expect(show.surfaces).toHaveLength(1);
    expect(show.surfaces[0].corners![0].x).toBe(-0.5);
    expect(show.media.map((m) => m.id)).toEqual(['c']);
    expect(show.presets[0].states).toEqual([{ surface: 'a', visible: true, z: 0, content: null, opacity: 1, blend: 'normal', fit: 'stretch' }]);
  });

  it('words the report in plain sentences', () => {
    const items = normalizeIpadReport(sampleReport());
    expect(ipadReportText(items[0])).toBe('Cam 2 (NDI) can’t come to the iPad. Floor stays dark.');
    expect(ipadReportText(items[1])).toBe('Centre: blend mode Overlay plays as Screen.');
    expect(ipadReportText({ code: 'limit.videos-at-once', subject: 'Booth', values: { count: 7, max: 4 }, where: { time: [134, 160] } }))
      .toBe('At 2:14 the show plays 7 videos at once. This iPad plays 4: Booth shows black.');
    expect(formatShowTime(3725)).toBe('1:02:05');
    expect(missingFeatures({ requires: ['core', 'output-effects'] })).toEqual(['output-effects']);
  });
});
