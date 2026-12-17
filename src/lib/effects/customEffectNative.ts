/**
 * Imported custom effects (.dmfx.json) on the native render core.
 *
 * A custom effect's shader is written for WebGL: `texture2D`, `gl_FragColor`,
 * `varying vec2 vUv`, loose uniforms (GLSL ES 3 style `in`/`out` is accepted
 * too). The core runs effects as graph passes, which need one module with a
 * full-screen vertex entry and a fragment entry bound to the effect pass
 * layout (source texture, sampler, uniform block). This file rewrites the
 * shader into Vulkan-style GLSL 450 with that layout; the core converts it to
 * WGSL and adds the vertex entry (see `language: CUSTOM_EFFECT_LANGUAGE`).
 *
 * The rewrite keeps the WebGL picture conventions the shader was written
 * against: vUv has y up, texture2D reads the layer the same way, and
 * gl_FragCoord counts pixels from the bottom left of the layer.
 */

import type { CustomEffect } from './customEffects';

/** Tells the core that a precompile command carries a custom effect to convert. */
export const CUSTOM_EFFECT_LANGUAGE = 'custom-effect-glsl';
/** The fragment entry the core gives the converted shader. */
export const CUSTOM_EFFECT_FRAGMENT_ENTRY = 'fs_custom';
export const CUSTOM_EFFECT_VERTEX_ENTRY = 'vs_full';
/** Effect pass uniforms (112 bytes, the core writes the content rect at 96) + 16 vec4 slots. */
export const CUSTOM_EFFECT_SLOT_COUNT = 16;
export const CUSTOM_EFFECT_UNIFORM_FLOATS = 28 + CUSTOM_EFFECT_SLOT_COUNT * 4;
export const CUSTOM_EFFECT_UNIFORM_BYTES = CUSTOM_EFFECT_UNIFORM_FLOATS * 4;

export type CustomUniformKind = 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4';

export interface CustomUniformSlot {
  name: string;
  kind: CustomUniformKind;
  slot: number;
  /** Where the value comes from: a param of the effect, the layer size, the clock, or live audio. */
  feed: 'param' | 'resolution' | 'time' | 'time-delta' | 'frame' | 'audio-level' | 'audio-beat';
}

export interface CustomEffectTranslation {
  glsl: string;
  uniforms: CustomUniformSlot[];
  /** Things that work differently from the classic renderer; shown to the author. */
  warnings: string[];
}

export class CustomEffectTranslateError extends Error {}

const SWIZZLE: Record<CustomUniformKind, string> = {
  float: '.x',
  int: '.x',
  bool: '.x',
  vec2: '.xy',
  vec3: '.xyz',
  vec4: '',
};

const FEEDS: Record<string, CustomUniformSlot['feed']> = {
  uResolution: 'resolution',
  uTime: 'time',
  uTimeDelta: 'time-delta',
  uFrame: 'frame',
  uAudio: 'audio-level',
  uAudioLevel: 'audio-level',
  uBeat: 'audio-beat',
  uAudioBeat: 'audio-beat',
};

