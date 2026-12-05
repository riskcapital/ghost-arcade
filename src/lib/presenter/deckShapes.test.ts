import { describe, expect, it } from 'vitest';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage } from './deckPage';
import { deckPowerPoint } from './deckExport';
import { unzipSync, strFromU8 } from 'fflate';

describe('shapes', () => {
  it('keeps a shape and fills in what is missing, sensibly for its kind', () => {
    const { deck, problems } = normalizeDeck({ slides: [{ elements: [
      { kind: 'shape', shape: 'rounded', text: 'Plan', rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
      { kind: 'shape', shape: 'arrow', reverse: true, direction: 'down', rect: { x: 0.4, y: 0.1, w: 0.1, h: 0.3 } },
      { kind: 'shape', shape: 'blob', fill: 'javascript:alert(1)', stroke: '#ABCDEF', strokeWidth: 99, opacity: 3, rect: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 } },
    ] }] });
    expect(problems).toEqual([]);
    const [box, arrow, odd] = deck.slides[0].elements;
    expect(box).toMatchObject({ kind: 'shape', shape: 'rounded', fill: 'accent', stroke: 'none', radius: 2, text: 'Plan' });
    expect(arrow).toMatchObject({ shape: 'arrow', fill: 'none', stroke: 'ink', direction: 'down', reverse: true });
    expect(odd).toMatchObject({ shape: 'rect', fill: 'accent', stroke: '#abcdef', strokeWidth: 5, opacity: 1 });
    expect(buildDeckPage(deck)).toContain('function drawShape');
  });

  it('exports them as PowerPoint shapes, with the words inside', async () => {
    const { deck } = normalizeDeck({ slides: [{ elements: [
      { kind: 'shape', shape: 'ellipse', text: 'Step **one**', rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
      { kind: 'shape', shape: 'arrow', rect: { x: 0.35, y: 0.15, w: 0.2, h: 0.1 } },
      { kind: 'shape', shape: 'star', fill: 'accent2', rect: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 } },
    ] }] });
    const files = unzipSync(await deckPowerPoint(deck));
    const xml = strFromU8(files['ppt/slides/slide1.xml']);
    expect(xml).toContain('prst="ellipse"');
    expect(xml).toContain('prst="star5"');
    expect(xml).toContain('prst="line"');
    expect(xml).toContain('tailEnd type="triangle"');
    expect(xml).toContain('<a:t>one</a:t>');
  });
});
