// @ui-text: the cue and pad names show on the timeline and the VJ grid.
/**
 * A deck run by the show: its clicks as cues on the timeline, or its slides
 * as pads on the VJ deck. Pure planning here; the editor applies it.
 */
import { slideTitle } from './deckRemote';
import { deckSteps } from './deckSteps';
import type { PresentationDeck } from './deckTypes';

/** Seconds per click when the deck has not been rehearsed. */
export const DEFAULT_CLICK_SECONDS = 8;

export interface DeckTimelineCue {
  /** Seconds from the start of the run. */
  time: number;
  name: string;
  /** From 1, as cues count slides. */
  slide: number;
  build: number;
}

/**
 * Every click of the deck at the time it comes: from the last rehearsal (a
 * slide's time shared among its clicks) or a fixed pace. Starts at `start`.
 */
export function deckTimelineCues(deck: PresentationDeck, start = 0, secondsPerClick = DEFAULT_CLICK_SECONDS): DeckTimelineCue[] {
  const steps = deckSteps(deck);
  const clicksOn = new Map<number, number>();
  for (const s of steps) clicksOn.set(s.slide, (clicksOn.get(s.slide) ?? 0) + 1);
  const rehearsed = deck.rehearsal?.slides ?? {};
  let t = Math.max(0, start);
  return steps.map((s) => {
    const slide = deck.slides[s.slide];
    const name = s.build ? `${s.slide + 1} · ${slideTitle(slide) || 'Slide'} · click ${s.build}` : `${s.slide + 1} · ${slideTitle(slide) || 'Slide'}`;
    const cue = { time: Math.round(t * 100) / 100, name, slide: s.slide + 1, build: s.build };
    const ms = rehearsed[slide?.id ?? ''];
    t += ms ? ms / 1000 / (clicksOn.get(s.slide) ?? 1) : secondsPerClick;
    return cue;
  });
}

/** One pad per slide, named by its number and title. */
export function deckPads(deck: PresentationDeck): { name: string; slide: number }[] {
  return deck.slides.map((s, i) => ({ name: `${i + 1} · ${slideTitle(s) || 'Slide'}`, slide: i + 1 }));
}
