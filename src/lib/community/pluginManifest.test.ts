import { describe, expect, it } from 'vitest';
import {
  checkPluginFile, looksLikePluginFile, pluginControls, pluginJsSource, pluginParamValues, PLUGIN_MAX_BYTES, PLUGIN_MAX_PARAMS,
} from './pluginManifest';

/** The example from the Phase 1 contract. */
const MANIFEST = {
  ghostPlugin: 1,
  name: 'Ribbon Flow',
  description: 'Ribbons that follow the music.',
  capabilities: ['audio', 'midi', 'time'],
  params: [
    { name: 'speed', label: 'Speed', type: 'float', min: 0, max: 4, default: 1 },
    { name: 'count', label: 'Count', type: 'int', min: 1, max: 64, default: 12 },
    { name: 'trails', label: 'Trails', type: 'bool', default: true },
    { name: 'tint', label: 'Tint', type: 'color', default: '#FF5AA0' },
    { name: 'mode', label: 'Mode', type: 'choice', options: ['calm', 'wild'], default: 'calm' },
  ],
};
const BODY = '\nghost.plugin({\n  setup(g) {},\n  frame(g) { const c = g.canvas.getContext("2d"); c.fillRect(0, 0, 10, 10); },\n});\n';
const file = (manifest: unknown, body = BODY) => `/*${JSON.stringify(manifest, null, 2)}*/${body}`;
const withParam = (p: Record<string, unknown>) => file({ ...MANIFEST, params: [p] });

describe('plugin manifest header', () => {
  it('reads the contract example', () => {
    const r = checkPluginFile(file(MANIFEST));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.manifest.name).toBe('Ribbon Flow');
    expect(r.manifest.capabilities).toEqual(['audio', 'midi', 'time']);
    expect(r.manifest.params.map((p) => p.type)).toEqual(['float', 'int', 'bool', 'color', 'choice']);
    // Colours are kept lower case.
    expect(r.manifest.params[3]).toMatchObject({ default: '#ff5aa0' });
  });

  it('allows no capabilities and no params', () => {
    const r = checkPluginFile(file({ ghostPlugin: 1, name: 'Plain' }));
    expect(r.ok && r.manifest).toMatchObject({ capabilities: [], params: [], description: '' });
  });

  it.each([
    ['no header', 'ghost.plugin({ frame(g) {} });', /starts with its manifest/],
    ['bad JSON', '/*{ "ghostPlugin": 1, }*/' + BODY, /not valid JSON/],
    ['wrong api', file({ ...MANIFEST, ghostPlugin: 2 }), /"ghostPlugin": 1/],
    ['unknown field', file({ ...MANIFEST, network: true }), /unknown field "network"/],
    ['no name', file({ ...MANIFEST, name: '' }), /"name"/],
    ['unknown capability', file({ ...MANIFEST, capabilities: ['audio', 'camera'] }), /"capabilities" can only list/],
    ['no ghost.plugin call', file(MANIFEST, '\nframe(g) {}\n'), /registers itself/],
    ['no frame function', file(MANIFEST, '\nghost.plugin({ setup(g) {} });\n'), /frame\(\) function/],
  ])('refuses %s', (_label, src, error) => {
    const r = checkPluginFile(src);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(error);
  });

  it.each([
    ['a bad name', { name: 'Speed', label: 'S', type: 'float', min: 0, max: 1, default: 0 }, /"name" must start/],
    ['a long label', { name: 'speed', label: 'x'.repeat(41), type: 'float', min: 0, max: 1, default: 0 }, /"label"/],
    ['min above max', { name: 'speed', label: 'S', type: 'float', min: 2, max: 1, default: 1 }, /"min" must be below/],
    ['a default out of range', { name: 'speed', label: 'S', type: 'float', min: 0, max: 1, default: 3 }, /between "min" and "max"/],
    ['a fractional int', { name: 'count', label: 'C', type: 'int', min: 0, max: 10, default: 1.5 }, /whole numbers/],
    ['a bool with a range', { name: 'on', label: 'On', type: 'bool', default: true, min: 0 }, /only "default"/],
    ['a short colour', { name: 'tint', label: 'T', type: 'color', default: '#fff' }, /like "#ff5aa0"/],
    ['one choice', { name: 'mode', label: 'M', type: 'choice', options: ['a'], default: 'a' }, /2 to 16/],
    ['a default not offered', { name: 'mode', label: 'M', type: 'choice', options: ['a', 'b'], default: 'c' }, /one of the options/],
    ['an unknown type', { name: 'pos', label: 'P', type: 'vec2', default: [0, 0] }, /"type" must be one of/],
    ['an unknown param field', { name: 'speed', label: 'S', type: 'float', min: 0, max: 1, default: 0, url: 'x' }, /unknown field "url"/],
  ])('refuses %s', (_label, param, error) => {
    const r = checkPluginFile(withParam(param));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(error);
  });

  it('refuses a name used twice and too many params', () => {
    const p = { name: 'a', label: 'A', type: 'bool', default: false };
    expect(checkPluginFile(file({ ...MANIFEST, params: [p, p] }))).toMatchObject({ ok: false, error: expect.stringMatching(/used twice/) });
    const many = Array.from({ length: PLUGIN_MAX_PARAMS + 1 }, (_, i) => ({ ...p, name: `p${i}` }));
    expect(checkPluginFile(file({ ...MANIFEST, params: many }))).toMatchObject({ ok: false, error: expect.stringMatching(/At most 24/) });
  });

  it('refuses a file over 256 KB', () => {
    const big = file(MANIFEST, BODY + '//' + 'x'.repeat(PLUGIN_MAX_BYTES));
    expect(checkPluginFile(big)).toMatchObject({ ok: false, error: expect.stringMatching(/256 KB/) });
  });

  it('tells a plugin file from an ordinary .js file', () => {
    expect(looksLikePluginFile(file(MANIFEST))).toBe(true);
    expect(looksLikePluginFile('function setup() { createCanvas(400, 400); }')).toBe(false);
    expect(looksLikePluginFile('/*{ "ISFVSN": "2" }*/ void main() {}')).toBe(false);
  });
});

