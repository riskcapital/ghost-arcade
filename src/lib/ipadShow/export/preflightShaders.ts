/**
 * Export for iPad, pre-flight: will a package's own shader draw on the iPad?
 *
 * The iPad compiles a shader it does not have in its library from the source the package
 * carries, in WebGL 1, after preparing it the way its renderer does: multi-pass buffers
 * declared, the derivatives extension switched on, the audio breathing added, all on top of
 * the shared ISF parser (`src/lib/isf/parser.ts`). The desktop repeats that preparation and
 * compiles the result in a hidden WebGL 1 canvas, so a shader that will not draw is caught
 * before the export (spec 3.2 rule 4).
 *
 * The preparation mirrors the iPad renderer's `loadShaderSource` and its multi-pass helpers.
 * The compiler is injectable (`ShaderCompiler`) so tests run without a GPU.
 */
import { parseISF } from '../../isf/parser';

/** Compiles a vertex and fragment shader pair and links them. */
export interface ShaderCompiler {
  compile(vertex: string, fragment: string): { ok: true } | { ok: false; log: string };
  /** True when the context can switch on OES_standard_derivatives (every iPad can). */
  readonly derivatives: boolean;
}

export type ShaderCheckStatus = 'library' | 'heavy' | 'ok' | 'failed' | 'uncertain';

export interface ShaderCheck {
  status: ShaderCheckStatus;
  /** failed: the compiler's first line (kept in report.json, never shown). */
  message?: string;
  /** uncertain: why ('not-checked', 'no-source', 'float-buffers', 'long-loop', 'derivatives'). */
  reasons?: string[];
}

// ── The iPad renderer's preparation ─────────────────────────────────────

