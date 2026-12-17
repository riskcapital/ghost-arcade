import { describe, expect, it } from 'vitest';
import { createSequenceGuard, layoutFrame, parseFromIpad, stateFrame } from './showPadMirror';
import { defaultShowPad } from './showPad';

describe('the Show Pad mirror format', () => {
  const pad = defaultShowPad();
  it('the iPad can only act on items that are on the pad, of the right kind, with values in range', () => {
    expect(parseFromIpad({ t: 'showpad.press', v: 1, n: 1, id: 'go', down: true }, pad)).toEqual({ t: 'showpad.press', v: 1, n: 1, id: 'go', down: true });
    expect(parseFromIpad({ t: 'showpad.press', v: 1, n: 2, id: 'master', down: true }, pad)).toBeNull();
    expect(parseFromIpad({ t: 'showpad.value', v: 1, n: 3, id: 'master', value: 7 }, pad)).toMatchObject({ value: 1 });
    expect(parseFromIpad({ t: 'showpad.press', v: 1, n: 4, id: 'nope', down: true }, pad)).toBeNull();
    expect(parseFromIpad({ t: 'showpad.press', v: 2, n: 5, id: 'go', down: true }, pad)).toBeNull();
    expect(parseFromIpad({ t: 'showpad.xy', v: 1, n: 6, id: 'xy', x: 0.2, y: 'a' }, pad)).toBeNull();
    expect(parseFromIpad({ t: 'showpad.section', v: 1, n: 7, id: 'sections', index: 3 }, pad)).toMatchObject({ index: 3 });
    expect(parseFromIpad({ t: 'showpad.hello', v: 1, n: 0 }, null)).toMatchObject({ t: 'showpad.hello' });
  });
  it('stale frames are dropped; state frames carry only what changed', () => {
    const g = createSequenceGuard();
    expect([g.accept(1), g.accept(1), g.accept(0), g.accept(2)]).toEqual([true, false, false, true]);
    expect((layoutFrame(pad) as { layout: { items: unknown[] } }).layout.items.length).toBe(pad.items.length);
    const a = { values: { master: 0.5 }, meters: { kick: 0.1 }, lit: ['go'] };
    expect(stateFrame(a, a)).toBeNull();
    expect(stateFrame({ ...a, values: { master: 0.6 } }, a)).toMatchObject({ state: { values: { master: 0.6 } } });
    expect(Object.keys((stateFrame({ ...a, lit: [] }, a) as { state: object }).state)).toEqual(['lit']);
  });
});
