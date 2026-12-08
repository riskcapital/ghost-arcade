import { describe, expect, it } from 'vitest';
import { PRO_SHORTCUTS, keyOwner, nudgeStep, proCommand, type ProKeyPress } from './proKeyboard';

const press = (key: string, extra: Partial<ProKeyPress> = {}): ProKeyPress => ({ key, target: 'other', ...extra });

describe('pro keyboard', () => {
  it('Space holds and resumes the output, but not on a slider', () => {
    expect(proCommand(press(' '), 'map')).toEqual({ kind: 'hold' });
    expect(proCommand(press(' '), 'play')).toEqual({ kind: 'hold' });
    expect(proCommand(press(' ', { target: 'adjust' }), 'map')).toBeNull();
    expect(proCommand(press(' ', { repeat: true }), 'map')).toBeNull();
  });

  it('Command-Z undoes and Shift-Command-Z redoes, with Control too', () => {
    expect(proCommand(press('z', { metaKey: true }), 'map')).toEqual({ kind: 'undo' });
    expect(proCommand(press('Z', { metaKey: true, shiftKey: true }), 'map')).toEqual({ kind: 'redo' });
    expect(proCommand(press('z', { ctrlKey: true }), 'play')).toEqual({ kind: 'undo' });
  });

  it('leaves typing fields their own keys, except Escape', () => {
    expect(proCommand(press('z', { metaKey: true, target: 'text' }), 'map')).toBeNull();
    expect(proCommand(press('Backspace', { target: 'text' }), 'map')).toBeNull();
    expect(proCommand(press('ArrowLeft', { target: 'text' }), 'map')).toBeNull();
    expect(proCommand(press('Escape', { target: 'text' }), 'map')).toEqual({ kind: 'escape' });
  });

  it('nudges by 1 px, 10 px with Shift and 0.1 px with Option, in Map only', () => {
    expect(proCommand(press('ArrowLeft'), 'map')).toEqual({ kind: 'nudge', dx: -1, dy: 0 });
    expect(proCommand(press('ArrowDown', { shiftKey: true }), 'map')).toEqual({ kind: 'nudge', dx: 0, dy: 10 });
    const fine = proCommand(press('ArrowUp', { altKey: true }), 'map');
    expect(fine).toEqual({ kind: 'nudge', dx: 0, dy: -0.1 });
    expect(proCommand(press('ArrowRight', { repeat: true }), 'map')).toEqual({ kind: 'nudge', dx: 1, dy: 0 });
    expect(proCommand(press('ArrowRight'), 'play')).toBeNull();
    expect(proCommand(press('ArrowRight', { target: 'adjust' }), 'map')).toBeNull();
    expect(nudgeStep()).toBe(1);
    expect(nudgeStep(true, true)).toBe(10);
  });

  it('Tab cycles the surfaces in Map and is left to focus moves elsewhere', () => {
    expect(proCommand(press('Tab'), 'map')).toEqual({ kind: 'cycle', step: 1 });
    expect(proCommand(press('Tab', { shiftKey: true }), 'map')).toEqual({ kind: 'cycle', step: -1 });
    expect(proCommand(press('Tab'), 'play')).toBeNull();
  });

  it('Delete and Command-D act on the selected surface in Map', () => {
    expect(proCommand(press('Backspace'), 'map')).toEqual({ kind: 'delete' });
    expect(proCommand(press('Delete'), 'map')).toEqual({ kind: 'delete' });
    expect(proCommand(press('Backspace'), 'play')).toBeNull();
    expect(proCommand(press('d', { metaKey: true }), 'map')).toEqual({ kind: 'duplicate' });
    expect(proCommand(press('d', { metaKey: true, repeat: true }), 'map')).toBeNull();
    expect(proCommand(press('d', { metaKey: true }), 'library')).toBeNull();
  });

  it('switches workspaces with Command-1, 2, 3 and toggles the library with Command-L', () => {
    expect(proCommand(press('1', { metaKey: true }), 'play')).toEqual({ kind: 'view', view: 'map' });
    expect(proCommand(press('2', { metaKey: true }), 'map')).toEqual({ kind: 'view', view: 'play' });
    expect(proCommand(press('3', { metaKey: true }), 'map')).toEqual({ kind: 'view', view: 'show' });
    expect(proCommand(press('l', { metaKey: true }), 'map')).toEqual({ kind: 'view', view: 'library' });
    expect(proCommand(press('l', { metaKey: true }), 'library')).toEqual({ kind: 'view', view: 'map' });
  });

  it('Enter is GO in Show, and nothing elsewhere', () => {
    expect(proCommand(press('Enter'), 'show')).toEqual({ kind: 'go' });
    expect(proCommand(press('Enter'), 'map')).toBeNull();
    expect(proCommand(press('Enter', { target: 'text' }), 'show')).toBeNull();
  });

  it('single letters: blackout everywhere, snap, grid and test grid in Map', () => {
    expect(proCommand(press('b'), 'play')).toEqual({ kind: 'blackout' });
    expect(proCommand(press('n'), 'map')).toEqual({ kind: 'snap' });
    expect(proCommand(press('G', { shiftKey: true }), 'map')).toBeNull(); // Shift-G is not Grid
    expect(proCommand(press('g'), 'map')).toEqual({ kind: 'grid' });
    expect(proCommand(press('t'), 'map')).toEqual({ kind: 'testGrid' });
    expect(proCommand(press('t'), 'play')).toBeNull();
    expect(proCommand(press('x'), 'map')).toBeNull();
    expect(proCommand(press('?', { shiftKey: true }), 'play')).toEqual({ kind: 'shortcuts' });
  });

  it('does not take system shortcuts it does not use', () => {
    expect(proCommand(press('c', { metaKey: true }), 'map')).toBeNull();
    expect(proCommand(press('v', { metaKey: true }), 'map')).toBeNull();
    expect(proCommand(press('Tab', { metaKey: true }), 'map')).toBeNull();
    expect(proCommand(press('z', { metaKey: true, altKey: true }), 'map')).toBeNull();
  });

  it('every line of the shortcut sheet does something', () => {
    for (const group of PRO_SHORTCUTS)
      for (const line of group.lines) expect(proCommand({ ...line.press, target: 'other' }, line.view), line.keys).not.toBeNull();
  });
});

describe('pro keyboard: what is open owns its keys', () => {
  const b = proCommand({ key: 'b', target: 'other' }, 'map')!;
  const undo = proCommand({ key: 'z', metaKey: true, target: 'other' }, 'map')!;
  const del = proCommand({ key: 'Backspace', target: 'other' }, 'map')!;
  it('Paint and the show sheet keep every key (B is Brushes there, not Blackout)', () => {
    for (const c of [b, undo, del]) {
      expect(keyOwner({ paint: true }, c)).toBe('pass');
      expect(keyOwner({ opening: true }, c)).toBe('pass');
    }
  });
  it('editing the desktop sends undo and delete there, never to the iPad surfaces behind it', () => {
    expect(keyOwner({ deskMap: true }, undo)).toBe('desk');
    expect(keyOwner({ deskMap: true }, del)).toBe('desk');
    expect(keyOwner({ deskMap: true }, proCommand({ key: 'ArrowLeft', target: 'other' }, 'map')!)).toBe('desk');
    expect(keyOwner({ deskMap: true }, b)).toBe('workspace');
  });
  it('nothing open: the workspace runs it', () => {
    expect(keyOwner({}, del)).toBe('workspace');
  });
});
