import { get } from 'svelte/store';
import { project } from '../../stores/layers';
import { shaderLibrary } from '../../stores/shaderLibrary';
import { parseISF } from '../../isf/parser';
import type { ISFInputDef, MediaSource } from '../../types';
import { getNativeRendererStatus, submitNativeRendererCommands } from '../../api/native-renderer';
import { saveProblem } from '../../sketchEditor/sketchSource';
import { jsAnimationFromHtml } from '../../renderer/jsAnimationPage';
import { mcpSketchOrigin, trialRunJSAnimation } from '../../renderer/js-animation';
import { describeShaderInputs, type ShaderValue } from '../agentSurface';
import type { McpToolResult } from '../mcpTools';
import { fail, layerById, layerIds, newLayerIdSince, ok, oneStep } from './common';

/**
 * Custom ISF shaders, Three.js scenes and p5.js sketches for AI clients:
 * check, install into the user's library (the same store the media tray's
 * "Add files" uses), and put on a layer.
 *
 * An ISF is checked three ways: its JSON header, a GLSL compile of the
 * fragment shader the app builds from it, and the render core's own parse
 * (the core draws every shader, so its verdict is the one that matters).
 * A sketch gets a syntax check and then a short run in a hidden page.
 */

export const CODE_TOOL_NAMES = ['check_custom_code', 'install_custom_code'] as const;

type Kind = 'isf' | 'threejs' | 'p5';
const MAX_CODE = 400_000;

export interface CodeDiagnostic { stage: 'header' | 'glsl' | 'core' | 'syntax' | 'runtime'; line?: number | null; message: string }
export interface CodeCheck { ok: boolean; diagnostics: CodeDiagnostic[]; notes: string[]; inputs?: ISFInputDef[]; html?: string }

function hash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// ── ISF ─────────────────────────────────────────────────────────────────

let gl: WebGL2RenderingContext | WebGLRenderingContext | null = null;
function glContext() {
  if (gl || typeof document === 'undefined') return gl;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGL2RenderingContext | WebGLRenderingContext | null;
  return gl;
}

/** The line of `code` a line of the built fragment shader came from, matched by text. */
function sourceLine(code: string, built: string, builtLine: number): number | null {
  const text = built.split('\n')[builtLine - 1]?.trim();
  if (!text) return null;
  const lines = code.split('\n');
  const hits = lines.map((l, i) => (l.trim() === text ? i + 1 : 0)).filter(Boolean);
  return hits.length ? hits[0] : null;
}

export function checkIsfHeader(code: string): { inputs?: ISFInputDef[]; fragment?: string; problem?: string } {
  if (!/^\s*\/\*\s*\{/.test(code)) return { problem: 'An ISF shader starts with its JSON header in a comment: /*{ "INPUTS": [ … ] }*/' };
  const end = code.indexOf('}*/');
  if (end < 0) return { problem: 'The JSON header is not closed with }*/' };
  const json = code.slice(code.indexOf('{'), end + 1);
  try {
    const header = JSON.parse(json);
    if (header.INPUTS !== undefined && !Array.isArray(header.INPUTS)) return { problem: 'INPUTS must be a list' };
  } catch (err) {
    return { problem: `The JSON header is not valid JSON: ${(err as Error).message}` };
  }
  try {
    const parsed = parseISF(code);
    return { inputs: parsed.metadata.INPUTS as ISFInputDef[], fragment: parsed.fragmentShader };
  } catch (err) {
    return { problem: `The header cannot be read: ${(err as Error).message}` };
  }
}

async function coreParse(code: string): Promise<{ checked: boolean; error?: string }> {
  const id = `mcp-check:${hash(code)}`;
  try {
    await submitNativeRendererCommands([{ type: 'precompile_shader', shader_id: id, stage: 'pixel', source: code, entry: 'main' }]);
    const status = await getNativeRendererStatus();
    const last = status?.last_shader_error ?? '';
    if (last.startsWith(id + ':')) return { checked: true, error: last.slice(id.length + 1).replace(/; no browser fallback is allowed$/, '').trim() };
    return { checked: true };
  } catch {
    return { checked: false };
  }
}

async function checkIsf(code: string): Promise<CodeCheck> {
  const out: CodeCheck = { ok: false, diagnostics: [], notes: [] };
  const header = checkIsfHeader(code);
  if (header.problem) { out.diagnostics.push({ stage: 'header', line: 1, message: header.problem }); return out; }
  out.inputs = header.inputs;

  const context = glContext();
  if (context && header.fragment) {
    const shader = context.createShader(context.FRAGMENT_SHADER);
    if (shader) {
      context.shaderSource(shader, header.fragment);
      context.compileShader(shader);
      if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
        const log = context.getShaderInfoLog(shader) ?? 'compile failed';
        // The log ends in a NUL on some drivers; keep only real lines.
        for (const row of log.replace(/\0/g, '').split('\n').filter((l) => l.trim())) {
          const m = /ERROR:\s*\d+:(\d+):\s*(.*)/.exec(row);
          out.diagnostics.push({ stage: 'glsl', line: m ? sourceLine(code, header.fragment, Number(m[1])) : null, message: (m ? m[2] : row).trim() });
        }
      }
      context.deleteShader(shader);
    }
  } else {
    out.notes.push('No GLSL context here; only the render core checked it.');
  }

  const core = await coreParse(code);
  if (!core.checked) out.notes.push('The render core is not running, so its parse was skipped.');
  else if (core.error) {
    const line = /line\s+(\d+)/i.exec(core.error);
    const message = core.error.replace(/^native GLSL\/ISF parse probe failed:\s*/, '').replace(/,?\s*meta: Span \{[^}]*\}/, '');
    out.diagnostics.push({ stage: 'core', line: line ? Number(line[1]) : null, message: message.slice(0, 600) });
  }
  out.ok = out.diagnostics.length === 0;
  return out;
}

