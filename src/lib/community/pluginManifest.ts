/**
 * Community plugins: one JavaScript file that starts with a JSON manifest in
 * a comment, the way an ISF shader starts with its header.
 *
 *   /*{ "ghostPlugin": 1, "name": "…", "capabilities": ["audio"], "params": [ … ] }*\/
 *   ghost.plugin({ setup(g) { … }, frame(g) { … }, resize(g) { … } });
 *
 * The app reads the manifest from the file itself (for a catalog item, from
 * the hash-checked download), never from the catalog's listing copy. The
 * file runs in a sandboxed offscreen host (electron/js-plugin-page.js) that
 * hands it only what the manifest declares. These rules match the website's
 * own copy (ghostarcade.live checks a plugin with them when it is submitted);
 * keep the two the same.
 */
import type { JSAnimationOrigin, JSAnimationSource } from '../types';

export const PLUGIN_API = 1;
export const PLUGIN_MAX_BYTES = 256 * 1024;
export const PLUGIN_MAX_PARAMS = 24;
export const PLUGIN_CAPABILITIES = ['audio', 'midi', 'time'] as const;
export type PluginCapability = (typeof PLUGIN_CAPABILITIES)[number];
export const PLUGIN_PARAM_TYPES = ['float', 'int', 'bool', 'color', 'choice'] as const;
export type PluginParamType = (typeof PLUGIN_PARAM_TYPES)[number];

export type PluginParam =
  | { name: string; label: string; type: 'float' | 'int'; min: number; max: number; default: number; step?: number }
  | { name: string; label: string; type: 'bool'; default: boolean }
  | { name: string; label: string; type: 'color'; default: string }
  | { name: string; label: string; type: 'choice'; options: string[]; default: string };

export interface PluginManifest {
  ghostPlugin: number;
  name: string;
  description: string;
  capabilities: PluginCapability[];
  params: PluginParam[];
}

/** What the catalog lists for a plugin entry. */
export interface CatalogPluginInfo {
  api: number;
  capabilities: PluginCapability[];
  params: PluginParam[];
}

const HEADER = /^\s*\/\*\s*(\{[\s\S]*?\})\s*\*\//;
const PARAM_NAME = /^[a-z][a-zA-Z0-9_]{0,31}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const MANIFEST_FIELDS = new Set(['ghostPlugin', 'name', 'description', 'capabilities', 'params']);
const PARAM_FIELDS = new Set(['name', 'label', 'type', 'min', 'max', 'step', 'default', 'options']);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isShort = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

function checkParam(p: unknown, i: number): { ok: true; param: PluginParam } | { ok: false; error: string } {
  const where = `params[${i}]`;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { ok: false, error: `${where} must be an object` };
  const o = p as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!PARAM_FIELDS.has(k)) return { ok: false, error: `${where}: unknown field "${k}"` };
  if (typeof o.name !== 'string' || !PARAM_NAME.test(o.name)) return { ok: false, error: `${where}: "name" must start with a lowercase letter and use letters, digits or _ (up to 32)` };
  if (!isShort(o.label, 40)) return { ok: false, error: `${where}: "label" must be a short label (up to 40 characters)` };
  const base = { name: o.name, label: o.label.trim() };
  switch (o.type) {
    case 'float':
    case 'int': {
      if (!isNum(o.min) || !isNum(o.max) || !isNum(o.default)) return { ok: false, error: `${where}: a ${o.type} needs numeric "min", "max" and "default"` };
      if (o.min >= o.max) return { ok: false, error: `${where}: "min" must be below "max"` };
      if (o.default < o.min || o.default > o.max) return { ok: false, error: `${where}: "default" must be between "min" and "max"` };
      if (o.type === 'int' && ![o.min, o.max, o.default].every(Number.isInteger)) return { ok: false, error: `${where}: an int uses whole numbers` };
      if (o.step !== undefined && (!isNum(o.step) || o.step <= 0)) return { ok: false, error: `${where}: "step" must be a positive number` };
      if (o.options !== undefined) return { ok: false, error: `${where}: only a choice has "options"` };
      return { ok: true, param: { ...base, type: o.type, min: o.min, max: o.max, default: o.default, ...(o.step !== undefined ? { step: o.step as number } : {}) } };
    }
    case 'bool':
      if (typeof o.default !== 'boolean') return { ok: false, error: `${where}: a bool needs "default": true or false` };
      if (o.min !== undefined || o.max !== undefined || o.step !== undefined || o.options !== undefined) return { ok: false, error: `${where}: a bool has only "default"` };
      return { ok: true, param: { ...base, type: 'bool', default: o.default } };
    case 'color':
      if (typeof o.default !== 'string' || !COLOR.test(o.default)) return { ok: false, error: `${where}: a color needs "default" like "#ff5aa0"` };
      if (o.min !== undefined || o.max !== undefined || o.step !== undefined || o.options !== undefined) return { ok: false, error: `${where}: a color has only "default"` };
      return { ok: true, param: { ...base, type: 'color', default: o.default.toLowerCase() } };
    case 'choice': {
      const opts = o.options;
      if (!Array.isArray(opts) || opts.length < 2 || opts.length > 16 || !opts.every((x) => isShort(x, 40))) {
        return { ok: false, error: `${where}: a choice needs 2 to 16 "options" (short labels)` };
      }
      if (new Set(opts).size !== opts.length) return { ok: false, error: `${where}: "options" repeat` };
      if (typeof o.default !== 'string' || !opts.includes(o.default)) return { ok: false, error: `${where}: "default" must be one of the options` };
      if (o.min !== undefined || o.max !== undefined || o.step !== undefined) return { ok: false, error: `${where}: a choice has only "options" and "default"` };
      return { ok: true, param: { ...base, type: 'choice', options: opts as string[], default: o.default } };
    }
    default:
      return { ok: false, error: `${where}: "type" must be one of ${PLUGIN_PARAM_TYPES.join(', ')}` };
  }
}

