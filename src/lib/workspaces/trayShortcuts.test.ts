import { describe, expect, it } from 'vitest';
import { trayShortcut } from './trayShortcuts';

const key = (k: string, mods: { metaKey?: boolean; ctrlKey?: boolean } = { metaKey: true }, tagName = 'DIV') =>
  trayShortcut({ key: k, metaKey: !!mods.metaKey, ctrlKey: !!mods.ctrlKey, target: { tagName } as unknown as EventTarget });

describe('tray shortcuts (were the bottom dock\'s)', () => {
  it('Cmd/Ctrl + P, B, K open Presets, Sequencer, Keyframes', () => {
    expect(['p', 'b', 'k', 'P'].map((k) => key(k))).toEqual(['presets', 'sequencer', 'keyframes', 'presets']);
    expect(key('b', { ctrlKey: true })).toBe('sequencer');
  });
  it('needs the modifier, and leaves text fields alone', () => {
    expect(key('b', {})).toBeNull();
    expect(key('x')).toBeNull();
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) expect(key('k', { metaKey: true }, tag)).toBeNull();
  });
});
