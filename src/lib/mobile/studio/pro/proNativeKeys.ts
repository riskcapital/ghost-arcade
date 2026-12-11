/**
 * The ⌘ shortcuts handed to iPadOS (ProKeyCommands.swift), so holding ⌘ shows the system's own list
 * (and iPadOS 26's menu bar has them). Only ⌘ keys go native: a plain key there would be taken from
 * the web layer even where it means something else (an arrow on a slider). A press comes back as the
 * same key press, so the web handlers below stay the only place a shortcut is acted on.
 */
import { proCommand, type ProKeyLayer, type ProView } from './proKeyboard';

export type NativeKey = { group: string; title: string; key: string; shift?: boolean; alt?: boolean };

const WORKSPACE: (NativeKey & { only?: ProView[] })[] = [
  { group: 'Edit', title: 'Undo', key: 'z' },
  { group: 'Edit', title: 'Redo', key: 'z', shift: true },
  { group: 'Edit', title: 'Duplicate Surface', key: 'd', only: ['map'] },
  { group: 'Workspace', title: 'Map', key: '1' },
  { group: 'Workspace', title: 'Play', key: '2' },
  { group: 'Workspace', title: 'Show', key: '3' },
  { group: 'Workspace', title: 'Library', key: 'l' },
  { group: 'Workspace', title: 'All Keyboard and Pencil Shortcuts', key: '/' },
];

/** Paint's own ⌘ keys (ProPaint handles them). */
export const PAINT_KEYS: NativeKey[] = [
  { group: 'Paint', title: 'Undo', key: 'z' },
  { group: 'Paint', title: 'Redo', key: 'z', shift: true },
];

/** The ⌘ shortcuts that do something right now. */
export function nativeKeysFor(view: ProView, layer: ProKeyLayer): NativeKey[] {
  if (layer.paint) return PAINT_KEYS;
  // The show sheet handles its own keys; nothing to list.
  if (layer.opening) return [];
  return WORKSPACE.filter((k) => (!k.only || k.only.includes(view)) && !!proCommand({ key: k.key, metaKey: true, shiftKey: !!k.shift, altKey: !!k.alt, target: 'other' }, view))
    .map(({ only: _only, ...k }) => k);
}

/** The keydown a native press stands for (dispatched where a real one would land). */
export function nativeKeyEvent(d: { key?: unknown; shift?: unknown; alt?: unknown }): KeyboardEventInit | null {
  if (typeof d.key !== 'string' || !d.key || d.key.length > 12) return null;
  const shift = d.shift === true;
  return { key: d.key, metaKey: true, shiftKey: shift, altKey: d.alt === true, bubbles: true, cancelable: true };
}
