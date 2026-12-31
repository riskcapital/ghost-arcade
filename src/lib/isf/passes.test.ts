import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseISF } from './parser';
import { createISFPassState, disposeISFPassState, drawISFPasses, passSize, planISFPasses } from './passes';

const SOURCE = `/*{
  "INPUTS": [
    { "NAME": "speed", "TYPE": "float", "DEFAULT": 1 },
    { "NAME": "mmFlow", "TYPE": "float", "DEFAULT": -1 }, { "NAME": "mmSwell", "TYPE": "float" },
    { "NAME": "mmPulse", "TYPE": "float" }, { "NAME": "mmMorph", "TYPE": "float" }
  ],
  "PASSES": [
    { "TARGET": "ease", "PERSISTENT": true, "FLOAT": true, "WIDTH": 2, "HEIGHT": 1 },
    { "TARGET": "scene", "WIDTH": "$WIDTH/2", "HEIGHT": "$HEIGHT/2" },
    {}
  ]
}*/
void main() { gl_FragColor = PASSINDEX == 0 ? vec4(mmFlow) : IMG_NORM_PIXEL(ease, vUv) + IMG_NORM_PIXEL(scene, vUv); }`;

function setup(source = SOURCE) {
  const parsed = parseISF(source, { passes: true });
  const plan = planISFPasses(parsed.metadata)!;
  const uniforms: Record<string, { value: unknown }> = { RENDERSIZE: { value: new THREE.Vector2(1, 1) } };
  for (const target of plan.targets) uniforms[target.name] = { value: null };
  const material = new THREE.RawShaderMaterial({ fragmentShader: parsed.fragmentShader, uniforms: uniforms as Record<string, THREE.IUniform> });
  const state = createISFPassState(plan, material, uniforms);
  const drawn: Array<{ pass: number; into: THREE.WebGLRenderTarget | null; size: number[]; read: Record<string, unknown> }> = [];
  let target: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { target = t; },
    render: () => {
      const size = uniforms.RENDERSIZE.value as THREE.Vector2;
      drawn.push({
        pass: uniforms.PASSINDEX.value as number,
        into: target,
        size: [size.x, size.y],
        read: Object.fromEntries(plan.targets.map((t) => [t.name, uniforms[t.name].value])),
      });
    },
  } as unknown as THREE.WebGLRenderer;
  return { state, uniforms, drawn, renderer };
}

