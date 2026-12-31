import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundledPageUrl } from '../renderer/bundledPage';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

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
    const files = ['src/lib/renderer/engine.ts', 'src/lib/components/MediaLibrary.svelte'];
    for (const file of files) expect(read(file), file).toContain('bundledPageUrl(src)');
  });
});
