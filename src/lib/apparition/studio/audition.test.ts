import { expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { firstViableForm, formFor, soloGraph } from './audition';
import { GRAPH_TEMPLATES, buildGraph } from './templates';

it('auditions a lone Petal Fan with no Output wiring, without changing the draft', () => {
  const g = buildGraph('p', 'P', [['fan', 'petals'], ['out', 'output']], []);
  const before = JSON.stringify(g);
  expect(compileGraph(g).bundle).toBeFalsy();
  const form = firstViableForm(g)!;
  expect(form.id).toBe('fan');
  const r = compileGraph(soloGraph(g, form));
  expect(r.issues).toEqual([]);
  expect(JSON.stringify(g)).toBe(before);
});

it('solos the form upstream of a selected deformer in every template', () => {
  for (const t of GRAPH_TEMPLATES) {
    const g = t.make();
    const into = g.wires.find((w) => w.to.port === 'meshA');
    if (!into) continue; // a Mercurial World has no form to solo
    const form = formFor(g, into.from.node)!;
    expect(form).toBeTruthy();
    expect(compileGraph(soloGraph(g, form)).issues).toEqual([]);
  }
});
