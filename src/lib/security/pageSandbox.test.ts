import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureJSAnimationThumbnail, createJSAnimationContext, loadPageLibraries } from '../renderer/js-animation';
import { bundledPageUrl } from '../renderer/bundledPage';
import type { JSAnimationSource } from '../types';

/**
 * A project file carries the code of its three.js and p5.js pages. That code
 * plays in an iframe with an origin of its own, so it cannot reach the
 * editor's window.electronAPI (files, downloads, the network).
 */

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

function fakeDocument() {
  const frames: Array<Record<string, string>> = [];
  return {
    frames,
    createElement: (tag: string) => {
      const attributes: Record<string, string> = {};
      if (tag === 'iframe') frames.push(attributes);
      return {
        style: {}, src: '', width: 0, height: 0,
        remove() {}, addEventListener() {},
        setAttribute: (name: string, value: string) => { attributes[name] = value; },
        removeAttribute: (name: string) => { delete attributes[name]; },
        getContext: () => ({ fillRect() {}, fillStyle: '' }),
      };
    },
    body: { appendChild() {} },
  };
}

describe('pages from a project', () => {
  beforeAll(async () => { await loadPageLibraries(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const canvas = '<canvas></canvas><script>parent.electronAPI</script>';
  const sources: Record<string, JSAnimationSource> = {
    three: { animationType: 'threejs', htmlCode: canvas },
    p5: { animationType: 'p5js', htmlCode: canvas },
    unnamed: { htmlCode: canvas } as JSAnimationSource,
    'says it is something else': { animationType: 'trusted', htmlCode: canvas } as unknown as JSAnimationSource,
  };

  it.each(Object.keys(sources))('play with scripts only on a layer: %s', (name) => {
    const doc = fakeDocument();
    vi.stubGlobal('window', { location: { origin: 'http://app', pathname: '/index.html' } });
    vi.stubGlobal('document', doc);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:page');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const context = createJSAnimationContext(`sandbox-${name}`, sources[name]);
    context.restart({ ...sources[name], htmlCode: `${canvas}<!-- edited -->` });
    context.dispose();
    expect(doc.frames.map((f) => f.sandbox)).toEqual(['allow-scripts']);
  });

  it('play with scripts only for a thumbnail', async () => {
    const doc = fakeDocument();
    vi.stubGlobal('window', { location: { origin: 'http://app', pathname: '/index.html' } });
    vi.stubGlobal('document', doc);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:page');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    await captureJSAnimationThumbnail(canvas, { waitMs: 1 });
    expect(doc.frames.map((f) => f.sandbox)).toEqual(['allow-scripts']);
  });

  it('are never given the app\'s origin, and are read by message only', () => {
    const source = read('src/lib/renderer/js-animation.ts');
    expect(source).not.toContain("removeAttribute('sandbox')");
    expect(source).not.toMatch(/setAttribute\('sandbox', '[^']*allow-same-origin/);
    expect(source).not.toContain('contentDocument');
  });

  it('have their settings read as data, never run, when a file is imported', () => {
    for (const file of ['src/lib/components/MediaTray.svelte', 'src/lib/components/MediaLibrary.svelte']) {
      expect(read(file), file).not.toMatch(/new Function\(|\beval\(/);
      expect(read(file), file).toContain("from '../renderer/jsAnimationPage'");
    }
  });
});

describe('pages that ship with the app', () => {
  const app = 'file:///Applications/Studio.app/Contents/Resources/app/dist/index.html';

  it('load from the app, wherever the project was saved', () => {
    const own = 'file:///Applications/Studio.app/Contents/Resources/app/dist/threejs/embryo/index.html';
    for (const src of ['/threejs/embryo/index.html', './threejs/embryo/index.html', 'threejs/embryo/index.html', 'file:///D:/old/dist/threejs/embryo/index.html']) {
      expect(bundledPageUrl(src, app), src).toBe(own);
    }
  });

  it('are the only pages that load in a frame of the app\'s own', () => {
    for (const src of [
      'javascript:void(parent.electronAPI)',
      ' javascript:alert(1)//threejs/embryo/index.html',
      'java\nscript:alert(1)',
      'data:text/html,<script>parent.electronAPI</script>',
      'https://example.com/threejs/embryo/index.html',
      '/threejs/../evil/index.html',
      '/threejs/embryo/../../evil.html',
      'file:///tmp/evil.html', '', null, undefined, 7,
    ]) expect(bundledPageUrl(src, app), String(src)).toBeNull();
    const engine = read('src/lib/renderer/engine.ts');
    expect(engine).not.toContain('iframe.src = src');
  });

  it('are the only frames besides the sandboxed ones', () => {
    // A new iframe has to be sandboxed or go through bundledPageUrl.
    const files = ['src/lib/renderer/engine.ts', 'src/lib/components/MediaLibrary.svelte', 'src/lib/components/VJModePanel.svelte'];
    for (const file of files) expect(read(file), file).toContain('bundledPageUrl(src)');
  });
});