/** Read and check a plugin file's manifest header. The code itself is checked by `preCheck`. */
export function checkPluginFile(src: string): { ok: true; manifest: PluginManifest } | { ok: false; error: string } {
  if (new TextEncoder().encode(src).length > PLUGIN_MAX_BYTES) return { ok: false, error: 'A plugin is at most 256 KB' };
  const m = HEADER.exec(src);
  if (!m) return { ok: false, error: 'A plugin starts with its manifest in a /*{ … }*/ comment' };
  let doc: unknown;
  try { doc = JSON.parse(m[1]); } catch { return { ok: false, error: 'The manifest at the top is not valid JSON' }; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, error: 'The manifest must be a JSON object' };
  const d = doc as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!MANIFEST_FIELDS.has(k)) return { ok: false, error: `The manifest has an unknown field "${k}"` };
  if (d.ghostPlugin !== PLUGIN_API) return { ok: false, error: `The manifest needs "ghostPlugin": ${PLUGIN_API}` };
  if (!isShort(d.name, 60)) return { ok: false, error: 'The manifest needs a "name" (up to 60 characters)' };
  if (d.description !== undefined && (typeof d.description !== 'string' || d.description.length > 500)) return { ok: false, error: '"description" is text up to 500 characters' };

  const caps = d.capabilities ?? [];
  if (!Array.isArray(caps) || !caps.every((c) => (PLUGIN_CAPABILITIES as readonly unknown[]).includes(c))) {
    return { ok: false, error: `"capabilities" can only list ${PLUGIN_CAPABILITIES.join(', ')}` };
  }
  const params = d.params ?? [];
  if (!Array.isArray(params)) return { ok: false, error: '"params" must be a list' };
  if (params.length > PLUGIN_MAX_PARAMS) return { ok: false, error: `At most ${PLUGIN_MAX_PARAMS} params` };
  const out: PluginParam[] = [];
  const names = new Set<string>();
  for (let i = 0; i < params.length; i++) {
    const r = checkParam(params[i], i);
    if (!r.ok) return r;
    if (names.has(r.param.name)) return { ok: false, error: `params[${i}]: the name "${r.param.name}" is used twice` };
    names.add(r.param.name);
    out.push(r.param);
  }

  const body = src.slice(m[0].length);
  if (!/\bghost\.plugin\s*\(/.test(body)) return { ok: false, error: 'A plugin registers itself with ghost.plugin({ setup, frame })' };
  if (!/\bframe\s*[(:]/.test(body)) return { ok: false, error: 'A plugin needs a frame() function: that is where it draws' };

  return {
    ok: true,
    manifest: {
      ghostPlugin: PLUGIN_API,
      name: (d.name as string).trim(),
      description: typeof d.description === 'string' ? d.description.trim() : '',
      capabilities: [...new Set(caps as PluginCapability[])],
      params: out,
    },
  };
}

/** The listing copy for the catalog, or null when the file doesn't parse (it can't then be published). */
export function catalogPluginInfo(src: string): CatalogPluginInfo | null {
  const r = checkPluginFile(src);
  return r.ok ? { api: r.manifest.ghostPlugin, capabilities: r.manifest.capabilities, params: r.manifest.params } : null;
}

/** True when a file looks like a plugin (it starts with a ghostPlugin manifest), whether or not it is valid. */
export function looksLikePluginFile(src: string): boolean {
  const m = HEADER.exec(String(src ?? '').slice(0, 64 * 1024));
  return !!m && /"ghostPlugin"\s*:/.test(m[1]);
}

/** The editor's controls for a plugin's params, drawn by the app from the manifest. */
export function pluginControls(params: PluginParam[]): NonNullable<JSAnimationSource['params']> {
  return params.map((p) => {
    switch (p.type) {
      case 'float':
        return { name: p.name, label: p.label, type: 'number' as const, min: p.min, max: p.max, default: p.default, ...(p.step ? { step: p.step } : {}) };
      case 'int':
        return { name: p.name, label: p.label, type: 'number' as const, min: p.min, max: p.max, default: p.default, step: Math.max(1, Math.round(p.step ?? 1)) };
      case 'bool':
        return { name: p.name, label: p.label, type: 'boolean' as const, default: p.default };
      case 'color':
        return { name: p.name, label: p.label, type: 'color' as const, default: hexToRgb(p.default) };
      case 'choice':
        return { name: p.name, label: p.label, type: 'select' as const, options: [...p.options], default: p.default };
    }
  });
}

function hexToRgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

/**
 * The values a plugin sees as g.params: each declared param, of its own type,
 * from what the editor holds (or its default). Anything else is dropped, so
 * a saved project can't hand a plugin values it never asked for.
 */
export function pluginParamValues(params: PluginParam[], held: Record<string, unknown> | undefined): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = {};
  for (const p of params) {
    const v = held?.[p.name];
    switch (p.type) {
      case 'float':
      case 'int': {
        const n = typeof v === 'number' && Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, v)) : p.default;
        out[p.name] = p.type === 'int' ? Math.round(n) : n;
        break;
      }
      case 'bool':
        out[p.name] = typeof v === 'boolean' ? v : p.default;
        break;
      case 'color':
        out[p.name] = Array.isArray(v) && v.length >= 3 && v.every((c) => typeof c === 'number')
          ? '#' + v.slice(0, 3).map((c) => Math.max(0, Math.min(255, Math.round((c as number) * 255))).toString(16).padStart(2, '0')).join('')
          : typeof v === 'string' && COLOR.test(v) ? v.toLowerCase() : p.default;
        break;
      case 'choice':
        out[p.name] = typeof v === 'string' && p.options.includes(v) ? v : p.default;
        break;
    }
  }
  return out;
}

