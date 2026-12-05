import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { normalizeDeck } from './deckNormalize';
import { checkDeck } from './deckCheck';
import { deckPowerPoint } from './deckExport';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('descriptions', () => {
  it('keeps a description, says when a picture has none, and puts it in the PowerPoint', async () => {
    const { deck } = normalizeDeck({ slides: [{ elements: [
      { kind: 'image', src: PNG, alt: '  Our team at the launch  ', rect: { x: 0, y: 0, w: 0.4, h: 0.4 } },
      { kind: 'image', src: PNG, rect: { x: 0.5, y: 0, w: 0.4, h: 0.4 } },
      { kind: 'image', src: PNG, role: 'logo', rect: { x: 0.5, y: 0.6, w: 0.1, h: 0.1 } },
    ] }] });
    expect(deck.slides[0].elements[0].alt).toBe('Our team at the launch');
    const tips = checkDeck(deck).filter((a) => /no description/.test(a.message));
    expect(tips).toHaveLength(1);
    expect(tips[0].elementId).toBe(deck.slides[0].elements[1].id);
    const xml = strFromU8(unzipSync(await deckPowerPoint(deck))['ppt/slides/slide1.xml']);
    expect(xml).toContain('descr="Our team at the launch"');
  });
});
