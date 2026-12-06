/**
 * ⌘P presets, ⌘B sequencer (Beat), ⌘K keyframes: the tray shortcuts the
 * old bottom dock registered, kept when the dock went (W2-2). Skipped while
 * a text field has focus.
 */
export type TrayShortcut = 'presets' | 'sequencer' | 'keyframes';

export function trayShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'> & { target: EventTarget | null }): TrayShortcut | null {
  const tag = (e.target as { tagName?: string } | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return null;
  if (!(e.metaKey || e.ctrlKey)) return null;
  const k = e.key.toLowerCase();
  return k === 'p' ? 'presets' : k === 'b' ? 'sequencer' : k === 'k' ? 'keyframes' : null;
}
