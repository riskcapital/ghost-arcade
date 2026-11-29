/**
 * The "New presentation" walkthrough's result: a deck from four plain
 * answers. What it is for (a template), the room (a stage), the brand
 * (colors from a logo, and the logo on the opening and closing slides), and
 * what to say (an outline, AI, or the template's own sample slides).
 */
import { brandTheme, luminance, type BrandMode } from './deckBrand';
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
  content: 'outline' | 'ai' | 'sample' | 'pptx';
  outline: string;
  walkIn: boolean;
}

/** The deck on one 16:9 screen, before it goes on the stage: what AI is given to write into. */
export function wizardBase(a: WizardAnswers): PresentationDeck {
  const template = DECK_TEMPLATES.find((t) => t.id === a.templateId) ?? DECK_TEMPLATES[0];
  const deck = deckFromTemplate(template, { width: 1920, height: 1080 });
  const name = a.name.trim() || template.name;
  // The brand's colors, or the template's own in the look asked for.
  const recolor = a.colors.length > 0 || a.mode !== naturalMode(deck.theme.background);
  const colors = a.colors.length ? a.colors : [deck.theme.accent, deck.theme.accent2];
  return {
    ...deck,
    name,
    theme: recolor ? brandTheme(deck.theme, colors, a.mode) : deck.theme,
  };
}

/** Whether a template is dark or light to begin with. */
export function naturalMode(background: string): BrandMode {
  return background === 'transparent' || luminance(background) < 0.4 ? 'dark' : 'light';
}

/** A template's own look, for the walkthrough's Dark / Light choice. */
export function templateMode(templateId: string): BrandMode {
  const template = DECK_TEMPLATES.find((t) => t.id === templateId) ?? DECK_TEMPLATES[0];
  return naturalMode(deckFromTemplate(template).theme.background);
}

function logoElement(src: string, y: number): DeckImageElement {
  return { id: newDeckId('el'), kind: 'image', role: 'logo', src, fit: 'contain', radius: 0, motion: 'none', shade: 0, rect: { x: 0.42, y, w: 0.16, h: 0.12 }, build: 0, entrance: 'fade', duration: 1 };
}

/**
 * Finish a deck from the answers: the slides from the outline or the
 * sample (an AI-written deck is passed in), a walk-in slide, the logo, and
 * the stage.
 */
export function wizardDeck(a: WizardAnswers, written?: PresentationDeck | null, options: { keepLook?: boolean } = {}): PresentationDeck {
  const base = wizardBase(a);
  let deck: PresentationDeck;
  // A deck brought in (a PowerPoint) can keep its own look and shape.
  if (written && options.keepLook) deck = { ...written, name: a.name.trim() || written.name, stage: undefined };
  else if (written) deck = { ...written, name: base.name, theme: base.theme, aspect: base.aspect, stage: undefined };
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
    // The closing slide, or a template's own last word ("Thank you" as a section).
    let closing = deck.slides.findIndex((s) => s.layout === 'closing');
    const last = deck.slides.length - 1;
    if (closing < 0 && last > 0 && ['section', 'statement', 'title'].includes(deck.slides[last].layout)) closing = last;
    deck = {
      ...deck,
      slides: deck.slides.map((s, i) => {
        if (i !== opening && i !== closing && s.layout !== 'walk-in') return s;
        // Above the words on an opening slide; below them on the closing one.
        const top = Math.min(...s.elements.map((e) => e.rect.y), 1);
        const bottom = Math.max(...s.elements.map((e) => e.rect.y + e.rect.h), 0);
        const y = i === closing && i !== opening ? Math.min(0.84, bottom + 0.06) : Math.max(0.06, top - 0.16);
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
