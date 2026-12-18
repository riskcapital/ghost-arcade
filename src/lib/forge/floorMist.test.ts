import { describe, expect, it } from 'vitest';
import { createLayer, createDefaultModel3DContent, type Layer } from '../types';
import { compileGraph } from '$lib/apparition/compiler';
import { apparitionParams } from '$lib/apparition/scene';
import { GRAPH_TEMPLATES } from '$lib/apparition/studio/templates';
import { model3dApparitionParams } from '$lib/renderer/model3dApparition';

describe('floor mist', () => {
  it('rides from the Sky & Optics node into the scene fog, off by default', () => {
    const template = GRAPH_TEMPLATES.find((t) => t.make().nodes.some((n) => n.type === 'environment'))!;
    const off = apparitionParams(compileGraph(template.make()).bundle!) as any;
    expect(off.forge.fog.mist).toBeUndefined();
    const graph = template.make();
    const env = graph.nodes.find((n) => n.type === 'environment')!;
    env.values = { ...env.values, mist: 0.4 };
    const on = apparitionParams(compileGraph(graph).bundle!) as any;
    expect(on.forge.fog.mist).toBe(0.4);
  });

  it('rides from the lit model layer with the stage only', () => {
    const layer = createLayer('model', 'model', 'model3d') as Layer;
    const content = { ...createDefaultModel3DContent(), modelData: 'data:model/gltf-binary;base64,AA', apparitionStage: true };
    const fog = (c: object) => (model3dApparitionParams({ ...layer, model3dContent: { ...content, ...c } } as Layer) as any).forge.fog;
    expect(fog({}).mist).toBeUndefined();
    expect(fog({ apparitionMist: 0.5 }).mist).toBe(0.5);
    expect(fog({ apparitionMist: 0.5, apparitionStage: false }).mist).toBeUndefined();
  });
});
