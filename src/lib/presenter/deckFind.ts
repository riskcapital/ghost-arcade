// @ui-text: where each hit is ("Notes", "Table", …) shows in the find bar.
/**
 * Find and replace across a deck: every slide's words (text, shapes, tables,
 * numbers' labels, charts' labels, polls) and the speaker notes.
 */
import type { DeckElement, PresentationDeck } from './deckTypes';

export interface DeckFindOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
}

export interface DeckFindHit {
  slide: number;
  /** The element it is in; none for the notes. */
  elementId?: string;
  /** What kind of words, for the list ("Notes", "Table", …). */
  where: string;
  /** The words around it. */
  context: string;
  /** How many times in this place. */
  count: number;
}

function pattern(query: string, options: DeckFindOptions): RegExp | null {
  if (!query) return null;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(options.wholeWord ? `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])` : escaped, options.matchCase ? 'gu' : 'giu');
}

/** The words of an element that find and replace see, each with a way to change it. */
function fields(el: DeckElement): { label: string; get: () => string; set: (v: string) => void }[] {
  const f = (label: string, get: () => string, set: (v: string) => void) => ({ label, get, set });
  switch (el.kind) {
    case 'text': return [f('Text', () => el.text, (v) => { el.text = v; })];
    case 'shape': return el.text ? [f('Shape', () => el.text ?? '', (v) => { el.text = v; })] : [];
    case 'kpi': return [f('Number', () => el.label, (v) => { el.label = v; }), f('Number', () => el.delta, (v) => { el.delta = v; })];
    case 'chart': return el.labels.map((_l, i) => f('Chart', () => el.labels[i], (v) => { el.labels[i] = v; }))
      .concat(el.series.map((_s, i) => f('Chart', () => el.series[i].name, (v) => { el.series[i].name = v; })));
    case 'poll': return [f('Poll', () => el.question, (v) => { el.question = v; })]
      .concat(el.options.map((_o, i) => f('Poll', () => el.options[i], (v) => { el.options[i] = v; })));
    case 'table': return el.rows.flatMap((row, r) => row.map((_c, c) => f('Table', () => el.rows[r][c], (v) => { el.rows[r][c] = v; })));
    case 'image': case 'video': case 'icon': return el.alt ? [f('Description', () => el.alt ?? '', (v) => { el.alt = v; })] : [];
    default: return [];
  }
}

function around(text: string, re: RegExp): string {
  re.lastIndex = 0;
  const m = re.exec(text);
  if (!m) return '';
  const start = Math.max(0, m.index - 30);
  const end = Math.min(text.length, m.index + m[0].length + 30);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ')}${end < text.length ? '…' : ''}`;
}

/** Every place the words are, slide by slide. */
export function findInDeck(deck: PresentationDeck, query: string, options: DeckFindOptions = {}): DeckFindHit[] {
  const re = pattern(query, options);
  if (!re) return [];
  const hits: DeckFindHit[] = [];
  deck.slides.forEach((slide, i) => {
    for (const el of slide.elements) {
      let count = 0;
      let context = '';
      let where = '';
      for (const field of fields(el)) {
        const n = (field.get().match(re) ?? []).length;
        if (n && !context) { context = around(field.get(), re); where = field.label; }
        count += n;
      }
      if (count) hits.push({ slide: i, elementId: el.id, where, context, count });
    }
    const n = (slide.notes.match(re) ?? []).length;
    if (n) hits.push({ slide: i, where: 'Notes', context: around(slide.notes, re), count: n });
  });
  return hits;
}

/**
 * Replaces the words everywhere, or only in one place (a hit). Changes the
 * deck it is given and says how many were replaced.
 */
export function replaceInDeck(deck: PresentationDeck, query: string, replacement: string, options: DeckFindOptions = {}, only?: DeckFindHit): number {
  const re = pattern(query, options);
  if (!re) return 0;
  let total = 0;
  const swap = (text: string) => text.replace(re, () => { total++; return replacement; });
  deck.slides.forEach((slide, i) => {
    if (only && only.slide !== i) return;
    for (const el of slide.elements) {
      if (only && only.elementId !== el.id) continue;
      for (const field of fields(el)) {
        const before = field.get();
        const after = swap(before);
        if (after !== before) field.set(after);
      }
    }
    if (!only || !only.elementId) slide.notes = swap(slide.notes);
  });
  return total;
}
