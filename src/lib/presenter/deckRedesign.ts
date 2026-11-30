/**
 * "Make it better": the same content laid out other ways. A slide's
 * content (its titles, text, numbers, pictures and charts) is taken out
 * and poured into arrangements that suit it; nothing is written, so
 * nothing is invented, and it works without AI.
 */
import { layoutElements } from './deckLayouts';
import { deckStage, isMultiScreen, mainScreen, placeOnStage, screensInOrder } from './deckStage';
import { splitLines } from './deckSteps';
import { newDeckId, type DeckChartElement, type DeckElement, type DeckImageElement, type DeckKpiElement, type DeckLayoutId, type DeckLiveElement, type DeckPollElement, type DeckRect, type DeckShapeElement, type DeckVideoElement, type DeckTableElement, type DeckIconElement, type DeckSlide, type DeckTextElement, type PresentationDeck } from './deckTypes';

export interface SlideContent {
  titles: string[];
  subtitles: string[];
  body: string[];
  bullets: string[];
  quotes: string[];
  captions: string[];
  kpis: DeckKpiElement[];
  images: DeckImageElement[];
  charts: DeckChartElement[];
  /** Logos (and live windows and polls) stay as they are, where they are. */
  logos: (DeckImageElement | DeckLiveElement | DeckPollElement | DeckShapeElement | DeckVideoElement | DeckTableElement | DeckIconElement)[];
}

/** What is on a slide, by kind, in reading order (top to bottom). */
export function contentOf(slide: DeckSlide): SlideContent {
  const c: SlideContent = { titles: [], subtitles: [], body: [], bullets: [], quotes: [], captions: [], kpis: [], images: [], charts: [], logos: [] };
  const ordered = slide.elements.slice().sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
  for (const el of ordered) {
    if (el.kind === 'kpi') c.kpis.push(el);
    else if (el.kind === 'image') (el.role === 'logo' ? c.logos : c.images).push(el);
    else if (el.kind === 'chart') c.charts.push(el);
    else if (el.kind === 'live' || el.kind === 'poll' || el.kind === 'shape' || el.kind === 'video' || el.kind === 'table' || el.kind === 'icon') c.logos.push(el);
    else if (el.role === 'bullets') c.bullets.push(...splitLines(el.text));
    else if (el.text.trim()) {
      const list = { title: c.titles, subtitle: c.subtitles, body: c.body, quote: c.quotes, caption: c.captions }[el.role];
      list.push(el.text.trim());
    }
  }
  return c;
}

/** Arrangements beyond the slide layouts. */
export type Arrangement = DeckLayoutId | 'kpi-side' | 'kpi-stack' | 'title-left' | 'title-low';

const M = 0.08;

function text(role: DeckTextElement['role'], rect: DeckRect, extra: Partial<DeckTextElement> = {}): DeckTextElement {
  return { id: newDeckId('el'), kind: 'text', role, text: '', rect, align: 'left', build: 0, entrance: 'rise', ...extra };
}
function kpiSlot(rect: DeckRect, extra: Partial<DeckKpiElement> = {}): DeckKpiElement {
  return { id: newDeckId('el'), kind: 'kpi', value: 0, decimals: 0, prefix: '', suffix: '', label: '', delta: '', countUp: true, align: 'left', rect, build: 0, entrance: 'zoom', ...extra };
}

/** The empty elements of an arrangement on a 16:9 slide. */
function slots(arr: Arrangement): DeckElement[] {
  if (arr === 'kpi-side') {
    return [
      kpiSlot({ x: M, y: 0.26, w: 0.46, h: 0.46 }, { size: 20 }),
      text('caption', { x: 0.58, y: 0.3, w: 0.34, h: 0.06 }, { entrance: 'fade' }),
      text('title', { x: 0.58, y: 0.37, w: 0.34, h: 0.3 }, { size: 5.6, entrance: 'words', delay: 0.3 }),
      text('body', { x: 0.58, y: 0.68, w: 0.34, h: 0.18 }, { entrance: 'blur', delay: 0.6 }),
    ];
  }
  if (arr === 'kpi-stack') {
    return [
      text('title', { x: M, y: 0.3, w: 0.36, h: 0.36 }, { size: 6.4, entrance: 'mask' }),
      kpiSlot({ x: 0.5, y: 0.1, w: 0.42, h: 0.26 }, { size: 11 }),
      kpiSlot({ x: 0.5, y: 0.38, w: 0.42, h: 0.26 }, { size: 11, build: 1 }),
      kpiSlot({ x: 0.5, y: 0.66, w: 0.42, h: 0.26 }, { size: 11, build: 2 }),
    ];
  }
  if (arr === 'title-left') {
    return [
      text('caption', { x: M, y: 0.3, w: 0.6, h: 0.06 }, { entrance: 'slide-right' }),
      text('title', { x: M, y: 0.37, w: 0.7, h: 0.26 }, { size: 10, entrance: 'mask', gradient: true }),
      text('subtitle', { x: M, y: 0.65, w: 0.6, h: 0.1 }, { entrance: 'rise', delay: 0.4 }),
    ];
  }
  if (arr === 'title-low') {
    return [
      text('caption', { x: M, y: 0.56, w: 0.6, h: 0.05 }, { entrance: 'fade' }),
      text('title', { x: M, y: 0.62, w: 0.84, h: 0.18 }, { size: 8.5, entrance: 'words' }),
      text('subtitle', { x: M, y: 0.81, w: 0.6, h: 0.08 }, { entrance: 'blur', delay: 0.5 }),
    ];
  }
  return layoutElements(arr);
}

