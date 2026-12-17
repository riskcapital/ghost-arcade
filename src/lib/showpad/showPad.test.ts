import { describe, expect, it } from 'vitest';
import { clampToPad, defaultShowPad, freeSpot, normalizeShowPad, overlaps, validPadPath, valueAlong } from './showPad';
import { validateControlPath } from '../control/controlPaths';

describe('Show Pad layouts', () => {
  it('the gig cockpit is a full, valid layout with no overlaps, bound to real control paths', () => {
    const pad = defaultShowPad();
    const again = normalizeShowPad(pad);
    expect(again.problems).toEqual([]);
    expect(again.layout.items.length).toBe(pad.items.length);
    for (const a of pad.items) for (const b of pad.items) if (a !== b) expect(overlaps(a, b)).toBe(false);
    for (const it of pad.items) {
      const paths = 'path' in it ? [it.path] : 'pathX' in it ? [it.pathX, it.pathY] : [];
      for (const p of paths) expect(validateControlPath(p).valid, p).toBe(true);
    }
  });

  it('an agent’s layout is made safe and told what was dropped', () => {
    const { layout, problems } = normalizeShowPad({
      name: '  Tonight  ', columns: 99, rows: 1,
      items: [
        { kind: 'button', x: 0, y: 0, label: 'Go', path: 'show:go' },
        { kind: 'button', x: 0, y: 0, label: 'Clash', path: 'show:back' },
        { kind: 'fader', x: 3, y: 0, path: 'javascript:alert(1) <b>' },
        { kind: 'meter', x: 5, y: 0, signal: 'onset:kick' },
        { kind: 'meter', x: 6, y: 0, signal: 'http://x' },
        { kind: 'nope' },
        { kind: 'xy', x: 8, y: 0, w: 99, h: 99, pathX: 'studio:band.echo-send', pathY: 'studio:band.verb-send' },
      ],
    });
    expect(layout.name).toBe('Tonight');
    expect(layout.columns).toBe(16);
    expect(layout.rows).toBe(2);
    expect(layout.items.map((i) => i.label || i.kind)).toEqual(['Go', 'meter', 'xy']);
    expect(layout.items[2]).toMatchObject({ x: 8, w: 8, h: 2 });
    expect(problems.length).toBe(4);
    expect(problems[0]).toMatch(/overlaps Go/);
  });

  it('paths and free spots', () => {
    expect(validPadPath('studio:dubshot.1')).toBe('studio:dubshot.1');
    expect(validPadPath('vj:0:trigger:3')).toBe('vj:0:trigger:3');
    expect(validPadPath('no scope')).toBeNull();
    const pad = { columns: 2, rows: 2, items: [{ x: 0, y: 0, w: 2, h: 1 }] } as never;
    expect(freeSpot(pad, 1, 1)).toEqual({ x: 0, y: 1 });
    expect(freeSpot(pad, 2, 2)).toBeNull();
    expect(valueAlong(25, 100, false)).toBe(0.25);
    expect(valueAlong(25, 100, true)).toBe(0.75);
    expect(valueAlong(-5, 100, false)).toBe(0);
  });

  it('an item dragged past an edge stays whole on the pad', () => {
    expect(clampToPad(7, -2, 2, 3, 8, 4)).toEqual({ x: 6, y: 0 });
    expect(clampToPad(-1, 3, 1, 1, 8, 4)).toEqual({ x: 0, y: 3 });
  });
});
