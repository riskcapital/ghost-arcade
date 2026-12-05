import { describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { deckRemoteState, deckRemoteStateOf, isDeckCommand, runDeckRemoteCommand, setDeckRemoteHandler, slideTitle } from './deckRemote';
import { normalizeDeck } from './deckNormalize';

const { deck } = normalizeDeck({ name: 'Q3 review', slides: [
  { notes: 'Thank **everyone** for coming.', elements: [{ kind: 'text', role: 'title', text: 'We grew **3×**', rect: { x: 0, y: 0, w: 1, h: 0.3 } }, { kind: 'text', role: 'body', text: 'one\ntwo', build: 1, rect: { x: 0, y: 0.4, w: 1, h: 0.3 } }] },
  { elements: [{ kind: 'text', role: 'body', text: 'Only body words here', rect: { x: 0, y: 0, w: 1, h: 0.3 } }] },
  { elements: [] },
] });

describe('the phone as the remote', () => {
  it('tells the phone where the talk is, in plain words', () => {
    const s = deckRemoteStateOf(deck, { slide: 0, build: 1 }, { startedAt: 1000, pausedAt: null, pausedMs: 0 }, 61000, { pace: 'On pace', overview: false, rehearsing: false });
    expect(s).toMatchObject({ active: true, name: 'Q3 review', slide: 1, slides: 3, label: '1.1', title: 'We grew 3×', notes: 'Thank everyone for coming.', nextTitle: 'Only body words here', elapsedMs: 60000, paused: false });
    expect(s.at).toBe(2);
    expect(slideTitle(deck.slides[2])).toBe('');
    const paused = deckRemoteStateOf(deck, { slide: 2, build: 0 }, { startedAt: 0, pausedAt: 5000, pausedMs: 1000 }, 99999, { pace: '', overview: true, rehearsing: false });
    expect(paused).toMatchObject({ elapsedMs: 4000, paused: true, nextTitle: '', overview: true });
  });

  it('only known commands do anything, and only while a talk is running', () => {
    const handler = vi.fn();
    expect(runDeckRemoteCommand('next')).toBe(false);
    setDeckRemoteHandler(handler);
    expect(runDeckRemoteCommand('next')).toBe(true);
    expect(runDeckRemoteCommand('rm -rf')).toBe(false);
    expect(runDeckRemoteCommand(42)).toBe(false);
    expect(handler.mock.calls).toEqual([['next']]);
    expect(isDeckCommand('overview')).toBe(true);
    setDeckRemoteHandler(null);
    expect(get(deckRemoteState)).toBeNull();
  });
});
