import { describe, expect, it } from 'vitest';
import { nativeKeyEvent, nativeKeysFor, PAINT_KEYS } from './proNativeKeys';
import { proCommand } from './proKeyboard';

describe('⌘ shortcuts for iPadOS', () => {
  it('lists only ⌘ keys the workspace acts on, per view', () => {
    const map = nativeKeysFor('map', {});
    expect(map.map((k) => k.title)).toContain('Duplicate Surface');
    expect(nativeKeysFor('play', {}).map((k) => k.title)).not.toContain('Duplicate Surface');
    for (const k of map) expect(proCommand({ key: k.key, metaKey: true, shiftKey: !!k.shift, target: 'other' }, 'map')).not.toBeNull();
  });
  it('Paint lists its own; the show sheet nothing', () => {
    expect(nativeKeysFor('map', { paint: true })).toBe(PAINT_KEYS);
    expect(nativeKeysFor('show', { opening: true })).toEqual([]);
  });
  it('⌘/ opens the shortcut list', () => {
    expect(proCommand({ key: '/', metaKey: true, target: 'other' }, 'show')).toEqual({ kind: 'shortcuts' });
  });
  it('a press comes back as the same keydown', () => {
    expect(nativeKeyEvent({ key: 'z', shift: true })).toMatchObject({ key: 'z', metaKey: true, shiftKey: true, altKey: false, bubbles: true });
    expect(nativeKeyEvent({ key: '' })).toBeNull();
    expect(nativeKeyEvent({})).toBeNull();
  });
});
