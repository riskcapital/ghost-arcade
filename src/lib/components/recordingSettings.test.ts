import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../bridge', () => ({ isDesktopApp: false, isElectron: false, invoke: vi.fn() }));
// The settings store reads localStorage and paints the colour scheme on load.
vi.hoisted(() => {
  const store = new Map<string, string>();
  const noop = () => {};
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => store.clear(),
    },
    document: {
      documentElement: { style: { setProperty: noop, removeProperty: noop }, dataset: {}, classList: { add: noop, remove: noop, toggle: noop } },
      addEventListener: noop,
      querySelector: () => null,
    },
  });
});
import { settings } from '../stores/settings';

/**
 * Recording audio has always been on by default and the recorder and the
 * native clip audio tap both honour `recording.includeAudio`, but nothing in
 * the UI could change it. Settings > Recording carries the toggle, and the
 * audio bitrate the recorder already read (`recording.audioBitrate`) has a
 * menu under it.
 */
const section = readFileSync(join(process.cwd(), 'src', 'lib', 'components', 'settings', 'sections', 'RecordingSection.svelte'), 'utf8');

describe('recording settings', () => {
  it('shows an Include audio toggle in the Recording section', () => {
    const row = section.slice(section.indexOf('title="Include audio"'), section.indexOf('title="Audio bitrate"'));
    expect(row).toContain('<SettingsToggle');
    expect(row).toContain('checked={$settings.recording.includeAudio !== false}');
    expect(row).toContain('onchange={handleIncludeAudioChange}');
    const handler = section.slice(section.indexOf('function handleIncludeAudioChange'), section.indexOf('</script>'));
    expect(handler).toContain('settings.setIncludeAudio(checked)');
  });

  it('exposes the audio bitrate the recorder reads', () => {
    const row = section.slice(section.indexOf('title="Audio bitrate"'), section.indexOf('title="Ask where to save"'));
    expect(row).toContain('$settings.recording.audioBitrate');
    expect(row).toContain('setRecording({ audioBitrate: Number(e.currentTarget.value) })');
    for (const kbps of [128000, 192000, 256000, 320000]) expect(section).toContain(`value: ${kbps}`);
  });

  it('defaults to on and the setter turns it off and on', () => {
    expect(settings.get().recording.includeAudio).toBe(true);
    settings.setIncludeAudio(false);
    expect(settings.get().recording.includeAudio).toBe(false);
    settings.setIncludeAudio(true);
    expect(settings.get().recording.includeAudio).toBe(true);
  });

  it('keeps a chosen recording audio bitrate', () => {
    settings.update((s) => ({ ...s, recording: { ...s.recording, audioBitrate: 256000 } }));
    expect(settings.get().recording.audioBitrate).toBe(256000);
  });
});
