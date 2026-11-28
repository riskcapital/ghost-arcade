import { describe, expect, it } from 'vitest';
import { createDeck, createSlide, duplicateSlide, layoutElements, DECK_LAYOUTS } from './deckLayouts';
import { clampStep, deckSteps, nextStep, previousStep, slideBuildCount, stepLabel } from './deckSteps';
import { normalizeDeck, deckColor } from './deckNormalize';
import { buildDeckPage, isDeckPage, scriptSafeJson } from './deckPage';
import { deckJsonFromReply, deckAiPrompt } from './deckAi';
import type { PresentationDeck } from './deckTypes';

function deckOf(...builds: number[][]): PresentationDeck {
  const deck = createDeck('Test');
  deck.slides = builds.map((list) => ({
    ...createSlide('blank'),
    elements: list.map((build, i) => ({ id: `e${i}-${build}-${Math.random()}`, kind: 'text' as const, role: 'body' as const, text: 'x', align: 'left' as const, rect: { x: 0, y: 0, w: 1, h: 1 }, build, entrance: 'fade' as const })),
  }));
  return deck;
}

describe('deck steps', () => {
  it('plays every slide, then every click inside it', () => {
    const deck = deckOf([0], [0, 1, 2], [0]);
    expect(deckSteps(deck).map(stepLabel)).toEqual(['1', '2', '2.1', '2.2', '3']);
  });

  it('counts one click per bullet line after the first when lines are revealed', () => {
    const slide = createSlide('bullets');
    // Starts on click 1 with three lines: clicks 1, 2, 3.
    expect(slideBuildCount(slide)).toBe(3);
  });

  it('stops at the ends instead of wrapping', () => {
    const deck = deckOf([0, 1], [0]);
    expect(previousStep(deck, { slide: 0, build: 0 })).toEqual({ slide: 0, build: 0 });
    expect(nextStep(deck, { slide: 1, build: 0 })).toEqual({ slide: 1, build: 0 });
    expect(nextStep(deck, { slide: 0, build: 1 })).toEqual({ slide: 1, build: 0 });
    expect(previousStep(deck, { slide: 1, build: 0 })).toEqual({ slide: 0, build: 1 });
  });

  it('clamps a step that no longer exists after an edit', () => {
    const deck = deckOf([0, 1]);
    expect(clampStep(deck, { slide: 7, build: 9 })).toEqual({ slide: 0, build: 1 });
    expect(clampStep(deck, { slide: -2, build: Number.NaN })).toEqual({ slide: 0, build: 0 });
  });
});

describe('deck layouts', () => {
  it('every layout but blank has something on it, inside the slide', () => {
    for (const { id } of DECK_LAYOUTS) {
      const els = layoutElements(id);
      if (id === 'blank') expect(els).toEqual([]);
      else expect(els.length).toBeGreaterThan(0);
      for (const el of els) {
        expect(el.rect.x + el.rect.w).toBeLessThanOrEqual(1.0001);
        expect(el.rect.y + el.rect.h).toBeLessThanOrEqual(1.0001);
      }
    }
  });

  it('duplicates a slide with fresh ids', () => {
    const slide = createSlide('kpi-row');
    const copy = duplicateSlide(slide);
    expect(copy.id).not.toBe(slide.id);
    expect(copy.elements.map((e) => e.id)).not.toEqual(slide.elements.map((e) => e.id));
    expect(copy.elements.length).toBe(slide.elements.length);
  });
});

