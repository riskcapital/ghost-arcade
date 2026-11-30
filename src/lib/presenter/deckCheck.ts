/**
 * Design checks in plain words: what a good presentation coach would say
 * looking over the deck, each with where it is and, where it is safe, a
 * one-click fix.
 */
import { contrastRatio } from './deckBrand';
import { PLACEHOLDER_IMAGE } from './deckLayouts';
import { deckStage, isMultiScreen, screenOfRect } from './deckStage';
import { slideBuildCount, splitLines } from './deckSteps';
import { DECK_TEXT_SIZES, newDeckId, type DeckElement, type DeckRect, type DeckSlide, type DeckTextElement, type PresentationDeck } from './deckTypes';

export type AdviceFix = 'onto-screen' | 'bigger-text' | 'to-notes' | 'split-points';

export interface DeckAdvice {
  slide: number;
  elementId?: string;
  /** 'fix' matters on the day; 'tip' makes it better. */
  level: 'fix' | 'tip';
  message: string;
  fix?: AdviceFix;
  fixLabel?: string;
}

/** Text smaller than this (percent of the stage's height) is hard to read from the back. */
const SMALL_TEXT = 2.6;
const MANY_WORDS = 40;
const MANY_POINTS = 6;
const MANY_CLICKS = 7;

const PLACEHOLDERS = [
  'Presentation title', 'Slide title', 'Section title', 'First point', 'Subtitle or presenter name',
  'Left column text.', 'Right column text.', 'Short caption', 'A headline over the picture', 'Company name',
  'What the number is', 'First number', 'Second number', 'Third number', 'One big idea, said plainly.',
  'A short quote that says the thing.', 'Name, role', 'Title', 'Text', 'Label',
];

function words(text: string): number {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}

function textSize(el: DeckTextElement): number {
  return el.size ?? DECK_TEXT_SIZES[el.role];
}

function inside(r: DeckRect, s: DeckRect): boolean {
  return r.x >= s.x - 0.002 && r.y >= s.y - 0.002 && r.x + r.w <= s.x + s.w + 0.002 && r.y + r.h <= s.y + s.h + 0.002;
}

function overlap(a: DeckRect, b: DeckRect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.min(a.w * a.h, b.w * b.h) : 0;
}

function fill(deck: PresentationDeck, slide: DeckSlide): string | null {
  const f = slide.background ?? deck.theme.background;
  return f === 'transparent' ? null : f;
}

/** Everything worth saying about a deck, slide by slide. */
export function checkDeck(deck: PresentationDeck): DeckAdvice[] {
  const out: DeckAdvice[] = [];
  const multi = isMultiScreen(deck);
  const stage = deckStage(deck);
  const ink = deck.theme.ink;
  deck.slides.forEach((slide, i) => {
    const n = i + 1;
    const els = slide.elements;
    if (!els.length && slide.layout !== 'blank') out.push({ slide: i, level: 'fix', message: `Slide ${n} is empty.` });
    const bg = fill(deck, slide);
    if (bg && contrastRatio(ink, bg) < 4.5) {
      out.push({ slide: i, level: 'fix', message: `Text on slide ${n} is hard to read against its background. Pick a darker or lighter fill, or another theme.` });
    }
    for (const el of els) {
      const where: Pick<DeckAdvice, 'slide' | 'elementId'> = { slide: i, elementId: el.id };
      // Off the slide, or not on any screen.
      const r = el.rect;
      if (r.x < -0.002 || r.y < -0.002 || r.x + r.w > 1.002 || r.y + r.h > 1.002) {
        out.push({ ...where, level: 'fix', message: `Something on slide ${n} hangs off the edge, so part of it is cut off.`, fix: 'onto-screen', fixLabel: 'Bring it back' });
      } else if (multi && !stage.screens.some((s) => inside(r, s.rect))) {
        const touched = stage.screens.filter((s) => overlap(r, s.rect) > 0).length;
        const msg = touched >= 2
          ? `Something on slide ${n} runs across two screens: the edge between them cuts through it.`
          : touched === 1
            ? `Something on slide ${n} hangs off its screen, so part of it is not seen.`
            : `Something on slide ${n} sits where there is no screen, so nobody will see it.`;
        out.push({ ...where, level: 'fix', message: msg, fix: 'onto-screen', fixLabel: 'Fit it on a screen' });
      }
      if (el.kind === 'text') {
        const t = el.text.trim();
        if (!t) continue;
        if (PLACEHOLDERS.includes(t)) out.push({ ...where, level: 'fix', message: `Slide ${n} still says “${t}”. Replace it with your words.` });
        // Labels are small on purpose; only a really tiny one is worth a word.
        if (textSize(el) < (el.role === 'caption' ? 1.6 : SMALL_TEXT)) out.push({ ...where, level: 'tip', message: `Text on slide ${n} is small: hard to read from the back of the room.`, fix: 'bigger-text', fixLabel: 'Make it bigger' });
        if (el.role === 'bullets' && splitLines(t).length > MANY_POINTS) {
          out.push({ ...where, level: 'tip', message: `Slide ${n} has ${splitLines(t).length} points. Five or fewer land better; the rest can go on a second slide.`, fix: 'split-points', fixLabel: 'Split the slide' });
        } else if (words(t) > MANY_WORDS && el.role !== 'quote') {
          out.push({ ...where, level: 'tip', message: `Slide ${n} has a lot of words (${words(t)}). People read or listen, not both: keep the key line and say the rest.`, fix: 'to-notes', fixLabel: 'Move the rest to notes' });
        }
      } else if (el.kind === 'image' && el.src === PLACEHOLDER_IMAGE) {
        out.push({ ...where, level: 'fix', message: `Slide ${n} still has the stand-in picture. Choose your own.` });
      } else if ((el.kind === 'image' && el.role !== 'logo') || el.kind === 'video' || el.kind === 'chart') {
        // Whole sentences, so each translates as one.
        const message = el.kind === 'image'
          ? `Slide ${n} has a picture with no description. A line saying what it shows helps anyone who can't see it.`
          : el.kind === 'video'
            ? `Slide ${n} has a video with no description. A line saying what it shows helps anyone who can't see it.`
            : `Slide ${n} has a chart with no description. A line saying what it shows helps anyone who can't see it.`;
        if (!el.alt) out.push({ ...where, level: 'tip', message });
      }
    }
    // Text on text.
    const texts = els.filter((e) => e.kind === 'text' || e.kind === 'kpi');
    for (let a = 0; a < texts.length; a++) {
      for (let b = a + 1; b < texts.length; b++) {
        if (overlap(texts[a].rect, texts[b].rect) > 0.3) {
          out.push({ slide: i, elementId: texts[b].id, level: 'tip', message: `Two pieces of text overlap on slide ${n}.` });
          a = texts.length;
          break;
        }
      }
    }
    const clicks = slideBuildCount(slide);
    if (clicks > MANY_CLICKS) out.push({ slide: i, level: 'tip', message: `Slide ${n} takes ${clicks} clicks. That many can feel slow; show more at once.` });
  });
  const withNotes = deck.slides.filter((s) => s.notes.trim()).length;
  if (deck.slides.length >= 4 && withNotes === 0) {
    out.push({ slide: 0, level: 'tip', message: 'None of the slides has speaker notes. Notes show only to you, on the speaker view: write what you want to say.' });
  }
  return out;
}

