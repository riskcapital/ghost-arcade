import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SECTION_ALIASES, SETTINGS_GROUPS, allSections, resolveSection, scopeFor, visibleGroups, findSection,
} from './sections';

const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), 'utf8');

/** Every section id any caller used before the reorganisation. */
const LEGACY_IDS = [
  'app:appearance', 'app:updates', 'app:addons',
  'output:display', 'output:ndi',
  'performance:gpu', 'performance:render-quality', 'performance:video-decoding',
  'recording',
  'integrations:midi', 'integrations:osc', 'integrations:keyboard', 'integrations:wled', 'integrations:pixelmap',
  'integrations:dmxinput', 'integrations:mediapipe', 'integrations:kinect',
  'show:timecode', 'show:schedule', 'show:startup', 'show:install', 'show:projectors',
  'ai',
];

/** The old HASH_TO_SECTION keys (Settings#performance and friends). */
const LEGACY_HASHES = [
  'general', 'output', 'performance', 'midi', 'osc', 'keyboard', 'wled', 'pixelmap', 'dmxinput', 'mediapipe',
  'kinect', 'timecode', 'schedule', 'startup', 'install', 'projectors', 'ai', 'addons',
];

describe('settings sections', () => {
  it('has six groups and unique section ids', () => {
    expect(SETTINGS_GROUPS.map((g) => g.label)).toEqual([
      'General', 'Output & Capture', 'Controls & Sync', 'Lighting & Stage', 'Automation & AI', 'App & System',
    ]);
    const ids = allSections().map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of allSections()) expect(s.id.startsWith(`${s.id.split(':')[0]}:`)).toBe(true);
  });

  it('shows Kinect on macOS only, under Controls & Sync next to Camera & Body', () => {
    const controls = visibleGroups(true).find((g) => g.id === 'controls')!.sections.map((s) => s.id);
    expect(controls.indexOf('controls:kinect')).toBe(controls.indexOf('controls:mediapipe') + 1);
    expect(allSections(false).some((s) => s.id === 'controls:kinect')).toBe(false);
    expect(resolveSection('integrations:kinect', false)).toBeNull();
    expect(resolveSection('integrations:kinect', true)?.section).toBe('controls:kinect');
  });
});

describe('resolveSection', () => {
  it('lands every legacy section id on a real section', () => {
    for (const id of LEGACY_IDS) {
      const target = resolveSection(id);
      expect(target, id).not.toBeNull();
      expect(findSection(target!.section), id).not.toBeNull();
    }
  });

  it('lands every legacy hash', () => {
    for (const h of LEGACY_HASHES) expect(resolveSection(`#${h}`), h).not.toBeNull();
  });

  it('maps the moved pages to their new homes, with tab and row', () => {
    expect(resolveSection('app:updates')).toEqual({ section: 'system:diagnostics', anchor: 'updates' });
    expect(resolveSection('app:addons')).toEqual({ section: 'system:addons' });
    expect(resolveSection('output:ndi')).toEqual({ section: 'output:sharing', anchor: 'ndi' });
    expect(resolveSection('performance:gpu')).toEqual({ section: 'system:diagnostics', anchor: 'engine-health' });
    expect(resolveSection('performance:video-decoding')).toEqual({ section: 'output:performance', anchor: 'media-health' });
    expect(resolveSection('integrations:wled')).toEqual({ section: 'lighting:leds', tab: 'wled' });
    expect(resolveSection('integrations:pixelmap')).toEqual({ section: 'lighting:leds', tab: 'pixelmap' });
    expect(resolveSection('show:timecode')?.section).toBe('controls:sync');
    expect(resolveSection('show:startup')).toEqual({ section: 'automation:schedule', tab: 'install' });
    expect(resolveSection('show:schedule')).toEqual({ section: 'automation:schedule', tab: 'schedule' });
    expect(resolveSection('ai')).toEqual({ section: 'automation:ai' });
  });

  it('passes current ids through and rejects unknown ones', () => {
    for (const s of allSections()) expect(resolveSection(s.id)).toEqual({ section: s.id });
    expect(resolveSection('nope')).toBeNull();
    expect(resolveSection('')).toBeNull();
    expect(resolveSection(null)).toBeNull();
    expect(resolveSection('  #midi ')).toEqual({ section: 'controls:midi' });
  });

  it('never aliases onto a section that does not exist', () => {
    for (const [alias, target] of Object.entries(SECTION_ALIASES)) {
      expect(findSection(target.section), alias).not.toBeNull();
    }
  });

  it('gives the automation hub the scope of its tab', () => {
    const hub = findSection('automation:schedule')!;
    expect(scopeFor(hub, 'schedule')).toBe('project');
    expect(scopeFor(hub, 'install')).toBe('machine');
  });

  it('every alias anchor exists in the settings sources', () => {
    const sources = [
      read('src/lib/components/SettingsPanel.svelte'),
      ...['DisplayOutputSection', 'VideoSharingSection', 'PerformanceSection', 'SystemSection', 'SyncTimecodeSection', 'AiMcpSection']
        .map((f) => read('src/lib/components/settings/sections', `${f}.svelte`)),
    ].join('\n');
    for (const [alias, target] of Object.entries(SECTION_ALIASES)) {
      if (target.anchor) expect(sources, alias).toMatch(new RegExp(`anchor="${target.anchor}"`));
    }
  });
});

describe('callers use the new ids', () => {
  it('sends the guided tour, add-ons and timeline to the reorganised sections', () => {
    expect(read('src/lib/addons/addonAccess.ts')).toContain("section: 'system:addons'");
    expect(read('src/lib/components/show/timeline/TimelineToolbar.svelte')).toContain("section: 'controls:sync'");
    const tour = read('src/lib/components/GuidedTour.svelte');
    expect(tour).toContain("target === 'midi-learn' ? 'controls:midi' : 'controls:sync'");
    const sync = read('src/lib/components/settings/sections/SyncTimecodeSection.svelte');
    expect(sync).toContain('tour="midi-clock"');
    expect(sync).toContain('tour="ableton-link-title"');
    expect(sync).toContain('tour="ableton-link"');
    expect(read('src/lib/components/settings/sections/MidiSection.svelte')).toContain('tour="midi-learn"');
  });

  it('keeps Ableton Link outside any MIDI-available check', () => {
    const sync = read('src/lib/components/settings/sections/SyncTimecodeSection.svelte');
    const link = sync.indexOf('title="Ableton Link"');
    const midiCheck = sync.indexOf('$midiStore.available');
    expect(link).toBeGreaterThan(-1);
    expect(midiCheck).toBeGreaterThan(link);
  });

  it('opens Settings from the macOS app menu', () => {
    expect(read('electron/main.js')).toContain("webContents.send('open-settings')");
    expect(read('electron/preload.cjs')).toMatch(/const allowed = \[[^\]]*'open-settings'/);
    expect(read('src/App.svelte')).toContain("onElectronEvent('open-settings', handleOpenSettings)");
  });

  it('has no one-click reset in the footer', () => {
    const panel = read('src/lib/components/SettingsPanel.svelte');
    const footer = panel.slice(panel.indexOf('<footer class="settings-footer">'), panel.indexOf('</footer>'));
    expect(footer).not.toContain('reset');
    expect(footer).not.toContain('Diagnostics');
  });
});
