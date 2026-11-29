import { describe, expect, it } from 'vitest';
import { brandTheme, contrastRatio, paletteFromPixels } from './deckBrand';
import { deckFromOutline, numberFrom, parseOutline } from './deckOutline';
import { contentOf, redesignSlide } from './deckRedesign';
import { applyFix, checkDeck } from './deckCheck';
import { createDeck, createSlide } from './deckLayouts';
import { applyStage } from './deckStage';
import { DECK_THEMES, type DeckKpiElement, type DeckTextElement } from './deckTypes';

function pixels(colors: [number, number, number, number][], counts: number[]): number[] {
  const out: number[] = [];
  colors.forEach((c, i) => { for (let k = 0; k < counts[i]; k++) out.push(...c); });
  return out;
}

describe('brand from a logo', () => {
  it('finds the brand colors and skips the white and the see-through', () => {
    const data = pixels([[255, 255, 255, 255], [0, 0, 0, 0], [230, 40, 60, 255], [20, 90, 220, 255]], [500, 500, 120, 60]);
    const p = paletteFromPixels(data);
    expect(p[0]).toBe('#e6283c');
    expect(p[1]).toBe('#145adc');
    expect(p).toHaveLength(2);
  });

  it('a grey logo gives its greys', () => {
    expect(paletteFromPixels(pixels([[90, 90, 90, 255]], [10]))).toEqual(['#5a5a5a']);
  });

  it('builds a theme that reads, dark or light', () => {
    for (const mode of ['dark', 'light'] as const) {
      const t = brandTheme(DECK_THEMES[0], ['#ffd400'], mode);
      expect(contrastRatio(t.ink, t.background)).toBeGreaterThan(7);
      expect(contrastRatio(t.accent, t.background)).toBeGreaterThanOrEqual(3);
      expect(t.accent2).not.toBe(t.accent);
      expect(t.displayFont).toBe(DECK_THEMES[0].displayFont);
    }
  });
});

describe('outline to slides', () => {
  const outline = `Q4 results
- For the board, January 2027
Revenue
- $14.2M revenue this year, +28% on last year
By the numbers
- 42 customers
- 87% renewals
- 3x pipeline
What we learned
* Customers want it faster
* Support load halved
Part two
"It finally gets out of the way."
- A customer`;

  it('reads headings and points', () => {
    const s = parseOutline(outline);
    expect(s.map((x) => x.heading)).toEqual(['Q4 results', 'Revenue', 'By the numbers', 'What we learned', 'Part two', '"It finally gets out of the way."']);
    expect(s[3].points).toEqual(['Customers want it faster', 'Support load halved']);
  });

  it('reads numbers people write', () => {
    expect(numberFrom('$14.2M revenue this year, +28% on last year')?.kpi).toMatchObject({ value: 14.2, prefix: '$', suffix: 'M', decimals: 1, label: 'revenue this year', delta: '+28% on last year' });
    expect(numberFrom('87% renewals')?.kpi).toMatchObject({ value: 87, suffix: '%', label: 'renewals' });
    expect(numberFrom('1,200 teams')?.kpi.value).toBe(1200);
    expect(numberFrom('Customers want it faster')).toBeNull();
  });

  it('makes the right kind of slide for each part', () => {
    const deck = deckFromOutline(outline, createDeck('X'), { walkIn: true });
    expect(deck.slides.map((s) => s.layout)).toEqual(['walk-in', 'title', 'kpi', 'kpi-row', 'bullets', 'section', 'quote', 'closing']);
    const kpi = deck.slides[2].elements.find((e) => e.kind === 'kpi') as DeckKpiElement;
    expect(kpi).toMatchObject({ value: 14.2, prefix: '$', suffix: 'M' });
    const bullets = deck.slides[4].elements.find((e) => e.kind === 'text' && e.role === 'bullets') as DeckTextElement;
    expect(bullets.text).toBe('Customers want it faster\nSupport load halved');
    const title = deck.slides[1].elements.find((e) => e.kind === 'text' && e.role === 'title') as DeckTextElement;
    expect(title.text).toBe('Q4 results');
  });

  it('a long list goes on to a second slide', () => {
    const many = 'Deck\nTen things\n' + Array.from({ length: 10 }, (_, i) => `- Point ${i + 1}`).join('\n');
    const deck = deckFromOutline(many, createDeck('X'));
    expect(deck.slides.filter((s) => s.layout === 'bullets')).toHaveLength(2);
  });
});