/** The arrangement mirrored, left to right. */
function mirrored(elements: DeckElement[]): DeckElement[] {
  return elements.map((el) => ({
    ...el,
    rect: { ...el.rect, x: 1 - el.rect.x - el.rect.w },
    ...('align' in el && el.align !== 'center' ? { align: el.align === 'left' ? 'right' : 'left' } : {}),
  })) as DeckElement[];
}

/**
 * Pour content into an arrangement. Slots with nothing for them are left
 * out. Returns the elements and how many pieces of content found no slot.
 */
export function pour(arr: Arrangement, content: SlideContent, mirror = false): { elements: DeckElement[]; left: number } {
  const q = {
    title: [...content.titles],
    subtitle: [...content.subtitles],
    body: [...content.body],
    bullets: [...content.bullets],
    quote: [...content.quotes],
    caption: [...content.captions],
    kpi: [...content.kpis],
    image: [...content.images],
    chart: [...content.charts],
  };
  const out: DeckElement[] = [];
  for (const slot of mirror ? mirrored(slots(arr)) : slots(arr)) {
    if (slot.kind === 'text') {
      let value: string | undefined;
      if (slot.role === 'title') value = q.title.shift() ?? q.quote.shift();
      else if (slot.role === 'subtitle') value = q.subtitle.shift() ?? (q.title.length ? undefined : q.body.shift());
      else if (slot.role === 'caption') value = q.caption.shift();
      else if (slot.role === 'quote') value = q.quote.shift() ?? q.title.shift();
      else if (slot.role === 'bullets') value = q.bullets.length ? q.bullets.splice(0).join('\n') : q.body.length > 1 ? q.body.splice(0).join('\n') : undefined;
      // A body slot (a column) takes the next text, or half of the points left.
      else value = q.body.shift() ?? (q.bullets.length ? q.bullets.splice(0, Math.ceil(q.bullets.length / 2)).join('\n') : q.subtitle.shift());
      if (value) out.push({ ...slot, text: value });
    } else if (slot.kind === 'kpi') {
      const k = q.kpi.shift();
      if (k) out.push({ ...k, id: newDeckId('el'), rect: slot.rect, align: slot.align, size: slot.size ?? k.size, build: slot.build, entrance: slot.entrance });
    } else if (slot.kind === 'image') {
      const img = q.image.shift();
      if (img) out.push({ ...img, id: newDeckId('el'), rect: slot.rect, radius: slot.radius, shade: slot.shade, motion: slot.motion, build: slot.build, entrance: slot.entrance });
    } else if (slot.kind === 'chart') {
      const ch = q.chart.shift();
      if (ch) out.push({ ...ch, id: newDeckId('el'), rect: slot.rect, build: slot.build, entrance: slot.entrance });
    }
  }
  // A small label ("Chapter") may be left out; anything else left over is lost content.
  const left = Object.entries(q).reduce((n, [k, list]) => n + (k === 'caption' ? 0 : list.length), 0);
  return { elements: out, left };
}

function layoutOf(arr: Arrangement): DeckLayoutId {
  if (arr === 'title-left' || arr === 'title-low') return 'title';
  return arr === 'kpi-side' ? 'kpi' : arr === 'kpi-stack' ? 'kpi-row' : arr;
}

/** A slide holding this content in an arrangement, on the deck's stage. */
export function arrangeSlide(slide: DeckSlide, deck: PresentationDeck, arr: Arrangement, mirror = false): { slide: DeckSlide; left: number } {
  const { elements, left } = pour(arr, contentOf(slide), mirror);
  const layout = layoutOf(arr);
  const placed = isMultiScreen(deck) ? placeOnStage(elements, layout, deckStage(deck)) : elements;
  // Logos are already where they belong on the stage.
  return { slide: { ...slide, id: newDeckId('slide'), layout, elements: [...placed, ...contentOf(slide).logos] }, left };
}

