import { describe, expect, it } from 'vitest';
import { createInkSender, parseInkOp, type DeckInkOp } from './deckInk';
import { runDeckRemoteInk, setDeckInkHandler } from './deckRemote';

describe('pointer and pen', () => {
  it('takes only known steps with real numbers', () => {
    expect(parseInkOp({ op: 'point', x: 0.5, y: '0.25' })).toEqual({ op: 'point', x: 0.5, y: 0.25 });
    expect(parseInkOp({ op: 'to', x: 7, y: -3 })).toEqual({ op: 'to', x: 1.1, y: -0.1 });
    expect(parseInkOp({ op: 'point', x: 'a', y: 1 })).toBeNull();
    expect(parseInkOp({ op: 'format' })).toBeNull();
    expect(parseInkOp({ op: 'clear', x: 1 })).toEqual({ op: 'clear' });
    expect(parseInkOp(null)).toBeNull();
  });

  it('sends once a frame: the latest pointer only, and a stroke without its tiny wiggles', () => {
    const sent: DeckInkOp[][] = [];
    let tick: (() => void) | null = null;
    const ink = createInkSender((ops) => sent.push(ops), (fn) => { tick = fn; });
    ink.apply({ op: 'point', x: 0.1, y: 0.1 });
    ink.apply({ op: 'point', x: 0.2, y: 0.2 });
    ink.apply({ op: 'start', x: 0.3, y: 0.3 });
    ink.apply({ op: 'to', x: 0.3001, y: 0.3 });
    ink.apply({ op: 'to', x: 0.35, y: 0.3 });
    ink.apply({ op: 'end' });
    ink.apply({ op: 'end' });
    tick!();
    expect(sent).toEqual([[{ op: 'point', x: 0.2, y: 0.2 }, { op: 'start', x: 0.3, y: 0.3 }, { op: 'to', x: 0.35, y: 0.3 }, { op: 'end' }]]);
    // A move with no start (a missed press) starts a stroke.
    ink.apply({ op: 'to', x: 0.5, y: 0.5 });
    tick!();
    expect(sent[1]).toEqual([{ op: 'start', x: 0.5, y: 0.5 }]);
  });

  it('a phone\u2019s steps reach the show only while one is running', () => {
    const got: DeckInkOp[] = [];
    expect(runDeckRemoteInk({ op: 'point', x: 0.5, y: 0.5 })).toBe(false);
    setDeckInkHandler((op) => got.push(op));
    expect(runDeckRemoteInk({ op: 'point', x: 0.5, y: 0.5 })).toBe(true);
    expect(runDeckRemoteInk({ op: 'nope' })).toBe(false);
    setDeckInkHandler(null);
    expect(got).toEqual([{ op: 'point', x: 0.5, y: 0.5 }]);
  });
});
