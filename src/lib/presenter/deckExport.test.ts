import { describe, expect, it } from 'vitest';
import { deckPowerPoint, deckPrintPage, deckWebPage, printPageSize } from './deckExport';
import { readPptx } from './deckPptx';
import { DECK_TEMPLATES, deckFromTemplate } from './deckTemplates';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function deck() {
  const d = deckFromTemplate(DECK_TEMPLATES[0]);
  d.slides[0].notes = 'Open with the story.';
  d.slides[1].elements.push({ id: 'pic', kind: 'image', src: PNG, fit: 'cover', radius: 0, motion: 'none', shade: 0, rect: { x: 0.6, y: 0.1, w: 0.3, h: 0.3 }, build: 0, entrance: 'fade' });
  d.slides[1].elements.push({ id: 'cam', kind: 'live', layerId: 'x', label: 'Camera', frame: false, rect: { x: 0, y: 0, w: 0.2, h: 0.2 }, build: 0, entrance: 'fade' });
  return d;
}

describe('exports', () => {
  it('the web page steps itself through every click', () => {
    const html = deckWebPage(deck());
    expect(html).toContain('<title>');
    expect(html).toMatch(/var S = \[\[0,0\]/);
    expect(html).toContain('requestFullscreen');
    expect(html.indexOf('var S =')).toBeLessThan(html.lastIndexOf('</body>'));
  });

  it('the print layout has a page per slide, and notes when asked', () => {
    const d = deck();
    const plain = deckPrintPage(d, d.slides.map(() => null));
    expect(plain.match(/<section class="p">/g)).toHaveLength(d.slides.length);
    expect(plain).not.toContain('class="n"');
    const withNotes = deckPrintPage(d, d.slides.map(() => null), { notes: true });
    expect(withNotes).toContain('Open with the story.');
    const size = printPageSize(d, true);
    expect(size.height).toBe(Math.round(size.slideHeight * 1.5));
    expect(withNotes).toContain(`size: ${size.width}px ${size.height}px`);
  });

  it('PowerPoint: every slide, its words, pictures and notes, readable again', async () => {
    const d = deck();
    const bytes = await deckPowerPoint(d);
    expect(bytes.length).toBeGreaterThan(1000);
    const back = readPptx(bytes);
    expect(back.slides).toHaveLength(d.slides.length);
    const words = (i: number) => back.slides[i].texts.flatMap((t) => t.lines).join(' ');
    const firstTitle = d.slides[0].elements.find((e) => e.kind === 'text' && e.role === 'title');
    expect(words(0)).toContain(firstTitle && firstTitle.kind === 'text' ? firstTitle.text.split('\n')[0] : '');
    expect(back.slides[0].notes).toContain('Open with the story.');
    expect(back.slides[1].pictures.length).toBeGreaterThanOrEqual(1);
    expect(back.width / back.height).toBeCloseTo(16 / 9, 2);
  });
});
