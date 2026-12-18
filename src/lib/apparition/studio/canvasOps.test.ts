import { describe, expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { GRAPH_TEMPLATES } from './templates';
import { NODE_BY_TYPE } from './nodes';
import { autoTidy, cardHeight, copySelection, inBox, pasteClip, shownInputs } from './canvasOps';
import { flattenGraph } from './graphPasses';

const t = () => GRAPH_TEMPLATES[0].make();

describe('the Studio canvas', () => {
  it('cards show wired pins only, and every pin when expanded', () => {
    const g = t();
    const out = g.nodes.find((n) => n.type === 'output')!;
    const def = NODE_BY_TYPE.get('output')!;
    const wired = new Set(g.wires.filter((w) => w.to.node === out.id).map((w) => w.to.port));
    expect(shownInputs(def, out, g.wires).map((p) => p.key).sort()).toEqual([...wired].sort());
    expect(shownInputs(def, { ...out, expanded: true }, g.wires).length).toBeGreaterThan(wired.size);
    for (const n of g.nodes) expect(cardHeight(NODE_BY_TYPE.get(n.type), n, g.wires)).toBeLessThan(260);
  });

  it('copy and paste keep the inner wires with new ids', () => {
    const g = t();
    const ids = g.nodes.filter((n) => n.type !== 'output').slice(0, 4).map((n) => n.id);
    const clip = copySelection(g, ids)!;
    const before = g.nodes.length;
    const fresh = pasteClip(g, clip, { x: 900, y: 900 });
    expect(g.nodes.length).toBe(before + clip.nodes.length);
    expect(fresh.every((id) => !ids.includes(id))).toBe(true);
    expect(g.wires.filter((w) => fresh.includes(w.from.node) && fresh.includes(w.to.node)).length).toBe(clip.wires.length);
    expect(compileGraph(g).issues).toEqual([]);
  });

  it('Auto-tidy lays blocks out without overlaps and keeps the graph compiling', () => {
    const g = t();
    const h = (n: (typeof g.nodes)[number]) => cardHeight(NODE_BY_TYPE.get(n.type), n, g.wires);
    autoTidy(g, h);
    for (const a of g.nodes) for (const b of g.nodes) {
      if (a === b || a.x !== b.x) continue;
      expect(a.y + h(a) <= b.y || b.y + h(b) <= a.y).toBe(true);
    }
    const out = g.nodes.find((n) => n.type === 'output')!;
    expect(Math.max(...g.nodes.map((n) => n.x))).toBe(out.x);
    expect(inBox(g, { x: -1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, h).length).toBe(g.nodes.length);
  });

  it('reroute dots and bypass compile to the plain graph', () => {
    const g = t();
    const plain = compileGraph(g).files!.mesh;
    // A dot on every wire into the Output: the same system.
    for (const w of g.wires.filter((x) => x.to.node === g.nodes.find((n) => n.type === 'output')!.id)) {
      const id = `rr-${w.id}`;
      g.nodes.push({ id, type: 'reroute', x: 0, y: 0, values: {} });
      g.wires.push({ id: `${w.id}-a`, from: w.from, to: { node: id, port: 'in' } });
      w.from = { node: id, port: 'out' };
    }
    expect(compileGraph(g).files!.mesh).toBe(plain);
    // A bypassed deformer passes its mesh through.
    const deform = g.nodes.find((n) => NODE_BY_TYPE.get(n.type)?.family === 'deform')!;
    deform.bypass = true;
    const r = compileGraph(g);
    expect(r.issues).toEqual([]);
    expect(r.files!.mesh).not.toContain(`(${deform.id})`);
    expect(flattenGraph(g).nodes.some((n) => n.type === 'reroute')).toBe(false);
  });
});

describe('sub-blocks', () => {
  it('fold a group of blocks into one, compile the same, and unfold again', async () => {
    const { groupBlocks, ungroupBlock, expandSubBlocks, SUB_BLOCK } = await import('./subBlocks');
    const g = t();
    const before = compileGraph(g);
    const ids = g.nodes.filter((n) => NODE_BY_TYPE.get(n.type)?.family === 'deform').map((n) => n.id);
    const id = groupBlocks(g, ids, 'Gesture stack')!;
    expect(id).toBeTruthy();
    expect(g.nodes.filter((n) => n.type === SUB_BLOCK).length).toBe(1);
    const folded = compileGraph(g);
    expect(folded.issues).toEqual([]);
    expect(folded.files!.manifest.replace(/"id": "[^"]*"/g, '')).toBe(before.files!.manifest.replace(/"id": "[^"]*"/g, ''));
    expect(expandSubBlocks(g).nodes.some((n) => n.type === SUB_BLOCK)).toBe(false);
    ungroupBlock(g, id);
    expect(g.nodes.some((n) => n.type === SUB_BLOCK)).toBe(false);
    expect(compileGraph(g).files!.mesh).toBe(before.files!.mesh);
  });
});
