import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS_SEARCH_INDEX, scoreEntry, searchSettings } from './searchIndex';
import { allSections, findSection } from './sections';

const root = join(process.cwd(), 'src', 'lib', 'components');

/** Every source a Settings page renders from, for the anchor check. */
function settingsSources(): string {
  const dir = join(root, 'settings', 'sections');
  return [
    readFileSync(join(root, 'SettingsPanel.svelte'), 'utf8'),
    readFileSync(join(root, 'ControllerLightsSettings.svelte'), 'utf8'),
    ...readdirSync(dir).filter((f) => f.endsWith('.svelte')).map((f) => readFileSync(join(dir, f), 'utf8')),
  ].join('\n');
}

describe('settings search index', () => {
  it('covers every section', () => {
    for (const s of allSections()) {
      expect(SETTINGS_SEARCH_INDEX.some((e) => e.section === s.id), s.id).toBe(true);
    }
  });

  it('points only at sections and anchors that exist', () => {
    const sources = settingsSources();
    for (const e of SETTINGS_SEARCH_INDEX) {
      expect(findSection(e.section), e.label).not.toBeNull();
      if (e.anchor) expect(sources, `${e.label} → ${e.anchor}`).toMatch(new RegExp(`(anchor|data-setting)="${e.anchor}"`));
    }
  });

  it('finds settings by the words people use', () => {
    const top = (q: string) => searchSettings(q)[0];
    expect(top('spout')).toMatchObject({ section: 'output:sharing', anchor: 'spout' });
    expect(top('syphon')).toMatchObject({ section: 'output:sharing' });
    expect(top('mcp')).toMatchObject({ section: 'automation:ai', anchor: 'mcp' });
    expect(top('claude')?.section).toBe('automation:ai');
    expect(top('link')).toMatchObject({ section: 'controls:sync', anchor: 'ableton-link' });
    expect(top('pjlink')).toMatchObject({ section: 'lighting:projectors' });
    expect(top('reset')).toMatchObject({ section: 'system:diagnostics', anchor: 'reset' });
    expect(top('fps')).toMatchObject({ anchor: 'frame-rate' });
    expect(top('logs')).toMatchObject({ section: 'system:diagnostics', anchor: 'logs' });
    expect(top('pixel mapping')).toMatchObject({ section: 'lighting:leds', tab: 'pixelmap' });
    expect(top('kiosk')).toMatchObject({ section: 'automation:schedule', tab: 'install' });
    expect(searchSettings('bpm').map((r) => r.section)).toContain('controls:sync');
    expect(searchSettings('keys').map((r) => r.section)).toContain('automation:ai');
  });

  it('ranks a title match above a keyword match and needs every word', () => {
    const shader = SETTINGS_SEARCH_INDEX.find((e) => e.anchor === 'shader-quality')!;
    expect(scoreEntry(shader, 'shader')).toBeGreaterThan(scoreEntry(shader, 'gpu'));
    expect(scoreEntry(shader, 'shader nonsense')).toBe(0);
    expect(searchSettings('')).toEqual([]);
    expect(searchSettings('zzzzqqq')).toEqual([]);
  });

  it('tolerates a loose spelling', () => {
    expect(searchSettings('shdr').some((r) => r.anchor === 'shader-quality')).toBe(true);
  });

  it('gives each result a breadcrumb and leaves out Kinect off macOS', () => {
    expect(searchSettings('kinect')[0]?.breadcrumb).toBe('Controls & Sync › Kinect');
    expect(searchSettings('kinect', false).some((r) => r.section === 'controls:kinect')).toBe(false);
  });
});