const VERTEX_SHADER = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 1.0);
}
`;

interface PassSpec { target?: string; persistent: boolean; float: boolean }

function passSpecs(metadata: { PASSES?: unknown }): PassSpec[] {
  if (!Array.isArray(metadata.PASSES) || !metadata.PASSES.length) return [];
  return metadata.PASSES.map((raw) => {
    const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const target = typeof p.TARGET === 'string' && /^[A-Za-z_]\w*$/.test(p.TARGET) ? p.TARGET : undefined;
    return { target, persistent: p.PERSISTENT === true, float: p.FLOAT === true };
  });
}

function passTargets(specs: PassSpec[]): PassSpec[] {
  const seen = new Map<string, PassSpec>();
  for (const s of specs) if (s.target) {
    const known = seen.get(s.target);
    if (known) { known.persistent ||= s.persistent; known.float ||= s.float; } else seen.set(s.target, { ...s });
  }
  return [...seen.values()];
}

function rewriteCalls(glsl: string, name: string, replace: (args: string[]) => string | null): string {
  const pattern = new RegExp(`\\b${name}\\s*\\(`, 'g');
  let out = '', last = 0, m: RegExpExecArray | null;
  while ((m = pattern.exec(glsl))) {
    if (/\b(?:vec[234]|float|int|void|bool)\s+$/.test(glsl.slice(Math.max(0, m.index - 12), m.index))) continue;
    let depth = 1, i = m.index + m[0].length;
    const args: string[] = [];
    let start = i;
    for (; i < glsl.length && depth > 0; i++) {
      const c = glsl[i];
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) args.push(glsl.slice(start, i)); }
      else if (c === ',' && depth === 1) { args.push(glsl.slice(start, i)); start = i + 1; }
    }
    if (depth !== 0) break;
    const replaced = replace(args.map((a) => a.trim()));
    if (replaced === null) continue;
    out += glsl.slice(last, m.index) + replaced;
    last = i;
    pattern.lastIndex = i;
  }
  return out + glsl.slice(last);
}

function rewriteBufferMacros(source: string, targets: string[]): string {
  const known = new Set(targets);
  let out = rewriteCalls(source, 'IMG_SIZE', ([img]) => (known.has(img) ? `_${img}_imgSize` : null));
  out = rewriteCalls(out, 'IMG_THIS_PIXEL', ([img]) => (known.has(img) ? `texture2D(${img}, isf_FragNormCoord)` : null));
  out = rewriteCalls(out, 'IMG_THIS_NORM_PIXEL', ([img]) => (known.has(img) ? `texture2D(${img}, isf_FragNormCoord)` : null));
  out = rewriteCalls(out, 'IMG_PIXEL', ([img, coord]) => (known.has(img) && coord ? `texture2D(${img}, (${coord}) / _${img}_imgSize)` : null));
  return out;
}

const PRECISION = /precision\s+(?:highp|mediump|lowp)\s+float\s*;/;

function afterPrecision(glsl: string, text: string): string {
  const p = PRECISION.exec(glsl);
  const at = p ? p.index + p[0].length : 0;
  return glsl.slice(0, at) + '\n' + text + glsl.slice(at);
}

function declarePasses(glsl: string, targets: string[]): string {
  const lines: string[] = [];
  if (!/uniform\s+int\s+PASSINDEX\s*;/.test(glsl)) lines.push('uniform int PASSINDEX;');
  for (const t of targets) {
    if (!new RegExp(`uniform\\s+sampler2D\\s+${t}\\s*;`).test(glsl)) lines.push(`uniform sampler2D ${t};`);
    if (!new RegExp(`uniform\\s+vec2\\s+_${t}_imgSize\\s*;`).test(glsl)) lines.push(`uniform vec2 _${t}_imgSize;`);
  }
  return lines.length ? afterPrecision(glsl, lines.join('\n') + '\n') : glsl;
}

const BAND_CLOCKS = ['audioBassTime', 'audioMidTime', 'audioHighTime', 'audioLevelTime', 'audioBeatTime'];

function injectBreath(glsl: string): string {
  const mainRe = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
  if (!mainRe.test(glsl)) return glsl;
  let out = glsl.replace(/\bgl_FragCoord\b/g, 'ga_FragCoord');
  const declarations = '\nuniform vec4 gaBreath;\nuniform vec3 gaTint;\nvec4 ga_FragCoord;\n';
  if (PRECISION.test(out)) out = afterPrecision(out, declarations);
  else {
    const directives = /^(?:\s*#(?:version|extension)[^\n]*\n)*/.exec(out)![0];
    out = directives + declarations + out.slice(directives.length);
  }
  const main = mainRe.exec(out)!;
  const setup = `
  {
    vec2 gaC = RENDERSIZE * 0.5;
    vec2 gaP = gl_FragCoord.xy - gaC;
    float gaS = sin(gaBreath.y), gaK = cos(gaBreath.y);
    gaP = vec2(gaK * gaP.x - gaS * gaP.y, gaS * gaP.x + gaK * gaP.y) / (1.0 + gaBreath.x);
    ga_FragCoord = vec4(gaC + gaP, gl_FragCoord.zw);
  }
`;
  out = out.slice(0, main.index + main[0].length) + setup + out.slice(main.index + main[0].length);
  const last = out.lastIndexOf('}');
  return out.slice(0, last) + '\n  gl_FragColor.rgb *= (1.0 + gaBreath.z) * gaTint;\n' + out.slice(last);
}

function declareBandClocks(glsl: string): string {
  const used = BAND_CLOCKS.filter((name) => new RegExp(`\\b${name}\\b`).test(glsl) && !new RegExp(`uniform\\s+float\\s+${name}\\b`).test(glsl));
  if (!used.length) return glsl;
  const declarations = used.map((name) => `uniform float ${name};`).join('\n') + '\n';
  return PRECISION.test(glsl) ? afterPrecision(glsl, declarations) : declarations + glsl;
}

export interface PreparedShader {
  vertex: string;
  fragment: string;
  usesDerivatives: boolean;
  /** Things that compile here but may still not draw on an iPad. */
  doubts: string[];
}

/** The source as the iPad renderer hands it to WebGL 1. */
export function prepareShaderForIpad(source: string): PreparedShader {
  const header = source.match(/\/\*\s*(\{[\s\S]*?\})\s*\*\//);
  let specs: PassSpec[];
  try { specs = header ? passSpecs(JSON.parse(header[1])) : []; } catch { specs = []; }
  const targets = passTargets(specs);
  let src = source;
  if (targets.length) src = rewriteBufferMacros(src, targets.map((t) => t.target!));
  let frag = parseISF(src).fragmentShader;
  if (specs.length) frag = declarePasses(frag, targets.map((t) => t.target!));
  const usesDerivatives = /\b(fwidth|dFdx|dFdy)\s*\(/.test(frag);
  if (usesDerivatives) {
    frag = frag.replace(/^\s*#extension GL_OES_standard_derivatives[^\n]*\n/gm, '');
    frag = '#extension GL_OES_standard_derivatives : enable\n' + frag;
  }
  frag = declareBandClocks(injectBreath(frag));
  const doubts: string[] = [];
  // Float buffers: iPads store them as half floats at best; state can drift or clip.
  if (specs.some((s) => s.float) || targets.some((t) => t.float)) doubts.push('float-buffers');
  // A very long fixed loop compiles but can stall the iPad's GPU.
  for (const m of frag.matchAll(/for\s*\(\s*int\s+\w+\s*=\s*-?\d+\s*;\s*\w+\s*<=?\s*(\d+)\s*;/g)) {
    if (Number(m[1]) >= 1024) { doubts.push('long-loop'); break; }
  }
  return { vertex: VERTEX_SHADER, fragment: frag, usesDerivatives, doubts };
}

// ── Checking ────────────────────────────────────────────────────────────

const firstLine = (log: string) => (log.split('\n').map((l) => l.trim()).find(Boolean) ?? 'The shader did not compile').slice(0, 200);

const cache = new Map<string, ShaderCheck>();
const CACHE_LIMIT = 256;

/** Prepare and compile one shader source. Results are kept per source, so a live report is cheap. */
export function checkShaderSource(source: string, compiler: ShaderCompiler | null): ShaderCheck {
  if (!compiler) return { status: 'uncertain', reasons: ['not-checked'] };
  const hit = cache.get(source);
  if (hit && compilerCacheOwner.get(compiler) === true) return hit;
  let result: ShaderCheck;
  try {
    const prepared = prepareShaderForIpad(source);
    if (prepared.usesDerivatives && !compiler.derivatives) {
      result = { status: 'uncertain', reasons: ['derivatives'] };
    } else {
      const compiled = compiler.compile(prepared.vertex, prepared.fragment);
      if (!compiled.ok) result = { status: 'failed', message: firstLine(compiled.log) };
      else if (prepared.doubts.length) result = { status: 'uncertain', reasons: prepared.doubts };
      else result = { status: 'ok' };
    }
  } catch (err) {
    result = { status: 'failed', message: firstLine(err instanceof Error ? err.message : String(err)) };
  }
  if (compilerCacheOwner.get(compiler) === true) {
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(source, result);
  }
  return result;
}

/** Only the app's own WebGL compiler shares the cache; injected test compilers never do. */
const compilerCacheOwner = new WeakMap<ShaderCompiler, boolean>();

let shared: ShaderCompiler | null | undefined;

/**
 * The desktop's hidden WebGL 1 compiler (one canvas for the app's lifetime), or null when this
 * process has no WebGL (tests, a GPU-less session): shaders are then reported as unchecked.
 */
export function webgl1ShaderCompiler(): ShaderCompiler | null {
  if (shared !== undefined) return shared;
  shared = null;
  try {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 4;
    const gl = canvas.getContext('webgl', { premultipliedAlpha: false, antialias: false });
    if (!gl) return null;
    const derivatives = !!gl.getExtension('OES_standard_derivatives');
    const stage = (type: number, text: string): { shader: WebGLShader | null; log: string } => {
      const shader = gl.createShader(type);
      if (!shader) return { shader: null, log: 'The graphics card could not make a shader' };
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return { shader, log: '' };
      const log = gl.getShaderInfoLog(shader) || 'The shader did not compile';
      gl.deleteShader(shader);
      return { shader: null, log };
    };
    const compiler: ShaderCompiler = {
      derivatives,
      compile(vertex, fragment) {
        if (gl.isContextLost()) return { ok: false, log: 'The graphics card was reset' };
        const v = stage(gl.VERTEX_SHADER, vertex);
        if (!v.shader) return { ok: false, log: v.log };
        const f = stage(gl.FRAGMENT_SHADER, fragment);
        if (!f.shader) { gl.deleteShader(v.shader); return { ok: false, log: f.log }; }
        const program = gl.createProgram();
        if (!program) { gl.deleteShader(v.shader); gl.deleteShader(f.shader); return { ok: false, log: 'The graphics card could not link the shader' }; }
        gl.attachShader(program, v.shader);
        gl.attachShader(program, f.shader);
        gl.linkProgram(program);
        const linked = !!gl.getProgramParameter(program, gl.LINK_STATUS);
        const log = linked ? '' : gl.getProgramInfoLog(program) || 'The shader did not link';
        gl.deleteProgram(program);
        gl.deleteShader(v.shader);
        gl.deleteShader(f.shader);
        return linked ? { ok: true } : { ok: false, log };
      },
    };
    compilerCacheOwner.set(compiler, true);
    shared = compiler;
  } catch {
    shared = null;
  }
  return shared;
}
