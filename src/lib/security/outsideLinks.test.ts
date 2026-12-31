import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const { externalLink } = createRequire(import.meta.url)('../../../electron/external-links.cjs');
const PAGES = join(process.cwd(), 'public', 'threejs');

describe('pages the app may open in the browser', () => {
  it('opens the ones it links to', () => {
    for (const url of ['https://ghostarcade.live/download', 'https://www.ghostarcade.live/docs/performance#video-codecs', 'https://github.com/riskcapital/ghost-arcade-releases/releases/tag/studio-v2.0.8',
      'https://console.anthropic.com', 'https://aistudio.google.com/apikey', 'https://lumalabs.ai/dream-machine/api/keys', 'https://ndi.video/', 'https://editor.p5js.org/someone/sketches/abc', 'https://p5js.org/reference/', 'https://github.com/ojack/hydra']) {
      expect(externalLink(url), url).toBe(new URL(url).toString());
    }
  });
  it('nothing else', () => {
    for (const url of ['http://ghostarcade.live/', 'https://ghostarcade.live.example.com/', 'https://user:pw@ghostarcade.live/', 'https://ghostarcade.live:8443/', 'https://github.com/someone/else', 'https://github.com/ojack/hydra-other',
      'https://example.com/', 'file:///etc/hosts', 'javascript:alert(1)', 'smb://host/share', '', null, undefined]) {
      expect(externalLink(url), String(url)).toBeNull();
    }
  });
});

describe('the pages that ship with the app', () => {
  it('load nothing from the internet', () => {
    const pages = readdirSync(PAGES);
    expect(pages.length).toBeGreaterThan(10);
    for (const page of pages) {
      const html = readFileSync(join(PAGES, page, 'index.html'), 'utf8')
        // The app maps these to its own copies (pages can also run on their own in a browser).
        .replace(/<script type="importmap">.*?<\/script>/s, '');
      expect(html, page).not.toMatch(/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i);
      expect(html, page).not.toMatch(/import[^;]*["']https?:\/\//i);
    }
  });
});