export interface PluginSourceInfo {
  /** SHA-256 of the file as given (for a catalog item, the hash the signed catalog vouches for). */
  sha256: string;
  /** False for a file the person brought in themselves: it is labelled "Not reviewed". */
  reviewed: boolean;
  origin?: JSAnimationOrigin;
}

/**
 * The media source for a plugin file, or the reason it can't be one. The
 * page the host serves is built from `plugin.code` in the main process;
 * `htmlCode` holds the same code so the rest of the editor (hashing, undo,
 * show blocks) sees a change when the code changes.
 */
export function pluginJsSource(code: string, info: PluginSourceInfo): { ok: true; source: JSAnimationSource; manifest: PluginManifest } | { ok: false; error: string } {
  const r = checkPluginFile(code);
  if (!r.ok) return r;
  const controls = pluginControls(r.manifest.params);
  const paramValues: Record<string, number | boolean | number[] | string> = {};
  for (const c of controls) paramValues[c.name] = c.default;
  return {
    ok: true,
    manifest: r.manifest,
    source: {
      animationType: 'plugin',
      htmlCode: code,
      params: controls,
      paramValues,
      plugin: { api: r.manifest.ghostPlugin, code, sha256: info.sha256, reviewed: info.reviewed, manifest: r.manifest },
      ...(info.origin ? { origin: info.origin } : {}),
    },
  };
}
