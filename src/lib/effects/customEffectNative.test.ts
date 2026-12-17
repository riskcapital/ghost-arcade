import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, beforeEach, vi } from 'vitest';

// The sync module reads browser globals when it loads.
vi.hoisted(() => {
  const storage = new Map<string, string>();
  const g = globalThis as any;
  g.localStorage ??= { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k), clear: () => storage.clear() };
  g.document ??= { documentElement: { style: { setProperty: () => {} } } };
  g.window ??= { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) };
  g.requestAnimationFrame ??= () => 1;
  g.cancelAnimationFrame ??= () => {};
});
import {
  CUSTOM_EFFECT_LANGUAGE,
  CUSTOM_EFFECT_UNIFORM_BYTES,
  CUSTOM_EFFECT_UNIFORM_FLOATS,
  CustomEffectTranslateError,
  buildCustomEffectPrecompileCommand,
  customEffectErrorMessage,
  customEffectShaderId,
  packCustomEffectUniforms,
  translateCustomEffectShader,
} from './customEffectNative';
import { addCustomEffect, clearCustomEffects, customEffectTemplate, parseDMFX } from './customEffects';
import { effectToNativeDescriptor, nativeEffectPassFromDescriptor, nativeUnsupportedEffectTypes, customEffectPrecompileCommands, resetCustomEffectPrecompiles } from '../sync/native/effects';
import { buildNativeEffectPassChainGraph } from '../renderer/nativeEffectPass';

const FIXTURE = fileURLToPath(new URL('../../../native-renderer/src/isf_host/custom_effect_template.glsl', import.meta.url));

function templateEffect() {
  const parsed = parseDMFX(JSON.stringify(customEffectTemplate()));
  if (!parsed.ok || !parsed.effect) throw new Error(parsed.error);
  return parsed.effect;
}

