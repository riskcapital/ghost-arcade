import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { svgShapesOnly, SVG_GEOM_TAGS } from '../svg/svgShapes';
const require = createRequire(import.meta.url);
const { generatedAssetFilename } = require('../../../electron/generated-asset-name.cjs');

/** xmldom has no querySelectorAll; the browser's picks these tags at any depth. */
function parse(text: string) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml') as unknown as Document;
  const root = doc.documentElement as Element;
  root.querySelectorAll = (() => Array.from(doc.getElementsByTagName('*')).filter((el) => SVG_GEOM_TAGS.has(el.localName))) as never;
  return { doc, root };
}

describe('an imported SVG gives its shapes and nothing else', () => {
  it('keeps shapes in order with their geometry', () => {
    const { doc, root } = parse('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 20"><rect x="1" y="2" width="3" height="4" rx="1"/><g><path d="M0 0L5 5"/></g><circle cx="5" cy="6" r="2"/></svg>');
    const text = new XMLSerializer().serializeToString(svgShapesOnly(root, doc) as never);
    expect(text).toContain('viewBox="0 0 10 20"');
    expect(text.match(/<(rect|path|circle) /g)).toEqual(['<rect ', '<path ', '<circle ']);
    expect(text).toContain('d="M0 0L5 5"');
    expect(text).toContain('rx="1"');
  });

  it('drops scripts, handlers, pictures, links and embedded pages', () => {
    const { doc, root } = parse(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="bad()">
      <script>bad()</script><image href="x" onerror="bad()"/><foreignObject><img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="bad()"/></foreignObject>
      <a xlink:href="javascript:bad()"><rect width="5" height="5" onclick="bad()" style="fill:url(javascript:bad())"><animate onbegin="bad()"/></rect></a></svg>`);
    const text = new XMLSerializer().serializeToString(svgShapesOnly(root, doc) as never);
    expect(text).not.toMatch(/bad|script|image|foreign|animate|href|style|on[a-z]+=/i);
    expect(text).toContain('<rect');
  });

  it("the Stage importer puts only that copy into the page", () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/stores/surface.ts'), 'utf8');
    const importer = source.slice(source.indexOf('export function parseSurfaceSVG'), source.indexOf("console.error('[surface] parseSurfaceSVG failed"));
    expect(importer).toContain('svgShapesOnly(svgEl, document)');
    expect(importer).not.toMatch(/cloneNode|importNode|innerHTML|appendChild\(svgEl/);
  });
});

describe('a file the app stores for a project', () => {
  it('keeps its media extension', () => {
    for (const name of ['clip.mp4', 'Photo.PNG', 'song.wav', 'head.glb', 'room.splat', 'Inter.woff2', 'look.cube', 'data.json']) {
      expect(generatedAssetFilename(name, '')).toMatch(new RegExp(`\\${name.slice(name.lastIndexOf('.'))}$`));
    }
    expect(generatedAssetFilename('recording', 'video/webm;codecs=vp9')).toMatch(/^recording_.*\.webm$/);
  });

  it('never gets one that runs when opened', () => {
    for (const ext of ['exe', 'EXE', 'bat', 'cmd', 'com', 'msi', 'hta', 'js', 'vbs', 'ps1', 'lnk', 'scr', 'command', 'terminal', 'app', 'sh', 'desktop', 'jar', 'dll', 'workflow', 'exe.', 'exe ']) {
      expect(generatedAssetFilename(`x.${ext}`, 'video/mp4'), ext).toMatch(/\.mp4$/);
      expect(generatedAssetFilename(`x.${ext}`, 'application/octet-stream'), ext).toMatch(/\.bin$/);
    }
    expect(generatedAssetFilename('../../evil.exe', '')).toMatch(/^evil_[^/\\]+\.bin$/);
  });
});

describe('commands that show a folder never open a file', () => {
  it('only the app\'s own folders are opened by path', () => {
    const { readdirSync } = require('node:fs');
    const files = ['electron/main.js', ...['electron', 'electron/ipc'].flatMap((dir) => {
      try { return readdirSync(dir).filter((f: string) => f.endsWith('.cjs')).map((f: string) => `${dir}/${f}`); } catch { return []; }
    })];
    const opened = files.flatMap((file) => Array.from(readFileSync(file, 'utf8').matchAll(/shell\.openPath\(([^\n]*)/g), (m) => m[1].trimEnd().replace(/\);.*$/, '')));
    expect(opened.filter((arg) => !['_logDir', 'store.root', 'abletonBridge.remoteScriptsFolder(app)'].includes(arg))).toEqual([]);
  });
});