describe('plugin controls and values', () => {
  const manifest = (() => {
    const r = checkPluginFile(file(MANIFEST));
    if (!r.ok) throw new Error(r.error);
    return r.manifest;
  })();

  it('draws the panel from the manifest', () => {
    expect(pluginControls(manifest.params)).toEqual([
      { name: 'speed', label: 'Speed', type: 'number', min: 0, max: 4, default: 1 },
      { name: 'count', label: 'Count', type: 'number', min: 1, max: 64, default: 12, step: 1 },
      { name: 'trails', label: 'Trails', type: 'boolean', default: true },
      { name: 'tint', label: 'Tint', type: 'color', default: [1, 0x5a / 255, 0xa0 / 255] },
      { name: 'mode', label: 'Mode', type: 'select', options: ['calm', 'wild'], default: 'calm' },
    ]);
  });

  it('hands the plugin only declared params, of their declared types, in range', () => {
    expect(pluginParamValues(manifest.params, {
      speed: 9, count: 3.6, trails: 'yes', tint: [0, 1, 0], mode: 'loud', extra: 'smuggled',
    })).toEqual({ speed: 4, count: 4, trails: true, tint: '#00ff00', mode: 'calm' });
    expect(pluginParamValues(manifest.params, undefined)).toEqual({ speed: 1, count: 12, trails: true, tint: '#ff5aa0', mode: 'calm' });
  });

  it('makes a media source that keeps the file and says whether it was reviewed', () => {
    const code = file(MANIFEST);
    const made = pluginJsSource(code, { sha256: 'a'.repeat(64), reviewed: false });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.source).toMatchObject({ animationType: 'plugin', htmlCode: code, plugin: { code, reviewed: false, api: 1 } });
    expect(made.source.paramValues).toMatchObject({ speed: 1, mode: 'calm' });
    expect(pluginJsSource('not a plugin', { sha256: '', reviewed: false }).ok).toBe(false);
  });
});
