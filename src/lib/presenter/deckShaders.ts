/**
 * Animated slide backgrounds.
 *
 * A background is GLSL ES 3.00 that defines
 *     vec3 background(vec2 uv, float t)
 * where uv runs 0..1 across the slide and t is seconds (already scaled by
 * the backdrop's speed). It is colored from the deck's theme through
 * uniforms, so one background suits any brand:
 *     uBg       slide fill            uInk     text color
 *     uAccent   brand color          uAccent2 second brand color
 *     uRes      size in pixels
 * Helpers are in scope: hash(vec2), noise(vec2), fbm(vec2), rot(float),
 * aspectUv(vec2) (centred, aspect-corrected), and fwidth works.
 *
 * The same rules go to an AI model that writes a background for a brand
 * (deckAi.ts, the MCP tools), and every custom shader is compiled before it
 * is used (checkBackdropShader).
 */

import { DECK_SHADER_LIBRARY, DECK_SHADER_MOODS, type DeckMood } from './deckShaderLibrary';

export interface DeckShaderInfo { id: string; name: string; code: string; mood?: DeckMood }

export const SHADER_PRELUDE = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uBg;
uniform vec3 uAccent;
uniform vec3 uAccent2;
uniform vec3 uInk;
uniform float uIntensity;
uniform float uVignette;
uniform float uGrain;
uniform float uAlpha;
uniform float uSeeThrough;
uniform vec2 uOffset;
out vec4 fragColor;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
vec2 aspectUv(vec2 uv) { return vec2((uv.x - 0.5) * uRes.x / uRes.y, uv.y - 0.5); }
`;

export const SHADER_MAIN = `
void main() {
  // uRes is the whole stage; a page drawing one screen of it is offset to its part.
  vec2 uv = (gl_FragCoord.xy + uOffset) / uRes;
  vec3 c = background(uv, uTime);
  c = mix(uBg, c, uIntensity);
  vec2 q = uv - 0.5;
  // Capped at 16:9, so a very wide stage's outer screens are not darkened away.
  c *= 1.0 - uVignette * smoothstep(0.25, 0.95, length(q * vec2(min(uRes.x / uRes.y, 1.78) * 0.75, 1.0)));
  c += uGrain * (hash(gl_FragCoord.xy + uOffset + fract(uTime * 7.0) * 100.0) - 0.5) * 0.09;
  c = clamp(c, 0.0, 1.0);
  if (uSeeThrough > 0.5) {
    // Over the layers below: dark parts let them through.
    float a = clamp(max(c.r, max(c.g, c.b)) * 1.15, 0.0, 1.0) * uAlpha;
    fragColor = vec4(c * uAlpha, a);
  } else {
    fragColor = vec4(c * uAlpha, uAlpha);
  }
}
`;

const FIRST_SHADERS: readonly DeckShaderInfo[] = [
  {
    id: 'aurora',
    name: 'Aurora',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec3 col = uBg;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float y = 0.15 * sin(p.x * 1.6 + t * 0.25 + fi * 2.1) + 0.12 * fbm(vec2(p.x * 1.2 + fi * 3.0, t * 0.12)) - 0.05 + fi * 0.09;
    float d = p.y - y;
    float band = exp(-d * d * 38.0) * (0.6 + 0.4 * fbm(vec2(p.x * 3.0 + t * 0.2, fi)));
    float rays = 0.55 + 0.45 * noise(vec2(p.x * 14.0 + fi * 5.0, t * 0.4));
    vec3 c = mix(uAccent, uAccent2, 0.5 + 0.5 * sin(fi * 1.7 + p.x + t * 0.1));
    col += c * band * rays * (d > 0.0 ? 1.0 : 0.35) * 0.9;
  }
  return col;
}`,
  },
  {
    id: 'silk',
    name: 'Silk',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 1.6;
  vec2 q = vec2(fbm(p + vec2(0.0, t * 0.08)), fbm(p + vec2(5.2, 1.3) - t * 0.06));
  vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2) + t * 0.05), fbm(p + 3.0 * q + vec2(8.3, 2.8)));
  float f = fbm(p + 3.0 * r);
  vec3 col = mix(uBg, uAccent, smoothstep(0.2, 0.9, f));
  col = mix(col, uAccent2, smoothstep(0.35, 1.0, length(q)) * 0.7);
  col += uInk * pow(f, 5.0) * 0.25;
  return col;
}`,
  },
  {
    id: 'mesh',
    name: 'Mesh gradient',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec3 acc = vec3(0.0);
  float w = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec3 c = i == 0 ? uAccent : i == 1 ? uAccent2 : i == 2 ? mix(uAccent, uInk, 0.35) : mix(uBg, uAccent2, 0.6);
    vec2 center = 0.45 * vec2(sin(t * 0.17 + fi * 1.9), cos(t * 0.13 + fi * 2.7)) * vec2(uRes.x / uRes.y * 0.8, 0.8);
    float d = length(p - center);
    float k = exp(-d * d * 4.5);
    acc += c * k;
    w += k;
  }
  return mix(uBg, acc / max(w, 1e-3), clamp(w * 1.2, 0.0, 1.0));
}`,
  },
  {
    id: 'glow',
    name: 'Soft glow',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec2 c1 = vec2(0.35 * sin(t * 0.2), 0.18 * cos(t * 0.17) + 0.1);
  vec2 c2 = vec2(-0.4 * cos(t * 0.13), -0.2 * sin(t * 0.21));
  vec3 col = uBg;
  col += uAccent * 0.85 * exp(-length(p - c1) * 3.2);
  col += uAccent2 * 0.6 * exp(-length(p - c2) * 2.6);
  col += uInk * 0.04 * exp(-length(p) * 1.5);
  return col;
}`,
  },
  {
    id: 'horizon',
    name: 'Horizon grid',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float hz = -0.08;
  vec3 col = mix(uBg, uAccent2 * 0.35 + uBg * 0.6, smoothstep(-0.1, 0.5, p.y));
  if (p.y < hz) {
    float z = 0.35 / (hz - p.y + 0.001);
    vec2 g = vec2(p.x * z, z + t * 1.2);
    vec2 gl = abs(fract(g) - 0.5) / fwidth(g);
    float line = 1.0 - min(min(gl.x, gl.y), 1.0);
    col += uAccent * line * smoothstep(12.0, 1.0, z) * 0.9;
  }
  float sun = exp(-pow(length(p - vec2(0.0, hz + 0.12)) * 4.0, 2.0));
  col += mix(uAccent, uAccent2, 0.5) * sun * 0.7;
  col += uAccent * exp(-abs(p.y - hz) * 40.0) * 0.5;
  return col;
}`,
  },
  {
    id: 'bokeh',
    name: 'Bokeh',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec3 col = uBg + uAccent2 * 0.08 * (1.0 - uv.y);
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sc = 4.0 + fl * 3.0;
    vec2 g = p * sc + vec2(t * (0.05 + fl * 0.03), -t * 0.08 * (fl + 1.0));
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = hash(id + fl * 17.0);
    vec2 o = vec2(hash(id + 3.1) - 0.5, hash(id + 7.7) - 0.5) * 0.6;
    float d = length(f - o);
    float r = 0.05 + 0.12 * h / (fl + 1.0);
    float b = smoothstep(r, r * 0.6, d) * step(0.55, h);
    float tw = 0.6 + 0.4 * sin(t * 1.3 + h * 40.0);
    col += mix(uAccent, uAccent2, h) * b * tw * (0.6 - fl * 0.15);
  }
  return col;
}`,
  },
  {
    id: 'contours',
    name: 'Contours',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 2.2;
  float h = fbm(p * 1.1 + vec2(t * 0.05, -t * 0.03)) + 0.25 * fbm(p * 3.0 - t * 0.04);
  float v = h * 10.0;
  float w = fwidth(v);
  float line = 1.0 - smoothstep(0.0, w * 1.3, abs(fract(v - 0.5) - 0.5));
  vec3 col = uBg + mix(uAccent, uAccent2, smoothstep(0.3, 0.8, h)) * 0.08 * h;
  // Quieter toward the middle, where the words sit.
  float calm = mix(0.35, 1.0, smoothstep(0.15, 0.55, length(aspectUv(uv) * vec2(0.8, 1.2))));
  col = mix(col, mix(uAccent, uAccent2, h), line * 0.5 * calm);
  return col;
}`,
  },
  {
    id: 'ribbons',
    name: 'Ribbons',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec3 col = uBg;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float y = 0.2 * sin(p.x * (1.2 + fi * 0.25) + t * (0.3 + fi * 0.05) + fi) + (fi - 2.5) * 0.06;
    float d = abs(p.y - y);
    float glow = 0.004 / (d + 0.004) * 0.5 + exp(-d * 60.0) * 0.5;
    col += mix(uAccent, uAccent2, fi / 5.0) * glow * 0.35;
  }
  return col;
}`,
  },
  {
    id: 'liquid',
    name: 'Liquid',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 1.4;
  for (int i = 1; i < 5; i++) {
    float fi = float(i);
    p += vec2(0.6 / fi * sin(fi * p.y + t * 0.3 + 0.3 * fi), 0.6 / fi * cos(fi * p.x + t * 0.25 + 0.4 * fi));
  }
  float v = 0.5 + 0.5 * sin(p.x + p.y);
  vec3 col = mix(uBg, mix(uAccent, uAccent2, v), 0.85);
  col += uInk * pow(v, 12.0) * 0.35;
  return col;
}`,
  },
  {
    id: 'halftone',
    name: 'Halftone wave',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float cells = 48.0;
  vec2 g = p * cells;
  vec2 f = fract(g) - 0.5;
  vec2 c = (floor(g) + 0.5) / cells;
  float w = 0.5 + 0.5 * sin(length(c - vec2(0.2 * sin(t * 0.2), 0.1)) * 9.0 - t * 1.2) * cos(c.x * 3.0 + t * 0.3);
  float r = 0.08 + 0.38 * w;
  float dd = smoothstep(r, r - 0.08, length(f));
  return uBg + mix(uAccent, uAccent2, w) * dd * 0.55;
}`,
  },
  {
    id: 'beams',
    name: 'Light beams',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec2 d = p - vec2(0.0, 0.75);
  float a = atan(d.x, -d.y);
  float r = length(d);
  float beams = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    beams += pow(0.5 + 0.5 * sin(a * (7.0 + fi * 5.0) + t * (0.25 + fi * 0.1) + fi * 2.0), 6.0 + fi * 4.0);
  }
  beams *= exp(-r * 1.1) * smoothstep(1.3, 0.0, abs(a));
  vec3 col = uBg + mix(uAccent, uAccent2, 0.5 + 0.5 * sin(a * 2.0 + t * 0.2)) * beams * 0.55;
  col += uInk * 0.05 * fbm(p * 3.0 + t * 0.1) * exp(-r);
  return col;
}`,
  },
  {
    id: 'smoke',
    name: 'Smoke',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 2.0;
  float f = fbm(p + fbm(p + t * 0.07) * 1.5 - t * 0.03);
  float g = fbm(p * 2.0 - f + t * 0.05);
  vec3 col = mix(uBg, uAccent, smoothstep(0.35, 0.85, f) * 0.8);
  return mix(col, uAccent2, smoothstep(0.5, 0.9, g) * 0.45);
}`,
  },
  {
    id: 'gradient',
    name: 'Soft gradient',
    code: `vec3 background(vec2 uv, float t) {
  float k = uv.x * 0.6 + uv.y * 0.4 + 0.08 * sin(t * 0.2 + uv.y * 3.0);
  return mix(mix(uBg, uAccent, 0.55), mix(uBg, uAccent2, 0.7), smoothstep(0.0, 1.0, k));
}`,
  },
];

/** Every built-in background, each with its mood. */
export const DECK_SHADERS: readonly DeckShaderInfo[] = [
  ...FIRST_SHADERS.map((s) => ({ ...s, mood: DECK_SHADER_MOODS[s.id] ?? 'abstract' })),
  ...DECK_SHADER_LIBRARY,
];

export function deckShader(id: string | undefined): DeckShaderInfo | null {
  return DECK_SHADERS.find((s) => s.id === id) ?? null;
}

/** The whole fragment shader for a background body. */
export function backdropFragmentSource(code: string): string {
  return `${SHADER_PRELUDE}\n${code}\n${SHADER_MAIN}`;
}

export const BACKDROP_VERTEX_SOURCE = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

/** Rules a model follows when it writes a background. */
export const BACKDROP_SHADER_GUIDE = `A slide background is GLSL ES 3.00 defining exactly: vec3 background(vec2 uv, float t)
uv is 0..1 across the slide (0,0 bottom left); t is seconds. Return the color (0..1).
Color it from the deck's theme, never hard-coded colors: uBg (slide fill), uAccent, uAccent2 (brand colors), uInk (text color). uRes is the size in pixels.
Helpers already defined, do not redefine them: hash(vec2), noise(vec2), fbm(vec2), rot(float) -> mat2, aspectUv(vec2) -> centred aspect-corrected coordinates. fwidth is available.
Keep it calm behind text: slow motion (t * 0.05 to 0.4), mostly near uBg in the middle third where titles sit, no strobing, at most ~60 lines, no textures, loops of at most 6 iterations.
You may define your own helper functions before background(). Do not write main(), uniforms, #version or precision lines.`;