// ── Three.js / p5.js ────────────────────────────────────────────────────

/** A whole page, as the app plays it: bare code is wrapped in the standard page. */
export function sketchPage(kind: 'threejs' | 'p5', code: string): string {
  if (/<(html|script|body)\b/i.test(code)) return code;
  if (kind === 'p5') {
    return `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<style>html,body{margin:0;height:100%;overflow:hidden;background:#000}canvas{display:block}</style>\n<script src="https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.11.0/p5.min.js"></script>\n</head>\n<body>\n<script>\n${code}\n</script>\n</body>\n</html>\n`;
  }
  return `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<style>html,body{margin:0;height:100%;overflow:hidden;background:#000}canvas{display:block}</style>\n</head>\n<body>\n<script type="module">\nimport * as THREE from 'three';\n${code}\n</script>\n</body>\n</html>\n`;
}

function scriptsOf(html: string): Array<{ text: string; firstLine: number }> {
  const out: Array<{ text: string; firstLine: number }> = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (/\bsrc\s*=/.test(m[1])) continue;
    const before = html.slice(0, m.index + m[0].indexOf('>') + 1);
    out.push({ text: m[2], firstLine: before.split('\n').length });
  }
  return out;
}

async function checkSketch(kind: 'threejs' | 'p5', code: string, trial = true): Promise<CodeCheck> {
  const out: CodeCheck = { ok: false, diagnostics: [], notes: [] };
  const html = sketchPage(kind, code);
  out.html = html;
  const detected = jsAnimationFromHtml(html).animationType;
  if ((kind === 'p5') !== (detected === 'p5js')) {
    out.diagnostics.push({ stage: 'syntax', line: null, message: kind === 'p5' ? 'This does not look like a p5.js sketch (no p5 script tag or new p5()).' : 'This looks like a p5.js sketch; use kind p5.' });
    return out;
  }
  for (const script of scriptsOf(html)) {
    const problem = saveProblem(script.text, 'js');
    if (problem) out.diagnostics.push({ stage: 'syntax', line: problem.line !== null ? script.firstLine + problem.line - 1 : null, message: problem.message });
  }
  if (!out.diagnostics.length && trial) {
    // Walled like a community page: no network, no permissions, a strict CSP.
    const errors = await trialRunJSAnimation({ ...jsAnimationFromHtml(html), origin: mcpSketchOrigin('Check') }, 1500).catch((err) => [{ message: String(err), line: null }]);
    for (const e of errors) out.diagnostics.push({ stage: 'runtime', line: (e as { line?: number | null }).line ?? null, message: e.message });
  }
  // Bare code was wrapped in a page: count lines in the code that was sent.
  const offset = html === code ? 0 : html.slice(0, html.indexOf(code)).split('\n').length - 1;
  if (offset) for (const d of out.diagnostics) if (typeof d.line === 'number') d.line = Math.max(1, d.line - offset);
  out.ok = out.diagnostics.length === 0;
  return out;
}

export async function checkCode(kind: Kind, code: string): Promise<CodeCheck> {
  return kind === 'isf' ? checkIsf(code) : checkSketch(kind, code);
}

function readKind(raw: unknown): Kind | null {
  return raw === 'isf' || raw === 'threejs' || raw === 'p5' ? raw : null;
}

// ── Tools ───────────────────────────────────────────────────────────────

