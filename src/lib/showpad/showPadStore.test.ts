import { describe, expect, it, vi } from 'vitest';

const dispatched: [string, number, string | undefined][] = [];
vi.mock('../stores/layers', async () => {
  const { writable } = await import('svelte/store');
  const store = writable<{ showPads?: unknown[] }>({});
  return { project: { subscribe: store.subscribe, setShowPads: (pads: unknown[]) => store.update((p) => ({ ...p, showPads: pads })) } };
});
vi.mock('../midi/midiRouter', () => ({ midiRouter: { dispatchPath: (p: string, v: number, o: { inputId?: string }) => dispatched.push([p, v, o.inputId]) } }));

describe('Show Pad actions (what the editor, the pad and agents call)', () => {
  it('create, write, add, move, bind and play', async () => {
    const s = await import('./showPadStore');
    const { get } = await import('svelte/store');
    const id = s.createShowPad({ name: 'Set A', columns: 4, rows: 2, items: [] });
    const button = s.addPadItem(id, { kind: 'button', path: 'show:go', label: 'Go' });
    expect(button.id).toBeTruthy();
    const fader = s.addPadItem(id, { kind: 'fader', path: 'vj:crossfader:value', w: 2 });
    expect(get(s.showPads)[0].items.map((i) => [i.x, i.y, i.w])).toEqual([[0, 0, 1], [1, 0, 2]]);
    // A move onto another item is refused; into free space it lands.
    expect(s.updatePadItem(id, button.id!, { x: 1 }).problems).toEqual(['Another item is there']);
    expect(s.updatePadItem(id, button.id!, { x: 3, y: 1 }).problems).toEqual([]);
    // An agent rewrites the whole pad; what cannot work is reported.
    const r = s.writeShowPad({ id, name: 'Set A', columns: 4, rows: 2, items: [{ kind: 'pad', path: 'studio:dubshot.1' }, { kind: 'knob' }] });
    expect(r.id).toBe(id);
    expect(r.problems).toEqual(['Item 2 has no valid kind or binding']);
    const pad = get(s.showPads)[0];
    s.pressPadItem(pad.items[0], true);
    s.pressPadItem(pad.items[0], false);
    expect(dispatched).toEqual([['studio:dubshot.1', 1, `showpad:${pad.items[0].id}`], ['studio:dubshot.1', 0, `showpad:${pad.items[0].id}`]]);
    void fader;
    expect(s.padForSong(null)?.id).toBe(id);
    s.deleteShowPad(id);
    expect(get(s.showPads)).toEqual([]);
  });

  it('a place off the pad is not taken, and held pads are let go together', async () => {
    const s = await import('./showPadStore');
    const { get } = await import('svelte/store');
    const id = s.createShowPad({ name: 'Edges', columns: 4, rows: 2, items: [] });
    s.addPadItem(id, { kind: 'button', path: 'show:go', x: 3, y: 0 });
    const wide = s.addPadItem(id, { kind: 'fader', path: 'vj:crossfader:value', w: 2, x: 3, y: 0 });
    const items = get(s.showPads).find((p) => p.id === id)!.items;
    const placed = items.find((i) => i.id === wide.id)!;
    expect(placed.x + placed.w).toBeLessThanOrEqual(4);
    expect(items.filter((i) => i.id !== wide.id).some((o) => o.x < placed.x + placed.w && placed.x < o.x + o.w && o.y < placed.y + placed.h && placed.y < o.y + o.h)).toBe(false);
    dispatched.length = 0;
    const pad = s.addPadItem(id, { kind: 'pad', path: 'studio:dubshot.2' });
    const padItem = get(s.showPads).find((p) => p.id === id)!.items.find((i) => i.id === pad.id)!;
    s.pressPadItem(padItem, true);
    s.releaseHeldPadItems();
    s.releaseHeldPadItems();
    expect(dispatched).toEqual([['studio:dubshot.2', 1, `showpad:${pad.id}`], ['studio:dubshot.2', 0, `showpad:${pad.id}`]]);
  });
});