describe('normalizeDeck', () => {
  it('keeps a good deck as it is', () => {
    const deck = createDeck('Keep');
    const { deck: out, problems } = normalizeDeck(JSON.parse(JSON.stringify(deck)));
    expect(problems).toEqual([]);
    expect(out).toEqual(deck);
  });

  it('turns a model\'s loose reply into a deck the page can draw, and says what it fixed', () => {
    const { deck, problems } = normalizeDeck({
      name: 'From a model',
      theme: { id: 'paper', accent: 'red; background:url(x)' },
      slides: [
        { layout: 'nonsense', elements: [{ kind: 'chart', text: 'Hi', rect: { x: 2, y: -1, w: 5, h: 5 } }, 'oops', { kind: 'kpi', value: '12.5', build: 99 }] },
        42,
      ],
    });
    expect(deck.slides).toHaveLength(1);
    expect(deck.slides[0].layout).toBe('blank');
    expect(deck.theme.accent).toBe('#2f55e6');
    const [text, kpi] = deck.slides[0].elements;
    expect(text).toMatchObject({ kind: 'text', text: 'Hi' });
    expect(text.rect.x).toBeLessThanOrEqual(1);
    expect(kpi).toMatchObject({ kind: 'kpi', value: 12.5, build: 40 });
    expect(problems.join(' ')).toMatch(/kind "chart"/);
    expect(problems.join(' ')).toMatch(/slide 2: not an object/);
  });

  it('gives duplicate ids new ones, so edits by id stay unambiguous', () => {
    const el = { id: 'same', kind: 'text', role: 'body', text: 'a', rect: { x: 0, y: 0, w: 1, h: 1 } };
    const { deck } = normalizeDeck({ slides: [{ id: 's', elements: [el, el] }, { id: 's', elements: [] }] });
    expect(new Set(deck.slides.map((s) => s.id)).size).toBe(2);
    expect(new Set(deck.slides[0].elements.map((e) => e.id)).size).toBe(2);
  });

  it('never ends up with no slides', () => {
    expect(normalizeDeck(null).deck.slides.length).toBe(1);
  });

  it('only lets hex colours and transparent through', () => {
    expect(deckColor('#abc', 'x')).toBe('#abc');
    expect(deckColor('transparent', 'x')).toBe('transparent');
    expect(deckColor('red', 'x')).toBe('x');
    expect(deckColor('#fff;}', 'x')).toBe('x');
  });
});

describe('deck page', () => {
  it('is see-through around the slide and marked as a deck', () => {
    const html = buildDeckPage(createDeck('Page'));
    expect(html).toMatch(/<meta name="ghost-arcade-background" content="transparent">/);
    expect(isDeckPage(html)).toBe(true);
    expect(isDeckPage('<html></html>')).toBe(false);
  });

  it('cannot be broken out of by text on a slide', () => {
    const deck = createDeck('</title><script>alert(1)</script>');
    deck.slides[0].elements[0] = { ...deck.slides[0].elements[0], kind: 'text', text: '</script><script>alert(2)</script>' } as never;
    const html = buildDeckPage(deck);
    expect(html).not.toMatch(/<script>alert/);
    expect(scriptSafeJson('</script>')).toBe('"\\u003c/script\\u003e"');
    // The data still reads back as written.
    const json = /<script type="application\/json" id="deck-data">([\s\S]*?)<\/script>/.exec(html)![1];
    expect(JSON.parse(json).slides[0].elements[0].text).toBe('</script><script>alert(2)</script>');
  });

  it('animates from the page clock only, so Render to video records the builds', () => {
    const html = buildDeckPage(createDeck('Clock'));
    expect(html).toMatch(/requestAnimationFrame\(frame\)/);
    expect(html).not.toMatch(/transition:|@keyframes|setInterval\(/);
  });
});

describe('deck AI replies', () => {
  it('finds the deck in a reply with or without code fences', () => {
    expect(deckJsonFromReply('{"name":"a"}')).toEqual({ name: 'a' });
    expect(deckJsonFromReply('Here you go:\n```json\n{"name":"b"}\n```\nEnjoy')).toEqual({ name: 'b' });
    expect(() => deckJsonFromReply('no deck here')).toThrow(/no deck/);
  });

  it('asks for a change to the current deck, or a new one', () => {
    expect(deckAiPrompt('make it shorter', createDeck('Now'))).toMatch(/current deck[\s\S]*"name":"Now"[\s\S]*make it shorter/);
    expect(deckAiPrompt('a pitch', null)).toMatch(/new deck[\s\S]*a pitch/);
  });
});