/** Simple checks before compiling, so the model is told something useful. */
export function lintBackdropShader(code: string): string | null {
  const body = String(code ?? '');
  if (!body.trim()) return 'The shader is empty.';
  if (body.length > 12000) return 'The shader is too long (over 12000 characters).';
  if (!/vec3\s+background\s*\(\s*vec2\s+\w+\s*,\s*float\s+\w+\s*\)/.test(body)) return 'It must define vec3 background(vec2 uv, float t).';
  if (/\bvoid\s+main\s*\(/.test(body)) return 'Do not write main(); only background() and helpers.';
  if (/#version|precision\s+(high|medium|low)p/.test(body)) return 'Do not write #version or precision lines.';
  if (/\buniform\b|\btexture\s*\(|\bsampler2D\b/.test(body)) return 'No uniforms or textures: use uBg, uAccent, uAccent2, uInk and the helpers.';
  return null;
}

let checkCanvas: HTMLCanvasElement | null = null;
let checkGl: WebGL2RenderingContext | null = null;

/**
 * Compile a background in this window. Returns null when it compiles, or the
 * compiler's message. Without WebGL 2 (tests), only the lint runs.
 */
export function checkBackdropShader(code: string): string | null {
  const lint = lintBackdropShader(code);
  if (lint) return lint;
  if (typeof document === 'undefined') return null;
  if (!checkGl) {
    checkCanvas = document.createElement('canvas');
    checkCanvas.width = checkCanvas.height = 4;
    checkGl = checkCanvas.getContext('webgl2');
  }
  const gl = checkGl;
  if (!gl) return null;
  const shader = gl.createShader(gl.FRAGMENT_SHADER);
  if (!shader) return null;
  gl.shaderSource(shader, backdropFragmentSource(code));
  gl.compileShader(shader);
  const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
  const log = ok ? null : (gl.getShaderInfoLog(shader) || 'The shader did not compile.');
  gl.deleteShader(shader);
  if (!log) return null;
  // Line numbers in the log count from the prelude; give them from the body.
  const offset = SHADER_PRELUDE.split('\n').length;
  return log.replace(/ERROR:\s*0:(\d+)/g, (_m, n) => `ERROR: line ${Math.max(1, Number(n) - offset)}`).trim().slice(0, 1200);
}

/** A still of a background in a theme's colors, as a data URL, for pickers. */
export function backdropThumbnail(code: string, colors: { bg: string; ink: string; accent: string; accent2: string }, width = 192, height = 108, time = 4, look: { intensity?: number; vignette?: number; grain?: number } = {}): string | null {
  const shared = thumbContext();
  if (!shared) return null;
  const { canvas, gl } = shared;
  canvas.width = width;
  canvas.height = height;
  let program = thumbPrograms.get(code);
  if (program === undefined) {
    program = linkBackdrop(gl, code);
    thumbPrograms.set(code, program);
  }
  if (!program) return null;
  drawBackdrop(gl, program, { width, height, time, ...colors, intensity: look.intensity ?? 1, vignette: look.vignette ?? 0.25, grain: look.grain ?? 0, alpha: 1, seeThrough: false });
  return canvas.toDataURL('image/jpeg', 0.85);
}

// One canvas and GPU context for every still, and each background compiled
// once: picking a brand color redraws forty stills without forty contexts.
let thumbShared: { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext; buffer: WebGLBuffer | null } | null = null;
const thumbPrograms = new Map<string, WebGLProgram | null>();
function thumbContext() {
  if (thumbShared && !thumbShared.gl.isContextLost()) return thumbShared;
  if (typeof document === 'undefined') return null;
  thumbPrograms.clear();
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
  if (!gl) return null;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); thumbShared = null; });
  thumbShared = { canvas, gl, buffer: null };
  return thumbShared;
}

