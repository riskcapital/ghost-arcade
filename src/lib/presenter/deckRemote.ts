/**
 * Stage Presenter on a phone. A phone paired with the app (the same LAN
 * remote as the rest of the app) becomes the talk's remote: it shows the
 * slide, the notes, what comes next and the clock, and sends next and back.
 *
 * Present mode publishes the talk here and takes the commands; the app
 * passes both to and from the phone server.
 */
import { writable } from 'svelte/store';
import { plainText } from './deckRich';
import { parseInkOp, type DeckInkOp } from './deckInk';
import { deckSteps, stepIndex, stepLabel } from './deckSteps';
import type { DeckSlide, DeckStep, DeckTimer, PresentationDeck } from './deckTypes';

export const DECK_COMMANDS = ['next', 'back', 'overview', 'pause', 'first', 'last'] as const;
export type DeckCommand = (typeof DECK_COMMANDS)[number];

export interface DeckRemoteState {
  /** False once the talk is over. */
  active: boolean;
  name: string;
  /** 1-based slide, and how many. */
  slide: number;
  slides: number;
  /** "3" or "3.2" (third slide, second click). */
  label: string;
  /** Clicks gone, of all of them. */
  at: number;
  total: number;
  title: string;
  notes: string;
  nextTitle: string;
  /** Time into the talk when sent (the phone counts on from there). */
  elapsedMs: number;
  paused: boolean;
  pace: string;
  overview: boolean;
  rehearsing: boolean;
  /** The slide's shape (width / height), for the phone's pointer pad. */
  aspect: number;
}

/** A paired phone is connected (so the speaker view can say it is the remote). */
export const deckRemotePhone = writable(false);

/** What present mode is showing, for the phone. */
export const deckRemoteState = writable<DeckRemoteState | null>(null);

let handler: ((command: DeckCommand) => void) | null = null;
/** Present mode takes the phone's commands while it runs. */
export function setDeckRemoteHandler(next: ((command: DeckCommand) => void) | null): void {
  handler = next;
}
export function isDeckCommand(value: unknown): value is DeckCommand {
  return typeof value === 'string' && (DECK_COMMANDS as readonly string[]).includes(value);
}
/** A command from a phone. Anything but a known command is ignored. */
export function runDeckRemoteCommand(value: unknown): boolean {
  if (!handler || !isDeckCommand(value)) return false;
  handler(value);
  return true;
}

let inkHandler: ((op: DeckInkOp) => void) | null = null;
/** Present mode takes the phone's pointing and drawing while it runs. */
export function setDeckInkHandler(next: ((op: DeckInkOp) => void) | null): void {
  inkHandler = next;
}
/** A phone's pointer or pen step. Anything malformed is ignored. */
export function runDeckRemoteInk(raw: unknown): boolean {
  const op = parseInkOp(raw);
  if (!inkHandler || !op) return false;
  inkHandler(op);
  return true;
}

/** A slide's name for the phone: its title, else its first words. */
export function slideTitle(slide: DeckSlide | undefined): string {
  if (!slide) return '';
  const texts = slide.elements.filter((e) => e.kind === 'text');
  const title = texts.find((e) => e.kind === 'text' && e.role === 'title') ?? texts[0];
  const text = title && title.kind === 'text' ? plainText(title.text).split('\n')[0].trim() : '';
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
}

export function deckRemoteStateOf(
  deck: PresentationDeck,
  step: DeckStep,
  timer: DeckTimer,
  now: number,
  extra: { pace: string; overview: boolean; rehearsing: boolean },
): DeckRemoteState {
  const slide = deck.slides[step.slide];
  return {
    active: true,
    name: deck.name,
    slide: step.slide + 1,
    slides: deck.slides.length,
    label: stepLabel(step),
    at: stepIndex(deck, step) + 1,
    total: deckSteps(deck).length,
    title: slideTitle(slide),
    notes: plainText(slide?.notes ?? '').trim().slice(0, 4000),
    nextTitle: slideTitle(deck.slides[step.slide + 1]),
    elapsedMs: Math.max(0, (timer.pausedAt ?? now) - timer.startedAt - timer.pausedMs),
    paused: timer.pausedAt !== null,
    aspect: deck.aspect.width / Math.max(1, deck.aspect.height),
    ...extra,
  };
}
