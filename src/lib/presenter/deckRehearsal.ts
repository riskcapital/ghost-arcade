// @ui-text: the advice and pace lines show in the speaker view.
/**
 * Rehearsal coach. A rehearsal times every slide while the presenter runs
 * the talk; afterwards it says how long it ran and which slides ran long or
 * were rushed. The times are kept with the deck, so in the real show the
 * speaker view can say whether the talk is on pace, ahead or behind.
 */
import type { DeckRehearsal, PresentationDeck } from './deckTypes';

/** Time on one slide added to a rehearsal's times. */
export function addSlideTime(times: Record<string, number>, slideId: string, ms: number): Record<string, number> {
  if (!slideId || !(ms > 0)) return times;
  return { ...times, [slideId]: (times[slideId] ?? 0) + Math.round(ms) };
}

export interface RehearsalSlide {
  index: number;
  ms: number;
  /** Much longer than the others, or over before anyone could read it. */
  flag: 'long' | 'rushed' | null;
}

export interface RehearsalSummary {
  totalMs: number;
  slides: RehearsalSlide[];
  /** Plain advice, most useful first. */
  advice: string[];
}

function words(deck: PresentationDeck, index: number): number {
  return deck.slides[index].elements.reduce((n, e) => n + (e.kind === 'text' ? e.text.split(/\s+/).filter(Boolean).length : e.kind === 'kpi' ? 4 : 0), 0);
}

export function clockText(ms: number): string {
  const s = Math.round(Math.abs(ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function rehearsalSummary(deck: PresentationDeck, rehearsal: DeckRehearsal, targetMinutes?: number): RehearsalSummary {
  const times = deck.slides.map((s) => rehearsal.slides[s.id] ?? 0);
  const shown = times.filter((t) => t > 0).sort((a, b) => a - b);
  const median = shown.length ? shown[Math.floor(shown.length / 2)] : 0;
  const slides: RehearsalSlide[] = times.map((ms, index) => {
    // Long: well over the usual slide, and over a minute.
    const long = ms > 60000 && ms > median * 2.2;
    // Rushed: a slide with words on it gone in less than a reader needs (about 4 words a second, and 3 seconds).
    const rushed = ms > 0 && ms < Math.max(3000, words(deck, index) * 250) && deck.slides[index].layout !== 'walk-in';
    return { index, ms, flag: long ? 'long' : rushed ? 'rushed' : null };
  });
  const totalMs = times.reduce((a, b) => a + b, 0);
  const advice: string[] = [];
  if (targetMinutes && targetMinutes > 0) {
    const over = totalMs - targetMinutes * 60000;
    if (over > 30000) advice.push(`It ran ${clockText(over)} over your ${targetMinutes} minutes.`);
    else if (over < -60000) advice.push(`It ran ${clockText(-over)} under your ${targetMinutes} minutes: room for a story or a question.`);
    else advice.push(`Right on your ${targetMinutes} minutes.`);
  }
  for (const s of slides.filter((x) => x.flag === 'long').sort((a, b) => b.ms - a.ms).slice(0, 3)) {
    advice.push(`Slide ${s.index + 1} took ${clockText(s.ms)}, far longer than the others: split it, or say less on it.`);
  }
  const rushed = slides.filter((x) => x.flag === 'rushed');
  // Whole sentences, so each translates as one.
  if (rushed.length === 1) advice.push(`Slide ${rushed[0].index + 1} went by too fast to read: slow down, or cut words.`);
  else if (rushed.length > 1) advice.push(`Slides ${rushed.map((x) => x.index + 1).join(', ')} went by too fast to read: slow down, or cut words.`);
  const skipped = times.map((t, i) => (t === 0 ? i + 1 : 0)).filter(Boolean);
  if (skipped.length === 1 && times.length > 1) advice.push(`Not reached: slide ${skipped[0]}.`);
  else if (skipped.length > 1 && skipped.length < times.length) advice.push(`Not reached: slides ${skipped.join(', ')}.`);
  if (!advice.length) advice.push('Even pacing all the way through.');
  return { totalMs, slides, advice };
}

/**
 * How the show is going against the rehearsal: positive when behind. Null
 * without a rehearsal. The plan for "now" is the rehearsed time of the slides
 * before this one plus the time rehearsed on this one so far.
 */
export function paceDelta(deck: PresentationDeck, slideIndex: number, elapsedMs: number, onSlideMs: number): number | null {
  const r = deck.rehearsal;
  if (!r || !Object.keys(r.slides).length) return null;
  let planned = 0;
  for (let i = 0; i < slideIndex && i < deck.slides.length; i++) planned += r.slides[deck.slides[i].id] ?? 0;
  const here = r.slides[deck.slides[slideIndex]?.id] ?? 0;
  // Running over this slide's rehearsed time counts at once; under it, only once the slide is left.
  planned += Math.min(here, onSlideMs);
  return elapsedMs - planned;
}

export function paceText(delta: number | null): string {
  if (delta === null) return '';
  if (Math.abs(delta) < 20000) return 'On pace';
  return delta > 0 ? `${clockText(delta)} behind` : `${clockText(delta)} ahead`;
}
