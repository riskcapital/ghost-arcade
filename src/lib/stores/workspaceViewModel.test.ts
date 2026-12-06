import { describe, expect, it } from 'vitest';
import { viewOf, workspaceForShortcut, WORKSPACE_VIEWS } from './workspaceViewModel';

const closed = { isOpen: false, doc: 'show' };

describe('workspace view', () => {
  it('derives the view from what is on screen', () => {
    expect(viewOf({ isOpen: true }, { isOpen: true, doc: 'timeline' }, true)).toBe('perform');
    expect(viewOf({ isOpen: false }, { isOpen: true, doc: 'timeline' }, true)).toBe('studio');
    expect(viewOf({ isOpen: false }, { isOpen: true, doc: 'timeline' }, false)).toBe('timeline');
    // The Show, Sequencer and Keyframes trays are the Timeline's Automation lanes' editors.
    expect(viewOf({ isOpen: false }, { isOpen: true, doc: 'show' }, false)).toBe('timeline');
    expect(viewOf({ isOpen: false }, closed, false, { sequencer: true, keyframes: false })).toBe('timeline');
    expect(viewOf({ isOpen: false }, closed, false, { sequencer: false, keyframes: true })).toBe('timeline');
    expect(viewOf({ isOpen: false }, closed, true, { sequencer: true, keyframes: false })).toBe('studio');
    expect(viewOf({ isOpen: false }, closed, false)).toBe('map');
  });

  it('Ctrl/Cmd + 1–4 pick Map, Perform, Timeline, Studio; nothing else does', () => {
    const k = (key: string, mods: Partial<KeyboardEvent> = {}) =>
      workspaceForShortcut({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
    expect(['1', '2', '3', '4'].map((key) => k(key, { metaKey: true }))).toEqual(['map', 'perform', 'timeline', 'studio']);
    expect(k('2', { ctrlKey: true })).toBe('perform');
    expect(k('2')).toBeNull(); // plain digits stay the VJ column keys
    expect(k('2', { metaKey: true, shiftKey: true })).toBeNull();
    expect(k('2', { altKey: true, ctrlKey: true })).toBeNull();
    expect(k('5', { metaKey: true })).toBeNull();
    expect(WORKSPACE_VIEWS.map((v) => v.label)).toEqual(['Map', 'Perform', 'Timeline', 'Studio']);
  });
});