async function checkTool(input: Record<string, unknown>): Promise<McpToolResult> {
  const kind = readKind(input.kind);
  if (!kind) return fail('kind must be isf, threejs or p5.');
  const code = typeof input.code === 'string' ? input.code : '';
  if (!code.trim()) return fail('code is empty.');
  if (code.length > MAX_CODE) return fail(`code is over ${MAX_CODE} characters.`);
  const result = await checkCode(kind, code);
  const body = {
    ok: result.ok,
    diagnostics: result.diagnostics,
    ...(result.notes.length ? { notes: result.notes } : {}),
    ...(result.inputs ? { inputs: describeShaderInputs(result.inputs, undefined) } : {}),
  };
  return result.ok ? ok(body) : { text: JSON.stringify(body, null, 1), isError: true };
}

const LIBRARY_TYPE: Record<Kind, 'shader-isf' | 'threejs' | 'p5js'> = { isf: 'shader-isf', threejs: 'threejs', p5: 'p5js' };

async function installTool(input: Record<string, unknown>): Promise<McpToolResult> {
  const kind = readKind(input.kind);
  if (!kind) return fail('kind must be isf, threejs or p5.');
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : '';
  if (!name) return fail('name is required.');
  const code = typeof input.code === 'string' ? input.code : '';
  if (!code.trim()) return fail('code is empty.');
  if (code.length > MAX_CODE) return fail(`code is over ${MAX_CODE} characters.`);

  const assign = typeof input.assignToLayerId === 'string' ? input.assignToLayerId : '';
  const target = assign && assign !== 'new' ? layerById(assign) : null;
  if (assign && assign !== 'new' && (!target || (target.type !== 'media' && target.type !== 'group'))) {
    return fail('assignToLayerId must be a media layer id, or "new".');
  }

  const type = LIBRARY_TYPE[kind];
  const existing = get(shaderLibrary).shaders.find((s) => s.name === name && s.type === type && s.source !== 'cloud');
  if (existing && input.overwrite !== true) return fail(`Your library already has a ${kind} called "${name}". Pass overwrite: true to replace it, or pick another name.`);
  // Only what an agent installed may be replaced: the person's own code is never overwritten.
  if (existing && !existing.tags?.includes('mcp')) return fail(`"${name}" in the library is the person's own ${kind}, not one an agent installed: pick another name.`);

  const check = await checkCode(kind, code);
  if (!check.ok) return fail('Not installed: the code did not pass its check.', { diagnostics: check.diagnostics, notes: check.notes });
  const stored = kind === 'isf' ? code : check.html!;
  const description = typeof input.description === 'string' ? input.description.slice(0, 400) : 'Made by an AI client over MCP.';

  let id: string;
  if (existing) {
    shaderLibrary.updateShader(existing.id, { code: stored, description });
    id = existing.id;
  } else {
    id = shaderLibrary.addShader({ name, description, type, code: stored, tags: ['user-added', 'mcp'], source: 'user' }).id;
  }

  let layerId: string | null = null;
  if (assign) {
    let source: MediaSource;
    if (kind === 'isf') {
      const inputs = check.inputs ?? [];
      const values: Record<string, ShaderValue> = {};
      for (const i of inputs) if (i.DEFAULT !== undefined && typeof i.DEFAULT !== 'string') values[i.NAME] = i.DEFAULT as ShaderValue;
      source = {
        id: `mcp:${id}-${crypto.randomUUID().slice(0, 13)}`, type: 'shader', src: `library-shader:${id}`, name,
        shaderCode: stored, shaderInputs: inputs, shaderValues: values, shaderImageInputs: {},
      } as MediaSource;
    } else {
      source = { id: `mcp-js-${crypto.randomUUID().slice(0, 13)}`, type: type as 'threejs', src: `library-shader:${id}`, name, jsAnimation: { ...jsAnimationFromHtml(stored), origin: mcpSketchOrigin(name) } } as unknown as MediaSource;
    }
    oneStep(() => {
      if (assign === 'new') {
        const before = layerIds();
        project.addLayer(name, 'media');
        layerId = newLayerIdSince(before);
      } else {
        layerId = target!.id;
      }
      if (layerId) project.setLayerSource(layerId, source);
    });
    if (!layerId) return ok({ ref: `library:${id}`, installed: true, assigned: false, note: 'Installed, but no layer could be added (the layer limit may be reached).' });
  }
  return ok({
    ref: `library:${id}`, installed: true, replaced: !!existing,
    ...(layerId ? { layerId } : {}),
    ...(check.notes.length ? { notes: check.notes } : {}),
    ...(check.inputs ? { inputs: describeShaderInputs(check.inputs, undefined) } : {}),
  });
}

export function isCodeTool(name: string): boolean {
  return (CODE_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeCodeTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  switch (name) {
    case 'check_custom_code': return checkTool(input);
    case 'install_custom_code': return installTool(input);
    default: return fail(`Unknown tool: ${name}`);
  }
}

/** For list_media_library: the user's library items of one kind. */
export function libraryItems(type: 'shader-isf' | 'threejs' | 'p5js') {
  return get(shaderLibrary).shaders.filter((s) => s.type === type);
}