describe('custom effects on the native core', () => {
  beforeEach(() => {
    clearCustomEffects();
    resetCustomEffectPrecompiles();
  });

  it('the Template imports, and the core test compiles exactly its translation', () => {
    const { glsl } = translateCustomEffectShader(templateEffect().shader);
    if (process.env.UPDATE_CUSTOM_EFFECT_FIXTURE) writeFileSync(FIXTURE, glsl);
    expect(glsl).toBe(readFileSync(FIXTURE, 'utf8'));
  });

  it('rewrites WebGL conventions into the effect pass layout', () => {
    const { glsl, uniforms } = translateCustomEffectShader(templateEffect().shader);
    expect(glsl).toContain('layout(set = 0, binding = 0) uniform texture2D ghost_src;');
    expect(glsl).toContain('layout(set = 0, binding = 2, std140) uniform GhostFx');
    expect(glsl).toContain('void ghost_user_main()');
    expect(glsl).not.toMatch(/\bgl_FragColor\b|\bvarying\b|\bprecision\b/);
    expect(uniforms.map((u) => [u.name, u.feed])).toEqual([
      ['uResolution', 'resolution'],
      ['uTime', 'time'],
      ['uAmount', 'param'],
      ['uColor', 'param'],
    ]);
  });

  it('accepts GLSL ES 3 style and sampler helpers', () => {
    const { glsl } = translateCustomEffectShader(`#version 300 es
precision mediump float;
uniform sampler2D uTexture;
uniform float uAmount, uSpeed;
in vec2 vUv;
out vec4 fragColor;
vec3 blur(sampler2D tex, vec2 uv) { return texture(tex, uv).rgb; }
void main() { fragColor = vec4(blur(uTexture, vUv) * uAmount, 1.0); }
`);
    expect(glsl).toContain('vec3 blur(int tex, vec2 uv) { return ghost_texture2D(tex, uv).rgb; }');
    expect(glsl).toContain('ghost_frag_color = vec4(');
    expect(glsl).not.toContain('#version 300');
  });

  it('refuses what the core cannot run, with a reason', () => {
    const bad = (shader: string) => {
      try { translateCustomEffectShader(shader); return ''; } catch (e) { return (e as CustomEffectTranslateError).message; }
    };
    expect(bad('void main() { gl_FragColor = vec4(1.0); }')).toMatch(/uTexture/);
    expect(bad('uniform sampler2D uTexture; uniform mat3 m; void main() { gl_FragColor = vec4(1.0); }')).toMatch(/mat3/);
    expect(bad('uniform sampler2D uTexture; varying vec3 vPos; void main() { gl_FragColor = vec4(1.0); }')).toMatch(/vPos/);
    expect(bad('uniform sampler2D uTexture; void frag() { gl_FragColor = vec4(1.0); }')).toMatch(/main/);
    expect(parseDMFX(JSON.stringify({ ...customEffectTemplate(), shader: 'void main(){}' })).ok).toBe(false);
  });

  it('packs param values, colours and the clock into the uniform block', () => {
    const effect = templateEffect();
    const u = packCustomEffectUniforms(effect, {
      width: 1280, height: 720, time: 3, frameDelta: 1 / 60, frameIndex: 9, amount: 1, mix: 0.5,
      params: { uAmount: 0.25, uColor: [0.1, 0.2, 0.3] },
    });
    expect(u).toHaveLength(CUSTOM_EFFECT_UNIFORM_FLOATS);
    expect(u.slice(0, 8)).toEqual([1280, 720, 3, 1 / 60, 0, 1, 0.5, 9]);
    expect(u.slice(24, 28)).toEqual([0, 0, 1, 1]);
    expect(u.slice(28, 30)).toEqual([1280, 720]); // uResolution
    expect(u[32]).toBe(3); // uTime
    expect(u[36]).toBe(0.25); // uAmount
    expect(u.slice(40, 43)).toEqual([0.1, 0.2, 0.3]); // uColor
    // A colour the layer never set falls back to the file's default.
    const d = packCustomEffectUniforms(effect, { width: 1, height: 1, time: 0, frameDelta: 0, frameIndex: 0, amount: 1, mix: 1, params: {} });
    expect(d.slice(40, 43)).toEqual([1, 0.5, 0.2]);
    expect(d[36]).toBe(0.5);
  });

  it('a layer with a custom effect is no longer blocked and gets its own pass', () => {
    const effect = templateEffect();
    addCustomEffect(effect);
    const layerEffect = { id: 'fx1', type: effect.type, enabled: true, opacity: 1, params: { uAmount: 0.8 } };
    expect(nativeUnsupportedEffectTypes({ effects: [layerEffect] } as any)).toEqual([]);

    const pass = nativeEffectPassFromDescriptor(effectToNativeDescriptor(layerEffect))!;
    expect(pass.effect).toBe('custom-fx');
    expect((pass.params as any).customFxType).toBe(effect.type);
    expect((pass.params as any).uAmount).toBe(0.8);

    const precompiles = customEffectPrecompileCommands([pass]);
    expect(precompiles).toHaveLength(1);
    expect(precompiles[0]).toMatchObject({ shader_id: customEffectShaderId(effect), language: CUSTOM_EFFECT_LANGUAGE });
    expect(customEffectPrecompileCommands([pass])).toHaveLength(0); // sent once

    const graph = buildNativeEffectPassChainGraph({
      sourceId: 'layer-a', targetSourceId: 'layer-a:fx', width: 640, height: 360, time: 1,
      effects: [{ effect: 'invert', amount: 1, mix: 1 }, { effect: pass.effect, mix: 1, params: pass.params }],
    });
    const renderPass = graph.config.render_passes[1];
    expect(renderPass.shader_id).toBe(customEffectShaderId(effect));
    expect(renderPass.fragment_entry).toBe('fs_custom');
    const uniform = graph.config.buffers.find((b) => b.id === (renderPass.bindings as any[])[2].resource)!;
    expect(uniform.byte_length).toBe(CUSTOM_EFFECT_UNIFORM_BYTES);
    expect((uniform.initial_f32 as number[])[36]).toBeCloseTo(0.8);
    expect(graph.config.render_passes[0].shader_id).toBe('effect-pass/render');
  });

  it('a custom effect that was removed draws the layer unchanged', () => {
    const graph = buildNativeEffectPassChainGraph({
      sourceId: 'a', targetSourceId: 'b',
      effects: [{ effect: 'custom-fx', mix: 1, params: { customFxType: 'gone' } as any }],
    });
    expect(graph.config.render_passes[0].shader_id).toBe('effect-pass/render');
    expect((graph.config.buffers[0].initial_f32 as number[])[6]).toBe(0);
  });

  it('builds a precompile command only for shaders it can translate', () => {
    expect(buildCustomEffectPrecompileCommand(templateEffect())?.source).toContain('#version 450');
  });

  it('turns the core\'s compiler report into a short warning in the author\'s names', () => {
    const report = 'custom effect "Broken Test": error: Unknown variable: undefinedThing\n   ┌─ glsl:31:78\n   │\n31 │ void ghost_user_main() { ghost_frag_color = ghost_texture2D(uTexture, vUv) * undefinedThing; }\n   │   ^^^^';
    expect(customEffectErrorMessage(report)).toBe('Custom effect "Broken Test": Unknown variable: undefinedThing. In: void main() { gl_FragColor = texture2D(uTexture, vUv) * undefinedThing; } Its layers show the picture without it until a fixed file is imported.');
  });
});
