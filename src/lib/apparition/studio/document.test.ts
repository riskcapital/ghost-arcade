import { describe, expect, it } from 'vitest';
import { History, LatestWork, creationId, ensureWireIds, type DocToken } from './document';
import { connect } from './creative';
import { GRAPH_TEMPLATES, buildGraph } from './templates';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('revision gate', () => {
  it('A → B → invalid C with A finishing last never shows a stale result', async () => {
    let current: DocToken = { doc: 'd1', revision: 0 };
    const shown: string[] = [];
    const work = new LatestWork<string>(
      (t) => t.doc === current.doc && t.revision === current.revision,
      (r) => shown.push(r),
    );
    const a = deferred<string>();
    const b = deferred<string>();
    current = { doc: 'd1', revision: 1 };
    work.schedule(current, () => a.promise);
    current = { doc: 'd1', revision: 2 };
    work.schedule(current, () => b.promise); // pending behind A
    current = { doc: 'd1', revision: 3 }; // invalid C: nothing scheduled, but B is now stale
    b.resolve('B');
    await flush();
    a.resolve('A'); // A completes last
    await flush();
    await flush();
    expect(shown).toEqual([]);
  });

  it('delivers the newest result and drops pending work on switch and close', async () => {
    let current: DocToken = { doc: 'd1', revision: 1 };
    const shown: string[] = [];
    const work = new LatestWork<string>(
      (t) => t.doc === current.doc && t.revision === current.revision,
      (r) => shown.push(r),
    );
    const a = deferred<string>();
    work.schedule(current, () => a.promise);
    current = { doc: 'd1', revision: 2 };
    work.schedule(current, async () => 'B');
    a.resolve('A');
    await flush();
    await flush();
    expect(shown).toEqual(['B']);
    // Switch template: new document; a late result of the old one is dropped.
    const c = deferred<string>();
    work.schedule(current, () => c.promise);
    current = { doc: 'd2', revision: 0 };
    work.cancel();
    c.resolve('C');
    await flush();
    expect(shown).toEqual(['B']);
  });
});

describe('history', () => {
  it('groups a gesture into one entry, skips clicks and stays bounded', () => {
    const h = new History(3);
    h.begin('drag', 's0');
    h.end('s0'); // a click: nothing recorded
    expect(h.canUndo).toBe(false);
    h.begin('scrub', 's0');
    h.begin('scrub', 's0.5'); // same gesture continues
    h.end('s1');
    expect(h.undo('s1')).toBe('s0');
    expect(h.redo('s0')).toBe('s1');
    for (let i = 2; i < 8; i++) h.push(`s${i - 1}`, `s${i}`);
    let steps = 0;
    let at = 's7';
    for (let prev = h.undo(at); prev; prev = h.undo(at)) {
      at = prev;
      steps++;
    }
    expect(steps).toBe(3);
  });
});

describe('identity', () => {
  it('gives two creations with identical labels distinct ids', () => {
    const a = creationId('Anchored Halo');
    const b = creationId('Anchored Halo', [a]);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^anchored-halo-[a-z0-9]{10}$/);
    expect(a.length).toBeLessThanOrEqual(48);
  });

  it('templates carry stable wire ids', () => {
    for (const t of GRAPH_TEMPLATES) {
      const g = t.make();
      const ids = g.wires.map((w) => w.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every(Boolean)).toBe(true);
    }
    const old = { ...GRAPH_TEMPLATES[0].make() };
    for (const w of old.wires) delete w.id;
    expect(new Set(ensureWireIds(old).wires.map((w) => w.id)).size).toBe(old.wires.length);
  });
});

describe('rerouting', () => {
  it('moves only the selected branch of a fan-out', () => {
    const g = buildGraph(
      'fan',
      'Fan',
      [
        ['bands', 'audioBands'],
        ['a', 'curl'],
        ['b', 'twist'],
        ['c', 'taper'],
        ['body', 'ribbonArray'],
        ['out', 'output'],
      ],
      [
        ['body', 'a.in'],
        ['a', 'b.in'],
        ['b', 'c.in'],
        ['c', 'out.meshA'],
        ['bands.bass', 'a.amount'],
        ['bands.bass', 'b.amount'],
      ],
    );
    const branch = g.wires.find((w) => w.to.node === 'b' && w.to.port === 'amount')!;
    const sibling = g.wires.find((w) => w.to.node === 'a' && w.to.port === 'amount')!;
    expect(connect(g, { from: branch.from, to: { node: 'c', port: 'tip' } }, branch.id!)).toBe(true);
    expect(g.wires.find((w) => w.id === branch.id)?.to).toEqual({ node: 'c', port: 'tip' });
    expect(g.wires.find((w) => w.id === sibling.id)?.to).toEqual({ node: 'a', port: 'amount' });
    expect(g.wires.some((w) => w.to.node === 'b' && w.to.port === 'amount')).toBe(false);
  });
});
