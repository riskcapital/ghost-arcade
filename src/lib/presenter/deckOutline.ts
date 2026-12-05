/**
 * From an outline to slides. Someone pastes what they want to say, the way
 * they would write it in an email:
 *
 *   Q4 results
 *   - For the board, January 2027
 *   Revenue
 *   - $14.2M revenue this year, +28% on last year
 *   What we learned
 *   - Customers want it faster
 *   - Support load halved
 *
 * The first heading is the title slide. A heading with a number becomes a
 * big number; two or three numbers, a row of them; a quoted line, a quote;
 * a heading alone, a section; anything else, points that arrive one click
 * at a time.
 */
import { createSlide } from './deckLayouts';
import { arrangeSlide, type Arrangement, type SlideContent } from './deckRedesign';
import { newDeckId, type DeckKpiElement, type DeckSlide, type PresentationDeck } from './deckTypes';

export interface OutlineSection { heading: string; points: string[] }

const POINT = /^\s*(?:[-*•–]|\d+[.)])\s+/;

export function parseOutline(text: string): OutlineSection[] {
  const sections: OutlineSection[] = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const isPoint = POINT.test(raw) || /^\s{2,}\S/.test(raw);
    const line = raw.replace(POINT, '').trim();
    if (!line) continue;
    if (isPoint && sections.length) sections[sections.length - 1].points.push(line);
    else if (isPoint) sections.push({ heading: line, points: [] });
    else sections.push({ heading: line.replace(/^#+\s*/, ''), points: [] });
  }
  return sections;
}

/**
 * A number at the start of a line, with what it means after it:
 * "$14.2M revenue this year, +28% on last year".
 */
export function numberFrom(line: string): { kpi: Omit<DeckKpiElement, 'id' | 'rect' | 'build' | 'entrance' | 'align'>; rest: string } | null {
  const m = /^([$€£¥]?)\s*(\d[\d,]*(?:\.\d+)?)\s*(%|x|×|[kKmMbB]n?|bn|million|billion|thousand)?(?=\s|$|,)/.exec(line.trim());
  if (!m) return null;
  const value = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  const word = (m[3] ?? '').toLowerCase();
  const suffix = word === 'million' || word === 'm' ? 'M' : word === 'billion' || word === 'b' || word === 'bn' ? 'B' : word === 'thousand' || word === 'k' ? 'k' : word === '×' ? 'x' : (m[3] ?? '');
  const decimals = (m[2].split('.')[1] ?? '').length;
  const rest = line.trim().slice(m[0].length).replace(/^[\s,:–-]+/, '');
  const [label, ...more] = rest.split(/,\s*/);
  return {
    kpi: { kind: 'kpi', value, decimals, prefix: m[1] ?? '', suffix, label: label ?? '', delta: more.join(', '), countUp: true },
    rest,
  };
}

const QUOTED = /^["“'‘].+["”'’]$/;

function empty(): SlideContent {
  return { titles: [], subtitles: [], body: [], bullets: [], quotes: [], captions: [], kpis: [], images: [], charts: [], logos: [] };
}

function kpiOf(k: NonNullable<ReturnType<typeof numberFrom>>['kpi']): DeckKpiElement {
  return { ...k, id: newDeckId('el'), rect: { x: 0, y: 0, w: 1, h: 1 }, build: 0, entrance: 'zoom', align: 'left' };
}

/** One section of an outline as a slide's content, and the arrangement it suits. */
export function sectionContent(section: OutlineSection): { content: SlideContent; arr: Arrangement } {
  const c = empty();
  const numbers = section.points.map(numberFrom);
  if (QUOTED.test(section.heading)) {
    c.quotes.push(section.heading);
    if (section.points[0]) c.captions.push(section.points[0]);
    return { content: c, arr: 'quote' };
  }
  if (section.points.length >= 1 && section.points.length <= 3 && numbers.every(Boolean)) {
    c.kpis.push(...numbers.map((n) => kpiOf(n!.kpi)));
    if (c.kpis.length === 1) {
      c.captions.push(section.heading);
      return { content: c, arr: 'kpi' };
    }
    c.titles.push(section.heading);
    return { content: c, arr: c.kpis.length === 3 ? 'kpi-row' : 'kpi-stack' };
  }
  c.titles.push(section.heading);
  if (!section.points.length) return { content: c, arr: 'section' };
  c.bullets.push(...section.points);
  return { content: c, arr: 'bullets' };
}

/**
 * A deck from an outline, in the look (theme, stage) of `base`. Long lists
 * go on to a second slide. A closing slide ends it unless the outline does.
 */
export function deckFromOutline(text: string, base: PresentationDeck, options: { walkIn?: boolean } = {}): PresentationDeck {
  const sections = parseOutline(text);
  const slides: DeckSlide[] = [];
  const add = (content: SlideContent, arr: Arrangement) => { slides.push(fill(createSlide('blank'), content, arr, base)); };
  const [first, ...rest] = sections;
  if (options.walkIn && first) {
    const c = empty();
    c.captions.push('Welcome');
    c.titles.push(first.heading);
    c.subtitles.push('We begin shortly');
    add(c, 'walk-in');
  }
  if (first) {
    const c = empty();
    c.titles.push(first.heading);
    if (first.points[0]) c.subtitles.push(first.points[0]);
    if (first.points.length > 1) c.captions.push(first.points[1]);
    add(c, 'title');
  }
  for (const section of rest) {
    if (section.points.length > 6 && !section.points.every((p) => numberFrom(p))) {
      for (let i = 0; i < section.points.length; i += 6) {
        const part = { heading: i ? `${section.heading} (continued)` : section.heading, points: section.points.slice(i, i + 6) };
        const { content, arr } = sectionContent(part);
        add(content, arr);
      }
      continue;
    }
    const { content, arr } = sectionContent(section);
    add(content, arr);
  }
  const last = rest[rest.length - 1];
  if (!last || !/thank|questions|contact/i.test(last.heading)) {
    const c = empty();
    c.titles.push('Thank you');
    add(c, 'closing');
  }
  return { ...base, slides: slides.length ? slides : base.slides };
}

/** Pour content into an arrangement for a slide. */
function fill(slide: DeckSlide, content: SlideContent, arr: Arrangement, deck: PresentationDeck): DeckSlide {
  const holder: DeckSlide = { ...slide, elements: [] };
  // arrangeSlide reads content from a slide; build one with the content as elements.
  holder.elements = [
    ...content.captions.map((t) => textEl('caption', t)),
    ...content.titles.map((t) => textEl('title', t)),
    ...content.subtitles.map((t) => textEl('subtitle', t)),
    ...content.quotes.map((t) => textEl('quote', t)),
    ...content.body.map((t) => textEl('body', t)),
    ...(content.bullets.length ? [textEl('bullets', content.bullets.join('\n'))] : []),
    ...content.kpis,
  ];
  // Reading order for contentOf: captions, titles, then the rest.
  holder.elements.forEach((el, i) => { el.rect = { x: 0, y: i / 100, w: 0.1, h: 0.01 }; });
  const { slide: out } = arrangeSlide(holder, deck, arr);
  return { ...out, id: slide.id };
}

function textEl(role: 'title' | 'subtitle' | 'body' | 'bullets' | 'quote' | 'caption', text: string) {
  return { id: newDeckId('el'), kind: 'text' as const, role, text, align: 'left' as const, rect: { x: 0, y: 0, w: 1, h: 1 }, build: 0, entrance: 'rise' as const };
}
