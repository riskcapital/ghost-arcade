/**
 * The "New presentation" walkthrough's result: a deck from four plain
 * answers. What it is for (a template), the room (a stage), the brand
 * (colors from a logo, and the logo on the opening and closing slides), and
 * what to say (an outline, AI, or the template's own sample slides).
 */
import { brandTheme, type BrandMode } from './deckBrand';
import { createDeck, createSlide } from './deckLayouts';
import { deckFromOutline } from './deckOutline';
import { applyStage, onStageOf } from './deckStage';
import { DECK_TEMPLATES, deckFromTemplate } from './deckTemplates';
import { newDeckId, type DeckImageElement, type DeckStageShapeId, type DeckTextElement, type PresentationDeck } from './deckTypes';

export interface WizardAnswers {
  name: string;
  templateId: string;
  shape: DeckStageShapeId;
  logo: string | null;
  /** Brand colors, main first (from the logo, or picked). Empty: the template's own. */
  colors: string[];
  mode: BrandMode;
  /** Put the logo on the opening and closing slides. */
  logoOnSlides: boolean;
  content: 'outline' | 'ai' | 'sample';
  outline: string;
  walkIn: boolean;
}

/** The deck on one 16:9 screen, before it goes on the stage: what AI is given to write into. */
export function wizardBase(a: WizardAnswers): PresentationDeck {
  const template = DECK_TEMPLATES.find((t) => t.id === a.templateId) ?? DECK_TEMPLATES[0];
  const deck = deckFromTemplate(template, { width: 1920, height: 1080 });
  const name = a.name.trim() || template.name;
  return {
    ...deck,
    name,
    theme: a.colors.length ? brandTheme(deck.theme, a.colors, a.mode) : deck.theme,
  };
}

function logoElement(src: string, y: number): DeckImageElement {
  return { id: newDeckId('el'), kind: 'image', src, fit: 'contain', radius: 0, motion: 'none', shade: 0, rect: { x: 0.42, y, w: 0.16, h: 0.12 }, build: 0, entrance: 'fade', duration: 1 };
}

/**
 * Finish a deck from the answers: the slides from the outline or the
 * sample (an AI-written deck is passed in), a walk-in slide, the logo, and
 * the stage.
 */
export function wizardDeck(a: WizardAnswers, written?: PresentationDeck | null): PresentationDeck {
  const base = wizardBase(a);
  let deck: PresentationDeck;
  if (written) deck = { ...written, name: base.name, theme: base.theme, aspect: base.aspect, stage: undefined };
  else if (a.content === 'outline' && a.outline.trim()) deck = deckFromOutline(a.outline, base, { walkIn: a.walkIn });
  else deck = base;
  // The name given is the opening slide's title.
  if (!written && a.name.trim() && deck === base) {
    let done = false;
    deck = {
      ...deck,
      slides: deck.slides.map((s) => {
        if (done || s.layout !== 'title') return s;
        done = true;
        return { ...s, elements: s.elements.map((e) => (e.kind === 'text' && e.role === 'title' ? { ...e, text: a.name.trim() } : e)) };
      }),
    };
  }
  if (a.walkIn && !deck.slides.some((s) => s.layout === 'walk-in')) {
    const walk = createSlide('walk-in');
    const title = walk.elements.find((e): e is DeckTextElement => e.kind === 'text' && e.role === 'title');
    if (title) title.text = deck.name;
    deck = { ...deck, slides: [walk, ...deck.slides] };
  }
  if (a.logo && a.logoOnSlides) {
    const opening = deck.slides.findIndex((s) => s.layout === 'title');
    const closing = deck.slides.findIndex((s) => s.layout === 'closing');
    deck = {
      ...deck,
      slides: deck.slides.map((s, i) => {
        if (i !== opening && i !== closing && s.layout !== 'walk-in') return s;
        // Above the words on an opening slide; below them on the closing one.
        const top = Math.min(...s.elements.map((e) => e.rect.y), 1);
        const y = s.layout === 'closing' ? 0.72 : Math.max(0.06, top - 0.16);
        return { ...s, elements: [logoElement(a.logo!, y), ...s.elements] };
      }),
    };
  }
  return a.shape === 'single' ? deck : onStageOf(deck, applyStage(createDeck('Stage'), a.shape));
}

/** What AI is asked for, from the answers. */
export function wizardBrief(a: WizardAnswers, purpose: string): string {
  const lines = [
    `A presentation called "${a.name.trim() || purpose}" (${purpose}).`,
    a.outline.trim() ? `What it should say:\n${a.outline.trim()}` : 'Write the content: around 10 slides.',
    'Keep the theme as it is. Use big numbers and charts where there are numbers, and few words on each slide; put what to say in the notes.',
  ];
  return lines.join('\n\n');
}