describe('the passes of a shader', () => {
  it('plans buffers, and nothing for a shader of one pass', () => {
    const plan = planISFPasses(parseISF(SOURCE).metadata)!;
    expect(plan.passes).toEqual(['ease', 'scene', null]);
    expect(plan.targets).toMatchObject([
      { name: 'ease', persistent: true, float: true, width: 2, height: 1 },
      { name: 'scene', persistent: false, float: false, width: '$WIDTH/2' },
    ]);
    expect(planISFPasses({})).toBeNull();
    expect(planISFPasses({ PASSES: [{}, {}] })).toBeNull();
    expect(planISFPasses({ PERSISTENT_BUFFERS: ['a'], PASSES: [{ TARGET: 'a' }, {}] })!.targets[0].persistent).toBe(true);
  });

  it('counts passes only where every pass is drawn', () => {
    expect(parseISF(SOURCE).fragmentShader).toContain('#define PASSINDEX 2');
    const all = parseISF(SOURCE, { passes: true }).fragmentShader;
    expect(all).toContain('uniform int PASSINDEX;');
    expect(all).not.toContain('#define PASSINDEX');
  });

  it('holds the music engine signals at rest and shows no sliders for them', () => {
    const parsed = parseISF(SOURCE);
    expect(parsed.metadata.INPUTS.map((input) => input.NAME)).toEqual(['speed']);
    expect(parsed.fragmentShader).toContain('#define mmFlow (-1.0)');
    expect(parsed.fragmentShader).not.toMatch(/uniform float mm/);
    // A shader with a control of its own by one of those names keeps it.
    const own = parseISF('/*{"INPUTS":[{"NAME":"mmFlow","TYPE":"float"}]}*/ void main() { gl_FragColor = vec4(mmFlow); }');
    expect(own.metadata.INPUTS).toHaveLength(1);
    expect(own.fragmentShader).toContain('uniform float mmFlow;');
  });

  it('reads sizes as shaders write them', () => {
    expect(passSize(2, 1920, 1080, 1920)).toBe(2);
    expect(passSize('$WIDTH/4', 1920, 1080, 1920)).toBe(480);
    expect(passSize('$HEIGHT * 0.5', 1920, 1080, 1920)).toBe(540);
    expect(passSize(undefined, 1920, 1080, 1080)).toBe(1080);
    expect(passSize('max($WIDTH, 1)', 1920, 1080, 1920)).toBe(1920);
    expect(passSize('$WIDTH/0', 1920, 1080, 1920)).toBe(1920);
    expect(passSize(1e9, 1920, 1080, 1920)).toBe(8192);
  });

  it('draws the passes in order, keeps the kept buffer and hands the last pass over', () => {
    const { state, uniforms, drawn, renderer } = setup();
    drawISFPasses(renderer, state, uniforms, 100, 50);
    drawISFPasses(renderer, state, uniforms, 100, 50);
    expect(drawn.map((d) => d.pass)).toEqual([0, 1, 0, 1]);
    expect(drawn.map((d) => d.size)).toEqual([[2, 1], [50, 25], [2, 1], [50, 25]]);
    // Never read and written at once; the next frame reads what the last one wrote.
    for (const d of drawn) for (const read of Object.values(d.read)) expect(read).not.toBe(d.into!.texture);
    expect(drawn[2].read.ease).toBe(drawn[0].into!.texture);
    expect(drawn[1].read.ease).toBe(drawn[0].into!.texture);
    expect(uniforms.PASSINDEX.value).toBe(2);
    expect(uniforms.scene.value).toBe(drawn[3].into!.texture);
    expect((uniforms.RENDERSIZE.value as THREE.Vector2).toArray()).toEqual([100, 50]);
    expect(renderer.getRenderTarget()).toBeNull();
    // Another size keeps the clock's buffer and resizes the picture's.
    const clock = uniforms.ease.value;
    drawISFPasses(renderer, state, uniforms, 200, 100);
    expect(drawn[4].read.ease).toBe(clock);
    expect(drawn[5].size).toEqual([100, 50]);
    disposeISFPassState(state);
    expect(state.buffers).toHaveLength(0);
  });

  it('shows a last pass that also keeps its buffer from the content it was drawn from', () => {
    const { state, uniforms, drawn, renderer } = setup('/*{"PASSES":[{"TARGET":"trail","PERSISTENT":true}]}*/ void main() { gl_FragColor = PASSINDEX == 0 ? IMG_NORM_PIXEL(trail, vUv) : vec4(0.0); }');
    drawISFPasses(renderer, state, uniforms, 10, 10);
    expect(uniforms.trail.value).toBe(drawn[0].read.trail);
    drawISFPasses(renderer, state, uniforms, 10, 10);
    expect(drawn[1].read.trail).toBe(drawn[0].into!.texture);
  });
});

it('every library shader with passes is one this can draw', () => {
  const isf = join(process.cwd(), 'public', 'ISF');
  const found = readdirSync(isf).filter((file) => file.endsWith('.fs')).filter((file) => {
    const { metadata, fragmentShader } = parseISF(readFileSync(join(isf, file), 'utf8'), { passes: true });
    const plan = planISFPasses(metadata);
    if (!plan) return false;
    expect(plan.passes[plan.passes.length - 1], file).toBeNull();
    expect(fragmentShader, file).toContain('uniform int PASSINDEX;');
    expect(metadata.INPUTS.some((input) => input.NAME.startsWith('mm')), file).toBe(false);
    return true;
  });
  expect(found.length).toBeGreaterThanOrEqual(18);
});
