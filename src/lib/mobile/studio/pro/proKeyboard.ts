/**
 * Hardware keyboard for the iPad pro workspace.
 *
 * The workspace listens to every key and asks this module what it means, so the map is kept free
 * of DOM and component state and is unit tested. The same table feeds the shortcut sheet (hold
 * Command), so what the sheet lists is what the keys do.
 */

export type ProView = 'map' | 'play' | 'library' | 'show';

/** What had focus when the key was pressed. */
export type ProKeyTarget =
  /** A typing field: keys belong to the text. */
  | 'text'
  /** A control that uses arrow keys itself (slider, menu). */
  | 'adjust'
  /** Anything else: a button, the canvas, a panel, the page. */
  | 'other';

export type ProKeyPress = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  /** Held down long enough to repeat. */
  repeat?: boolean;
  target: ProKeyTarget;
};

export type ProCommand =
  | { kind: 'hold' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'delete' }
  | { kind: 'duplicate' }
  /** Move the selected point, or the selected surfaces, by output pixels (y down). */
  | { kind: 'nudge'; dx: number; dy: number }
  /** Select the next or previous surface. */
  | { kind: 'cycle'; step: 1 | -1 }
  | { kind: 'view'; view: ProView }
  | { kind: 'blackout' }
  | { kind: 'testGrid' }
  | { kind: 'snap' }
  | { kind: 'grid' }
  | { kind: 'escape' }
  | { kind: 'shortcuts' }
  /** Show: run the next step (as the desktop's Enter). */
  | { kind: 'go' };

/** Output pixels one arrow press moves: plain 1, Shift 10, Option 0.1. */
export function nudgeStep(shift = false, alt = false): number {
  return shift ? 10 : alt ? 0.1 : 1;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** What a key press means in the workspace, or null when it is not a workspace shortcut. */
export function proCommand(k: ProKeyPress, view: ProView): ProCommand | null {
  const command = k.metaKey || k.ctrlKey;
  const key = k.key.length === 1 ? k.key.toLowerCase() : k.key;
  if (key === 'Escape') return { kind: 'escape' };
  // A text field keeps its own keys, Undo included.
  if (k.target === 'text') return null;

  if (command) {
    if (k.altKey) return null;
    if (key === 'z') return k.repeat ? null : { kind: k.shiftKey ? 'redo' : 'undo' };
    if (k.shiftKey) return null;
    if (key === 'd') return view === 'map' && !k.repeat ? { kind: 'duplicate' } : null;
    if (key === '1') return { kind: 'view', view: 'map' };
    if (key === '2') return { kind: 'view', view: 'play' };
    if (key === '3') return { kind: 'view', view: 'show' };
    if (key === 'l') return { kind: 'view', view: view === 'library' ? 'map' : 'library' };
    if (key === '/') return { kind: 'shortcuts' };
    return null;
  }

  const arrow = ARROWS[k.key];
  if (arrow) {
    if (view !== 'map' || k.target === 'adjust') return null;
    const step = nudgeStep(k.shiftKey, k.altKey);
    return { kind: 'nudge', dx: arrow[0] * step, dy: arrow[1] * step };
  }
  if (k.altKey) return null;
  if (k.repeat) return null;
  if (key === 'Tab') return view === 'map' ? { kind: 'cycle', step: k.shiftKey ? -1 : 1 } : null;
  if (key === '?') return { kind: 'shortcuts' };
  if (k.shiftKey) return null;
  if (key === 'Enter') return view === 'show' ? { kind: 'go' } : null;
  if (key === ' ' || k.key === 'Spacebar') return k.target === 'adjust' ? null : { kind: 'hold' };
  if (key === 'Delete' || key === 'Backspace') return view === 'map' ? { kind: 'delete' } : null;
  if (key === 'b') return { kind: 'blackout' };
  if (view === 'map') {
    if (key === 't') return { kind: 'testGrid' };
    if (key === 'n') return { kind: 'snap' };
    if (key === 'g') return { kind: 'grid' };
  }
  return null;
}

/** One line of the shortcut sheet. `keys` uses the symbols printed on Apple keyboards. */
export type ShortcutLine = { keys: string; action: string; press: Omit<ProKeyPress, 'target'>; view: ProView };

/** The shortcut sheet, by group, in the order it is shown. Every line is checked against proCommand. */
export const PRO_SHORTCUTS: { group: string; lines: ShortcutLine[] }[] = [
  {
    group: 'Everywhere',
    lines: [
      { keys: 'Space', action: 'Hold or resume the output', press: { key: ' ' }, view: 'map' },
      { keys: 'B', action: 'Blackout', press: { key: 'b' }, view: 'map' },
      { keys: '⌘Z', action: 'Undo', press: { key: 'z', metaKey: true }, view: 'map' },
      { keys: '⇧⌘Z', action: 'Redo', press: { key: 'z', metaKey: true, shiftKey: true }, view: 'map' },
      { keys: '⌘1  ⌘2  ⌘3', action: 'Map, Play, Show', press: { key: '2', metaKey: true }, view: 'map' },
      { keys: '⌘L', action: 'Library', press: { key: 'l', metaKey: true }, view: 'map' },
      { keys: '?  ⌘/', action: 'This list', press: { key: '/', metaKey: true }, view: 'map' },
    ],
  },
  {
    group: 'Show',
    lines: [{ keys: 'Enter', action: 'GO: the next cue or section', press: { key: 'Enter' }, view: 'show' }],
  },
  {
    group: 'Map',
    lines: [
      { keys: '← ↑ → ↓', action: 'Move the point or surface 1 px', press: { key: 'ArrowLeft' }, view: 'map' },
      { keys: '⇧ + arrows', action: 'Move 10 px', press: { key: 'ArrowUp', shiftKey: true }, view: 'map' },
      { keys: '⌥ + arrows', action: 'Move 0.1 px', press: { key: 'ArrowDown', altKey: true }, view: 'map' },
      { keys: 'Tab  ⇧Tab', action: 'Next or previous surface', press: { key: 'Tab' }, view: 'map' },
      { keys: '⌘D', action: 'Duplicate the surface', press: { key: 'd', metaKey: true }, view: 'map' },
      { keys: 'Delete', action: 'Delete the surface', press: { key: 'Backspace' }, view: 'map' },
      { keys: 'N  G  T', action: 'Snap, grid, test grid', press: { key: 'n' }, view: 'map' },
      { keys: 'Esc', action: 'Close menus, select one surface', press: { key: 'Escape' }, view: 'map' },
    ],
  },
];

/** What is open over (or in place of) the iPad's own map when a key is pressed. */
export type ProKeyLayer = {
  /** The Paint studio, full screen: it handles its own keys (⌘Z, B, [ ], Delete…). */
  paint?: boolean;
  /** The show-opening sheet: it handles its own keys. */
  opening?: boolean;
  /** Editing the desktop's mapping: edits go to the desktop, never to the iPad surfaces behind it. */
  deskMap?: boolean;
};

/**
 * Who a workspace command belongs to: `pass` leaves the key alone for whatever is open over the
 * workspace, `desk` sends it to the desktop editor, `workspace` runs it here.
 */
export function keyOwner(layer: ProKeyLayer, command: ProCommand): 'pass' | 'desk' | 'workspace' {
  if (layer.paint || layer.opening) return 'pass';
  if (layer.deskMap && ['undo', 'redo', 'delete', 'duplicate', 'nudge', 'cycle'].includes(command.kind)) return 'desk';
  return 'workspace';
}
