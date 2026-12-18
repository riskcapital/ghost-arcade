import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const style = { setProperty: () => {} };
  const element = () => ({ style, setAttribute: () => {}, appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, dataset: {} });
  Object.assign(globalThis, {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { documentElement: element(), body: element(), head: element(), createElement: element, addEventListener: () => {}, getElementById: () => null, querySelector: () => null },
  });
});

import { executeApparitionTool, agentDraft } from './apparitionMcp';
import { checkIsfHeader, sketchPage } from './codeMcp';
import { getSchema } from './schemaMcp';
import { GRAPH_TEMPLATES } from '../../apparition/studio/templates';

const write = (args: Record<string, unknown>) => executeApparitionTool('write_apparition_graph', { target: 'studio', ...args });
const details = (r: { text?: string }) => JSON.parse(r.text ?? '{}').details ?? [];

describe('Apparition graphs from an agent', () => {
  it('starts a draft from a template, compiled, without the render core', async () => {
    const id = GRAPH_TEMPLATES[0].id;
    const r = await write({ template: id });
    expect(r.isError).toBeFalsy();
    expect(agentDraft()?.nodes.length).toBeGreaterThan(1);
    expect(r.text).toMatch(/render core is not running/);
  });

  it('refuses an unknown node type, naming the node', async () => {
    const before = JSON.stringify(agentDraft());
    const r = await write({ patch: { addNodes: [{ id: 'z1', type: 'notANode' }] } });
    expect(r.isError).toBe(true);
    expect(details(r)).toContainEqual(expect.objectContaining({ node: 'z1', problem: expect.stringMatching(/unknown node type/) }));
    expect(JSON.stringify(agentDraft())).toBe(before);
  });

  it('refuses a setting out of range and a wire to a port that does not exist', async () => {
    const node = agentDraft()!.nodes.find((n) => n.type !== 'output')!;
    const numberKey = Object.entries(node.values).find(([, v]) => typeof v === 'number')?.[0];
    if (numberKey) {
      const r = await write({ patch: { setValues: { [node.id]: { [numberKey]: 1e9 } } } });
      expect(r.isError).toBe(true);
      expect(details(r)[0].problem).toMatch(/outside/);
    }
    const bad = await write({ patch: { addWires: [{ from: `${node.id}.nope`, to: 'output.meshA' }] } });
    expect(bad.isError).toBe(true);
  });

  it('refuses a graph that does not compile (no output node)', async () => {
    const r = await write({ graph: { label: 'Broken', nodes: [{ id: 'h', type: 'helix' }], wires: [] } });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/does not compile|output/i);
  });

  it('reads a template back', async () => {
    const r = await executeApparitionTool('get_apparition_graph', { target: 'template', templateId: GRAPH_TEMPLATES[0].id });
    expect(JSON.parse(r.text!).graph.nodes.length).toBeGreaterThan(1);
  });
});

describe('custom code checks', () => {
  it('needs the ISF JSON header, and valid JSON in it', () => {
    expect(checkIsfHeader('void main(){ gl_FragColor = vec4(1.0); }').problem).toMatch(/JSON header/);
    expect(checkIsfHeader('/*{ "INPUTS": [ { "NAME": } ] }*/\nvoid main(){}').problem).toMatch(/not valid JSON/);
    const ok = checkIsfHeader('/*{ "INPUTS": [ { "NAME": "level", "TYPE": "float", "DEFAULT": 0.5, "MIN": 0, "MAX": 1 } ] }*/\nvoid main(){ gl_FragColor = vec4(level); }');
    expect(ok.problem).toBeUndefined();
    expect(ok.inputs?.[0].NAME).toBe('level');
  });

  it('wraps bare sketch code in a page the app can play', () => {
    expect(sketchPage('p5', 'function setup(){createCanvas(100,100)}')).toMatch(/p5\.min\.js[\s\S]*function setup/);
    expect(sketchPage('threejs', 'const s = new THREE.Scene();')).toMatch(/import \* as THREE from 'three'/);
    expect(sketchPage('p5', '<html><body></body></html>')).toBe('<html><body></body></html>');
  });
});

describe('get_schema', () => {
  it('answers every domain and refuses unknown ones', async () => {
    for (const domain of ['layers', 'effects', 'signals', 'apparition', 'shaders', 'map-blocks', 'media', 'groups']) {
      const r = await getSchema({ domain });
      expect(r.isError, domain).toBeFalsy();
    }
    expect((await getSchema({ domain: 'apparition', family: 'form' })).text).toMatch(/helix/);
    expect((await getSchema({ domain: 'nope' })).isError).toBe(true);
  });

  it('never offers a render-mode switch', async () => {
    const text = (await getSchema({ domain: 'layers' })).text!;
    expect(text).toMatch(/no 2D\/3D mode/);
    expect(text).not.toMatch(/render3d|renderMode/);
  });
});

describe('co-creating in the open Studio', () => {
  it('reads and writes the document on screen, and forks built-in Specters', async () => {
    const { registerLiveStudio } = await import('../../apparition/studio/liveStudio');
    const { INK_IDS } = await import('../../forge/inkIds');
    let doc = GRAPH_TEMPLATES[0].make();
    const notes: string[] = [];
    const unlink = registerLiveStudio({ get: () => JSON.parse(JSON.stringify(doc)), set: (g, note) => ((doc = g), notes.push(note)) });
    const read = await executeApparitionTool('get_apparition_graph', { target: 'studio' });
    expect(JSON.parse(read.text!).live).toBe(true);
    // A patch applies to what is on screen, not to a hidden copy.
    const out = doc.nodes.find((n) => n.type === 'output')!;
    const w = await write({ patch: { setValues: { [doc.nodes.find((n) => n.type === 'spotlight')?.id ?? out.id]: {} } } });
    expect(w.isError).toBeFalsy();
    expect(notes.length).toBe(1);
    // A built-in ink world forks into the Studio, ready to edit.
    const b = await executeApparitionTool('get_apparition_graph', { target: 'builtin', specterId: INK_IDS[0] });
    expect(JSON.parse(b.text!).graph.nodes.some((n: { type: string }) => n.type === 'inkPlate')).toBe(true);
    const f = await write({ builtin: INK_IDS[0] });
    expect(f.isError).toBeFalsy();
    expect(doc.nodes.some((n) => n.type === 'inkPlate')).toBe(true);
    unlink();
  });
});
