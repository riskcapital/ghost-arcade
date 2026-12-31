import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { createAssetGate, ASSET_GATE_HEADER } = require('../../../electron/asset-gate.cjs');

type Frame = { origin: string; url: string; parent?: Frame | null };
const editor: Frame = { origin: 'file://', url: 'file:///Applications/App/dist/index.html', parent: null };
const sketch: Frame = { origin: 'null', url: 'blob:file:///1234', parent: editor };
const slide: Frame = { origin: 'null', url: 'about:srcdoc', parent: editor };
const inSketch: Frame = { origin: 'null', url: 'about:srcdoc', parent: sketch };
const site: Frame = { origin: 'https://example.com', url: 'https://example.com/', parent: sketch };

/** One request, the way Electron passes it on: hooks first, then the handler. */
function ask(gate: any, frame: Frame | null | undefined, { hooks = true, headers = {} as Record<string, string> } = {}) {
  let sent: Record<string, string> = { ...headers };
  if (hooks) {
    let cancelled = false;
    gate.watch({
      onBeforeRequest: (_f: unknown, run: any) => run({ frame }, (r: any) => { cancelled = !!r.cancel; }),
      onBeforeSendHeaders: (_f: unknown, run: any) => run({ frame, requestHeaders: sent }, (r: any) => { sent = r.requestHeaders; }),
    });
    if (cancelled) return false;
  }
  return gate.allows({ headers: new Headers(sent) });
}

describe('who may read files through ghost-asset', () => {
  const gate = createAssetGate({ ownOrigins: ['file://'] });

  it("answers the app's own pages", () => {
    expect(ask(gate, editor)).toBe(true);
    expect(ask(createAssetGate({ ownOrigins: ['http://localhost:1420'] }), { origin: 'http://localhost:1420', url: 'http://localhost:1420/' })).toBe(true);
  });

  it('answers no page of a project, nor what such a page opens', () => {
    for (const frame of [sketch, slide, inSketch, site, null, undefined]) expect(ask(gate, frame), frame?.url).toBe(false);
    expect(ask(gate, { get origin(): string { throw new Error('gone'); }, url: '' } as Frame)).toBe(false);
  });

  it('answers no worker: its requests never pass the hooks, so they carry no key', () => {
    expect(ask(gate, null, { hooks: false })).toBe(false);
    expect(ask(gate, null, { hooks: false, headers: { [ASSET_GATE_HEADER]: 'guess' } })).toBe(false);
  });

  it("the key belongs to one run of the app, and a page's own header does not pass for it", () => {
    let key = '';
    gate.watch({ onBeforeRequest() {}, onBeforeSendHeaders: (_f: unknown, run: any) => run({ frame: editor, requestHeaders: {} }, (r: any) => { key = r.requestHeaders[ASSET_GATE_HEADER]; }) });
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(createAssetGate({ ownOrigins: ['file://'] }).allows({ headers: new Headers({ [ASSET_GATE_HEADER]: key }) })).toBe(false);
  });

  it('slides placed directly in an app page may play their video, a frame inside a sketch may not', () => {
    const withSlides = createAssetGate({ ownOrigins: ['file://'], slidePages: true });
    expect(ask(withSlides, slide)).toBe(true);
    for (const frame of [sketch, inSketch, site]) expect(ask(withSlides, frame), frame.url).toBe(false);
  });

  it('is asked by the protocol handler before anything is read', () => {
    const main = readFileSync(join(process.cwd(), 'electron/main.js'), 'utf8');
    const handler = main.slice(main.indexOf("protocol.handle('ghost-asset'"));
    expect(handler.indexOf('assetGate.allows(request)')).toBeGreaterThan(0);
    expect(handler.indexOf('assetGate.allows(request)')).toBeLessThan(handler.indexOf('canRead('));
    expect(main).toContain('assetGate.watch(session.defaultSession.webRequest)');
  });
});
