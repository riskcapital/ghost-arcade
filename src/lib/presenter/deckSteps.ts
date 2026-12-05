/**
 * Moving through a deck: every slide, then every click inside it.
 *
 * Slide 2 with two builds plays as 2.0 (the slide opens), 2.1, 2.2, then on
 * to 3.0. A bullet list that reveals its lines takes one click per line
 * after its first.
 */
import type { DeckElement, DeckSlide, DeckStep, PresentationDeck } from './deckTypes';

/** The last click this element's content uses. */
export function elementLastBuild(el: DeckElement): number {
  if (el.kind === 'text' && el.revealLines) return el.build + Math.max(0, splitLines(el.text).length - 1);
  if (el.kind === 'chart' && el.buildSeries) return el.build + Math.max(0, el.series.length - 1);
  // After the header, each row is a click.
  if (el.kind === 'table' && el.buildRows) return el.build + Math.max(0, el.rows.length - (el.header ? 1 : 0) - 1);
  return el.build;
}

/** How many clicks a slide takes after it opens. */
export function slideBuildCount(slide: DeckSlide): number {
  let last = 0;
  for (const el of slide.elements) last = Math.max(last, elementLastBuild(el));
  return last;
}

/** Non-empty lines of a bullet list. */
export function splitLines(value: string): string[] {
  return String(value ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** Every step of the deck, in order. */
export function deckSteps(deck: PresentationDeck): DeckStep[] {
  const steps: DeckStep[] = [];
  deck.slides.forEach((slide, index) => {
    const builds = slideBuildCount(slide);
    for (let build = 0; build <= builds; build++) steps.push({ slide: index, build });
  });
  return steps;
}

/** A step inside the deck: past the end goes to the last step, before the start to the first. */
export function clampStep(deck: PresentationDeck, step: DeckStep): DeckStep {
  if (!deck.slides.length) return { slide: 0, build: 0 };
  const slide = Math.max(0, Math.min(deck.slides.length - 1, Math.floor(Number(step.slide) || 0)));
  const build = Math.max(0, Math.min(slideBuildCount(deck.slides[slide]), Math.floor(Number(step.build) || 0)));
  return { slide, build };
}

export function stepIndex(deck: PresentationDeck, step: DeckStep): number {
  const at = clampStep(deck, step);
  return deckSteps(deck).findIndex((s) => s.slide === at.slide && s.build === at.build);
}

export function nextStep(deck: PresentationDeck, step: DeckStep): DeckStep {
  const steps = deckSteps(deck);
  const i = stepIndex(deck, step);
  return steps[Math.min(steps.length - 1, i + 1)] ?? { slide: 0, build: 0 };
}

export function previousStep(deck: PresentationDeck, step: DeckStep): DeckStep {
  const steps = deckSteps(deck);
  const i = stepIndex(deck, step);
  return steps[Math.max(0, i - 1)] ?? { slide: 0, build: 0 };
}

/** "2.1" style label for a step, counted from 1. */
export function stepLabel(step: DeckStep): string {
  return step.build > 0 ? `${step.slide + 1}.${step.build}` : `${step.slide + 1}`;
}