/** Arrangements that suit the content, best first. */
function candidates(c: SlideContent): { arr: Arrangement; mirror?: boolean; name: string }[] {
  if (c.charts.length) return [
    { arr: 'chart-insight', name: 'Chart with the takeaway' },
    { arr: 'chart', name: 'Chart, full width' },
    { arr: 'chart-insight', mirror: true, name: 'Takeaway on the right' },
  ];
  if (c.images.length) return [
    { arr: 'image-left', name: 'Picture beside the text' },
    { arr: 'image-full', name: 'Text over the picture' },
    { arr: 'image-left', mirror: true, name: 'Picture on the right' },
  ];
  if (c.kpis.length >= 2) return [
    { arr: 'kpi-row', name: 'Numbers in a row' },
    { arr: 'kpi-stack', name: 'Numbers stacked' },
    { arr: 'kpi-stack', mirror: true, name: 'Numbers on the left' },
  ];
  if (c.kpis.length === 1) return [
    { arr: 'kpi', name: 'One big number' },
    { arr: 'kpi-side', name: 'Number with the story' },
    { arr: 'kpi-side', mirror: true, name: 'Story first' },
  ];
  if (c.quotes.length) return [
    { arr: 'quote', name: 'Quote' },
    { arr: 'statement', name: 'One big line' },
    { arr: 'section', name: 'Bold and left' },
  ];
  if (c.bullets.length || c.body.length) return [
    { arr: 'bullets', name: 'Points, one per click' },
    { arr: 'agenda', name: 'Title beside the points' },
    { arr: 'split', name: 'Two columns' },
    { arr: 'agenda', mirror: true, name: 'Points on the left' },
  ];
  return [
    { arr: 'title', name: 'Centered' },
    { arr: 'title-left', name: 'Bold and left' },
    { arr: 'title-low', name: 'Low, like a film title' },
    { arr: 'section', name: 'Section opener' },
    { arr: 'statement', name: 'One big line' },
  ];
}

export interface Redesign { name: string; slide: DeckSlide }

/**
 * On a stage of two to four screens, points that match the screens one for
 * one: the title on the main screen, then each point big on its own screen,
 * one click each.
 */
function spreadAcrossScreens(slide: DeckSlide, deck: PresentationDeck): DeckSlide | null {
  if (!isMultiScreen(deck)) return null;
  const stage = deckStage(deck);
  const screens = screensInOrder(stage);
  const c = contentOf(slide);
  if (c.kpis.length || c.images.length || c.charts.length) return null;
  const points = c.bullets.length ? c.bullets : c.body;
  if (screens.length < 2 || points.length !== screens.length) return null;
  const main = mainScreen(stage).rect;
  const elements: DeckElement[] = [];
  if (c.titles[0]) {
    elements.push(text('caption', { x: main.x + main.w * M, y: main.y + main.h * 0.1, w: main.w * (1 - M * 2), h: main.h * 0.07 }, { text: c.titles[0], align: 'center', entrance: 'fade' }));
  }
  screens.forEach((s, i) => {
    const r = s.rect;
    elements.push(text('title', { x: r.x + r.w * M, y: r.y + r.h * 0.34, w: r.w * (1 - M * 2), h: r.h * 0.32 }, {
      text: points[i], align: 'center', size: Math.round(6.4 * r.h * 100) / 100, build: i + 1, entrance: 'words', gradient: i === Math.floor(screens.length / 2),
    }));
  });
  return { ...slide, layout: 'bullets', elements: [...elements, ...c.logos] };
}

/** A layout's fingerprint: where things are, not what they say. */
function signature(slide: DeckSlide): string {
  return slide.elements.map((e) => `${e.kind}:${e.rect.x.toFixed(2)},${e.rect.y.toFixed(2)},${e.rect.w.toFixed(2)}`).sort().join('|');
}

/**
 * Up to three other designs for a slide, each holding all of its content.
 * The notes, background and transition stay as they were.
 */
export function redesignSlide(slide: DeckSlide, deck: PresentationDeck, count = 3): Redesign[] {
  const out: Redesign[] = [];
  const seen = new Set([signature(slide)]);
  const spread = spreadAcrossScreens(slide, deck);
  if (spread) {
    seen.add(signature(spread));
    out.push({ name: 'One point per screen', slide: spread });
  }
  for (const cand of candidates(contentOf(slide))) {
    const { slide: next, left } = arrangeSlide(slide, deck, cand.arr, cand.mirror);
    if (left > 0 || !next.elements.length) continue;
    const sig = signature(next);
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({ name: cand.name, slide: { ...next, id: slide.id } });
    if (out.length >= count) break;
  }
  return out;
}