describe('make it better', () => {
  it('offers three other designs that keep all the content', () => {
    const deck = createDeck('X');
    for (const layout of ['bullets', 'kpi', 'kpi-row', 'chart', 'image-left', 'quote', 'title'] as const) {
      const slide = createSlide(layout);
      const options = redesignSlide(slide, deck);
      expect(options.length, layout).toBeGreaterThanOrEqual(2);
      const before = contentOf(slide);
      for (const o of options) {
        const after = contentOf(o.slide);
        expect(after.kpis.length + after.charts.length + after.images.length, `${layout} ${o.name}`).toBe(before.kpis.length + before.charts.length + before.images.length);
        expect(after.titles.length + after.quotes.length, `${layout} ${o.name}`).toBe(before.titles.length + before.quotes.length);
      }
    }
  });

  it('keeps the slide’s notes and places designs on a stage', () => {
    const deck = applyStage(createDeck('X'), 'three');
    const slide = { ...createSlide('bullets'), notes: 'Say this' };
    const options = redesignSlide(slide, deck);
    // Three points on three screens: one each comes first.
    expect(options[0].name).toBe('One point per screen');
    expect(options[0].slide.elements.filter((e) => e.build > 0).map((e) => Math.floor((e.rect.x + e.rect.w / 2) * 3))).toEqual([0, 1, 2]);
    for (const o of options) {
      expect(o.slide.notes).toBe('Say this');
      expect(o.slide.id).toBe(slide.id);
    }
    for (const o of options.slice(1)) {
      for (const el of o.slide.elements) expect(el.rect.x).toBeGreaterThanOrEqual(1 / 3 - 0.001);
    }
  });
});

describe('design checks', () => {
  it('a fresh deck is told to replace its stand-in words', () => {
    const advice = checkDeck(createDeck('X'));
    expect(advice.some((a) => a.message.includes('still says'))).toBe(true);
  });

  it('finds off-screen and cross-screen elements, and fixes them', () => {
    const deck = applyStage(createDeck('X'), 'three');
    const el = deck.slides[0].elements[0];
    el.rect = { x: 0.3, y: 0.4, w: 0.1, h: 0.1 };
    const advice = checkDeck(deck).find((a) => a.elementId === el.id && a.fix === 'onto-screen');
    expect(advice?.message).toMatch(/two screens/);
    const fixed = applyFix(deck, advice!)!;
    deck.slides[0] = fixed[0];
    expect(checkDeck(deck).some((a) => a.elementId === el.id && a.fix === 'onto-screen')).toBe(false);
  });

  it('long text moves to the notes; a long list splits', () => {
    const deck = createDeck('X');
    const body = { id: 'b1', kind: 'text' as const, role: 'body' as const, align: 'left' as const, build: 0, entrance: 'fade' as const, rect: { x: 0.1, y: 0.3, w: 0.8, h: 0.4 },
      text: 'This is the key line. ' + 'Then a great deal more that nobody can read while you talk over it. '.repeat(4) };
    deck.slides = [{ ...createSlide('blank'), elements: [body] }];
    const tip = checkDeck(deck).find((a) => a.fix === 'to-notes')!;
    const [fixed] = applyFix(deck, tip)!;
    expect((fixed.elements[0] as DeckTextElement).text).toBe('This is the key line.');
    expect(fixed.notes).toContain('nobody can read');

    const list = { ...body, id: 'l1', role: 'bullets' as const, text: Array.from({ length: 8 }, (_, i) => `Point ${i}`).join('\n') };
    deck.slides = [{ ...createSlide('blank'), elements: [list] }];
    const split = checkDeck(deck).find((a) => a.fix === 'split-points')!;
    const two = applyFix(deck, split)!;
    expect(two).toHaveLength(2);
    expect((two[1].elements[0] as DeckTextElement).text.split('\n')).toHaveLength(4);
  });

  it('warns about text that does not read on its fill', () => {
    const deck = createDeck('X');
    deck.slides[0].background = '#eeeeee';
    expect(checkDeck(deck).some((a) => a.message.includes('hard to read'))).toBe(true);
  });
});

describe('new presentation walkthrough', () => {
  const base = { name: 'Q4 results', templateId: 'keynote', shape: 'single' as const, logo: null, colors: [], mode: 'dark' as const, logoOnSlides: true, content: 'sample' as const, outline: '', walkIn: false };

  it('the sample slides in the template look', async () => {
    const { wizardDeck } = await import('./deckWizard');
    const deck = wizardDeck(base);
    expect(deck.name).toBe('Q4 results');
    expect(deck.theme.id).toBe('midnight');
    expect(deck.stage).toBeUndefined();
  });

  it('brand, logo, walk-in, outline and stage all land', async () => {
    const { wizardDeck } = await import('./deckWizard');
    const logo = 'data:image/png;base64,AAAA';
    const deck = wizardDeck({ ...base, shape: 'three', logo, colors: ['#e6283c'], content: 'outline', outline: 'Q4\n- For the board\nRevenue\n- $14M revenue', walkIn: true });
    expect(deck.theme.id).toBe('brand');
    expect(deck.aspect).toEqual({ width: 5760, height: 1080 });
    expect(deck.slides[0].layout).toBe('walk-in');
    const logos = deck.slides.filter((s) => s.elements.some((e) => e.kind === 'image' && e.src === logo)).map((s) => s.layout);
    expect(logos).toEqual(['walk-in', 'title', 'closing']);
  });
});