/** Apply a one-click fix. Returns the slides to put in its place (a split makes two). */
export function applyFix(deck: PresentationDeck, advice: DeckAdvice): DeckSlide[] | null {
  const slide = deck.slides[advice.slide];
  const el = slide?.elements.find((e) => e.id === advice.elementId);
  if (!slide || !el || !advice.fix) return null;
  const copy = structuredClone(slide);
  const target = copy.elements.find((e) => e.id === el.id)!;
  switch (advice.fix) {
    case 'onto-screen': {
      const stage = deckStage(deck);
      const screen = isMultiScreen(deck) ? screenOfRect(stage, target.rect).rect : { x: 0, y: 0, w: 1, h: 1 };
      target.rect = fitInto(target.rect, screen);
      return [copy];
    }
    case 'bigger-text':
      if (target.kind !== 'text') return null;
      target.size = SMALL_TEXT + 0.6;
      return [copy];
    case 'to-notes': {
      if (target.kind !== 'text') return null;
      const sentences = target.text.trim().split(/(?<=[.!?])\s+/);
      target.text = sentences[0];
      copy.notes = [copy.notes.trim(), sentences.slice(1).join(' ')].filter(Boolean).join('\n\n');
      return [copy];
    }
    case 'split-points': {
      if (target.kind !== 'text') return null;
      const lines = splitLines(target.text);
      const half = Math.ceil(lines.length / 2);
      target.text = lines.slice(0, half).join('\n');
      const second: DeckSlide = structuredClone(slide);
      second.id = newDeckId('slide');
      second.elements = second.elements.map((e: DeckElement) => {
        const next = { ...e, id: newDeckId('el') };
        if (e.id === el.id && next.kind === 'text') next.text = lines.slice(half).join('\n');
        if (next.kind === 'text' && next.role === 'title') next.text = `${next.text} (continued)`;
        return next;
      });
      return [copy, second];
    }
  }
  return null;
}

/** A rect moved (and shrunk if it must be) to lie inside an area, with a small margin. */
export function fitInto(r: DeckRect, area: DeckRect): DeckRect {
  const m = 0.04;
  const w = Math.min(r.w, area.w * (1 - m * 2));
  const h = Math.min(r.h, area.h * (1 - m * 2));
  const x = Math.min(Math.max(r.x, area.x + area.w * m), area.x + area.w * (1 - m) - w);
  const y = Math.min(Math.max(r.y, area.y + area.h * m), area.y + area.h * (1 - m) - h);
  return { x, y, w, h };
}