function linkBackdrop(gl: WebGL2RenderingContext, code: string): WebGLProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER)!;
  gl.shaderSource(vs, BACKDROP_VERTEX_SOURCE);
  gl.compileShader(vs);
  const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(fs, backdropFragmentSource(code));
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) return null;
  const program = gl.createProgram()!;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'aPos');
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = String(hex ?? '').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = parseInt(full || '000000', 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function drawBackdrop(gl: WebGL2RenderingContext, program: WebGLProgram, o: {
  width: number; height: number; time: number; bg: string; ink: string; accent: string; accent2: string;
  intensity: number; vignette: number; grain: number; alpha: number; seeThrough: boolean;
}) {
  // The shared context keeps one triangle buffer.
  const own = thumbShared?.gl === gl ? thumbShared : null;
  const buffer = own?.buffer ?? gl.createBuffer();
  if (own) own.buffer = buffer;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, o.width, o.height);
  gl.useProgram(program);
  const u = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform2f(u('uRes'), o.width, o.height);
  gl.uniform1f(u('uTime'), o.time);
  gl.uniform3fv(u('uBg'), hexToRgb(o.bg === 'transparent' ? '#000000' : o.bg));
  gl.uniform3fv(u('uInk'), hexToRgb(o.ink));
  gl.uniform3fv(u('uAccent'), hexToRgb(o.accent));
  gl.uniform3fv(u('uAccent2'), hexToRgb(o.accent2));
  gl.uniform1f(u('uIntensity'), o.intensity);
  gl.uniform1f(u('uVignette'), o.vignette);
  gl.uniform1f(u('uGrain'), o.grain);
  gl.uniform1f(u('uAlpha'), o.alpha);
  gl.uniform1f(u('uSeeThrough'), o.seeThrough ? 1 : 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
