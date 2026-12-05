import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage, deckForPage } from './deckPage';
import { deckPowerPoint } from './deckExport';

describe('the footer', () => {
  it('keeps words and numbers, and drops an empty footer', () => {
    expect(normalizeDeck({ footer: { text: 'Acme\nQ3', numbers: true } }).deck.footer).toEqual({ text: 'Acme Q3', numbers: true, skipTitles: true });
    expect(normalizeDeck({ footer: { text: '  ', numbers: false } }).deck.footer).toBeUndefined();
    expect(normalizeDeck({ footer: 'nope' }).deck.footer).toBeUndefined();
  });

  it('sits along the bottom of the slide, or of the main screen on a stage', () => {
    const { deck } = normalizeDeck({ footer: { text: 'Acme', numbers: true }, slides: [{ layout: 'title' }, { layout: 'bullets' }] });
    const page = deckForPage(deck) as unknown as { footerRect: { x: number; w: number } };
    expect(page.footerRect).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(buildDeckPage(deck)).toContain("foot.className = 'footer'");
  });

  it('PowerPoint gets it on every slide but the title ones', async () => {
    const { deck } = normalizeDeck({ footer: { text: 'Acme · Q3', numbers: true }, slides: [{ layout: 'title' }, { layout: 'bullets' }, { layout: 'chart' }] });
    const files = unzipSync(await deckPowerPoint(deck));
    const xml = (n: number) => strFromU8(files[`ppt/slides/slide${n}.xml`]);
    expect(xml(1)).not.toContain('Acme · Q3');
    expect(xml(2)).toContain('Acme · Q3');
    expect(xml(3)).toContain('<a:t>3</a:t>');
  });
});