function stripComments(source: string): string {
  // Keep line breaks so line numbers in errors stay close to the author's.
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

/** Rewrites a custom effect shader for the core. Throws CustomEffectTranslateError with a readable reason. */
export function translateCustomEffectShader(shader: string): CustomEffectTranslation {
  const warnings: string[] = [];
  let code = stripComments(shader);

  code = code
    .replace(/^[ \t]*#[ \t]*version[^\n]*$/gm, '')
    .replace(/^[ \t]*#[ \t]*extension[^\n]*$/gm, '')
    .replace(/\bprecision\s+(?:highp|mediump|lowp)\s+\w+\s*;/g, '')
    .replace(/\b(?:highp|mediump|lowp)\s+/g, '');

  // Uniforms become globals the wrapper fills from the uniform block.
  const uniforms: CustomUniformSlot[] = [];
  const samplerNames: string[] = [];
  let nextSlot = 0;
  code = code.replace(/\buniform\s+(\w+)\s+([^;]+);/g, (_match, type: string, names: string) => {
    for (const rawName of names.split(',')) {
      const name = rawName.trim();
      if (!name) continue;
      if (!/^[A-Za-z_]\w*$/.test(name)) {
        throw new CustomEffectTranslateError(`Uniform "${name}" can't be used here: arrays and initial values aren't supported.`);
      }
      if (type === 'sampler2D') {
        samplerNames.push(name);
        continue;
      }
      if (!(type in SWIZZLE)) {
        throw new CustomEffectTranslateError(`Uniform "${name}" has type ${type}; use float, int, bool, vec2, vec3 or vec4.`);
      }
      if (uniforms.some((u) => u.name === name)) continue;
      if (nextSlot >= CUSTOM_EFFECT_SLOT_COUNT) {
        throw new CustomEffectTranslateError(`Too many uniforms: the limit is ${CUSTOM_EFFECT_SLOT_COUNT}.`);
      }
      uniforms.push({ name, kind: type as CustomUniformKind, slot: nextSlot++, feed: FEEDS[name] ?? 'param' });
    }
    return '';
  });
  if (!samplerNames.length) {
    throw new CustomEffectTranslateError('The shader must declare `uniform sampler2D uTexture;` (the incoming layer).');
  }
  const extraSamplers = samplerNames.filter((name) => name !== 'uTexture');
  if (extraSamplers.length) {
    warnings.push(`Only the layer itself can be sampled; ${extraSamplers.join(', ')} read the layer too.`);
  }

  // Inputs: only the layer's UV exists. Outputs: one colour.
  let outputName: string | null = null;
  code = code.replace(/(?:\blayout\s*\([^)]*\)\s*)?\b(varying|in|out)\s+(\w+)\s+(\w+)\s*;/g, (match, qualifier: string, type: string, name: string) => {
    if (qualifier === 'out') {
      if (type !== 'vec4') throw new CustomEffectTranslateError(`The output "${name}" must be a vec4.`);
      if (outputName && outputName !== name) throw new CustomEffectTranslateError('The shader can only write one output colour.');
      outputName = name;
      return '';
    }
    if (name === 'vUv' && type === 'vec2') return '';
    throw new CustomEffectTranslateError(`The input "${name}" isn't available: effects only get \`vec2 vUv\`.`);
  });

  const mainPattern = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/;
  if (!mainPattern.test(code)) {
    throw new CustomEffectTranslateError('The shader must contain `void main() { … }`.');
  }
  code = code.replace(mainPattern, 'void ghost_user_main()');
  code = code.replace(/\bgl_FragColor\b/g, 'ghost_frag_color');
  if (outputName) code = code.replace(new RegExp(`\\b${outputName}\\b`, 'g'), 'ghost_frag_color');
  if (!/\bghost_frag_color\b/.test(code)) {
    throw new CustomEffectTranslateError('The shader must write a colour to `gl_FragColor`.');
  }
  code = code.replace(/\bgl_FragCoord\b/g, 'ghost_frag_coord');
  // Every texture read goes to the layer; samplers become plain ints so
  // helper functions that take a sampler2D still compile.
  code = code
    .replace(/\btexture2DLodEXT\s*\(/g, 'ghost_texture2DLod(')
    .replace(/\btexture2DLod\s*\(/g, 'ghost_texture2DLod(')
    .replace(/\btextureLod\s*\(/g, 'ghost_texture2DLod(')
    .replace(/\btexture2D\s*\(/g, 'ghost_texture2D(')
    .replace(/\btexture\s*\(/g, 'ghost_texture2D(')
    .replace(/\bsampler2D\b/g, 'int');

  const uniformGlobals = uniforms.map((u) => `${u.kind} ${u.name};`).join('\n');
  const samplerConsts = samplerNames.map((name, index) => `const int ${name} = ${index};`).join('\n');
  const uniformLoads = uniforms.map((u) => {
    const read = `ghost_slots[${u.slot}]${SWIZZLE[u.kind]}`;
    if (u.kind === 'int') return `  ${u.name} = int(round(${read}));`;
    if (u.kind === 'bool') return `  ${u.name} = ${read} > 0.5;`;
    return `  ${u.name} = ${read};`;
  }).join('\n');

  const glsl = `#version 450
layout(location = 0) in vec2 ghost_uv_in;
layout(location = 0) out vec4 ghost_out;
layout(set = 0, binding = 0) uniform texture2D ghost_src;
layout(set = 0, binding = 1) uniform sampler ghost_smp;
layout(set = 0, binding = 2, std140) uniform GhostFx {
  vec4 ghost_res_time;
  vec4 ghost_effect;
  vec4 ghost_reserved[4];
  vec4 ghost_source_rect;
  vec4 ghost_slots[${CUSTOM_EFFECT_SLOT_COUNT}];
};
vec2 vUv;
vec4 ghost_frag_color;
vec4 ghost_frag_coord;
${samplerConsts}
${uniformGlobals}
vec4 ghost_sample(vec2 uv) {
  vec2 t = clamp(vec2(uv.x, 1.0 - uv.y), vec2(0.0), vec2(1.0));
  vec2 halfTexel = vec2(0.5) / vec2(textureSize(sampler2D(ghost_src, ghost_smp), 0));
  vec2 lo = ghost_source_rect.xy + halfTexel;
  vec2 hi = ghost_source_rect.xy + ghost_source_rect.zw - halfTexel;
  vec2 mapped = clamp(ghost_source_rect.xy + t * ghost_source_rect.zw, lo, hi);
  return textureLod(sampler2D(ghost_src, ghost_smp), mapped, 0.0);
}
vec4 ghost_texture2D(int s, vec2 uv) { return ghost_sample(uv); }
vec4 ghost_texture2D(int s, vec2 uv, float bias) { return ghost_sample(uv); }
vec4 ghost_texture2DLod(int s, vec2 uv, float lod) { return ghost_sample(uv); }
${code}
void main() {
  vUv = vec2(ghost_uv_in.x, 1.0 - ghost_uv_in.y);
  ghost_frag_coord = vec4(vUv * ghost_res_time.xy, 0.5, 1.0);
  ghost_frag_color = vec4(0.0);
${uniformLoads}
  ghost_user_main();
  vec4 src = ghost_sample(vUv);
  ghost_out = clamp(mix(src, ghost_frag_color, clamp(ghost_effect.z, 0.0, 1.0)), vec4(0.0), vec4(1.0));
}
`;
  return { glsl, uniforms, warnings };
}

const translations = new Map<string, CustomEffectTranslation | CustomEffectTranslateError>();

/** The translation of an effect's shader, cached by its source. */
export function customEffectTranslation(effect: Pick<CustomEffect, 'shader'>): CustomEffectTranslation | CustomEffectTranslateError {
  let result = translations.get(effect.shader);
  if (!result) {
    try {
      result = translateCustomEffectShader(effect.shader);
    } catch (error) {
      result = error instanceof CustomEffectTranslateError ? error : new CustomEffectTranslateError(String(error));
    }
    if (translations.size > 64) translations.clear();
    translations.set(effect.shader, result);
  }
  return result;
}

function hashString(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The core shader id for an effect: a new id whenever the shader changes. */
export function customEffectShaderId(effect: Pick<CustomEffect, 'type' | 'shader'>): string {
  return `custom-fx/${effect.type.replace(/[^A-Za-z0-9_-]/g, '_')}/${hashString(effect.shader)}`;
}

export interface CustomEffectPrecompileCommand {
  type: 'precompile_shader';
  shader_id: string;
  stage: 'render';
  entry: string;
  language: typeof CUSTOM_EFFECT_LANGUAGE;
  label: string;
  source: string;
}

/** The command that has the core convert and register an effect's shader, or null if it can't be translated. */
export function buildCustomEffectPrecompileCommand(effect: CustomEffect): CustomEffectPrecompileCommand | null {
  const translation = customEffectTranslation(effect);
  if (translation instanceof CustomEffectTranslateError) return null;
  return {
    type: 'precompile_shader',
    shader_id: customEffectShaderId(effect),
    stage: 'render',
    entry: CUSTOM_EFFECT_FRAGMENT_ENTRY,
    language: CUSTOM_EFFECT_LANGUAGE,
    label: effect.label,
    source: translation.glsl,
  };
}

function colorFrom(value: unknown): number[] | null {
  if (Array.isArray(value) && value.length >= 3 && value.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    return value.slice(0, 4).map(Number);
  }
  if (typeof value === 'string') {
    const hex = value.trim().replace(/^#/, '');
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) {
      const parts = hex.match(/../g)!.map((p) => parseInt(p, 16) / 255);
      return parts.length === 3 ? [...parts, 1] : parts;
    }
  }
  return null;
}

export interface CustomEffectUniformInput {
  width: number;
  height: number;
  time: number;
  frameDelta: number;
  frameIndex: number;
  amount: number;
  mix: number;
  params: Record<string, unknown>;
}

/** The uniform block for one pass of a custom effect. */
export function packCustomEffectUniforms(effect: CustomEffect, input: CustomEffectUniformInput): number[] {
  const out = new Array<number>(CUSTOM_EFFECT_UNIFORM_FLOATS).fill(0);
  out[0] = input.width;
  out[1] = input.height;
  out[2] = input.time;
  out[3] = input.frameDelta;
  out[4] = 0;
  out[5] = input.amount;
  out[6] = Math.max(0, Math.min(1, input.mix));
  out[7] = input.frameIndex;
  // 8..23 reserved, 24..27 the content rect the core fills in.
  out[24] = 0; out[25] = 0; out[26] = 1; out[27] = 1;
  const translation = customEffectTranslation(effect);
  if (translation instanceof CustomEffectTranslateError) return out;
  const params = input.params;
  for (const u of translation.uniforms) {
    const base = 28 + u.slot * 4;
    let values: number[];
    switch (u.feed) {
      case 'resolution': values = [input.width, input.height]; break;
      case 'time': values = [input.time]; break;
      case 'time-delta': values = [input.frameDelta]; break;
      case 'frame': values = [input.frameIndex]; break;
      case 'audio-level': values = [Number(params.audioLevel) || 0]; break;
      case 'audio-beat': values = [Number(params.audioBeat) || 0]; break;
      default: {
        const raw = params[u.name];
        const fallback = effect.defaults[u.name];
        if (u.kind === 'vec3' || u.kind === 'vec4' || u.kind === 'vec2') {
          values = colorFrom(raw) ?? colorFrom(fallback) ?? [0, 0, 0, 1];
        } else if (typeof raw === 'number' && Number.isFinite(raw)) {
          values = [raw];
        } else if (typeof raw === 'boolean') {
          values = [raw ? 1 : 0];
        } else {
          values = [typeof fallback === 'number' ? fallback : 0];
        }
      }
    }
    for (let i = 0; i < Math.min(4, values.length); i++) out[base + i] = values[i];
  }
  return out;
}

/** The author's names for what the rewrite renamed, for error messages. */
const AUTHOR_NAMES: Array<[RegExp, string]> = [
  [/\bghost_frag_color\b/g, 'gl_FragColor'],
  [/\bghost_frag_coord\b/g, 'gl_FragCoord'],
  [/\bghost_texture2DLod\b/g, 'texture2DLod'],
  [/\bghost_texture2D\b/g, 'texture2D'],
  [/\bghost_user_main\b/g, 'main'],
];

/**
 * A readable warning from the core's report (`custom effect "Label": error: …`
 * followed by the compiler's source excerpt): the reason and the line it
 * points at, in the author's own names.
 */
export function customEffectErrorMessage(coreError: string): string {
  const lines = coreError.split('\n');
  const head = lines[0].replace(/^custom effect /, '').replace(/: error: /, ': ');
  const sourceLine = lines.find((line) => /^\s*\d+\s*│/.test(line));
  let code = sourceLine ? sourceLine.replace(/^\s*\d+\s*│\s?/, '').trim() : '';
  for (const [pattern, name] of AUTHOR_NAMES) code = code.replace(pattern, name);
  const where = code ? ` In: ${code.length > 140 ? `${code.slice(0, 137)}…` : code}` : '';
  return `Custom effect ${head}.${where} Its layers show the picture without it until a fixed file is imported.`;
}
