/**
 * Words styled inside a text box: **bold**, *italic* and ==highlight== (the
 * theme's accent). The marks are kept in the text itself, so every place a
 * deck travels (the AI, a saved file, the clipboard) keeps them for free.
 *
 * A mark counts only when it hugs a word on its inside, as in Markdown, so
 * "5 * 3 * 2" stays as it is; a mark with no partner is shown as typed.
 */

export interface DeckRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  highlight?: boolean;
}

/**
 * The text cut into runs. Self-contained on purpose: its source is also
 * placed in the slide page, so it may use nothing outside itself.
 */
export function richRuns(text: string): { text: string; bold?: boolean; italic?: boolean; highlight?: boolean }[] {
  const src = String(text ?? '');
  const marks = ['**', '==', '*'];
  const keys: Record<string, 'bold' | 'highlight' | 'italic'> = { '**': 'bold', '==': 'highlight', '*': 'italic' };
  // Every mark that could open or close, with where it is.
  const found: { at: number; mark: string; open: boolean; close: boolean }[] = [];
  for (let i = 0; i < src.length; ) {
    const mark = marks.find((m) => src.startsWith(m, i));
    if (!mark) { i++; continue; }
    const before = src[i - 1] ?? ' ';
    const after = src[i + mark.length] ?? ' ';
    const open = !/\s/.test(after);
    const close = !/\s/.test(before) && i > 0;
    found.push({ at: i, mark, open, close });
    i += mark.length;
  }
  // Pair each opener with the next closer of the same mark on the same line.
  const used = new Set<number>();
  const pairs: { from: number; to: number; mark: string }[] = [];
  for (let a = 0; a < found.length; a++) {
    const o = found[a];
    if (used.has(a) || !o.open) continue;
    for (let b = a + 1; b < found.length; b++) {
      const c = found[b];
      if (src.slice(o.at, c.at).includes('\n')) break;
      if (used.has(b) || c.mark !== o.mark || !c.close || c.at === o.at + o.mark.length) continue;
      used.add(a);
      used.add(b);
      pairs.push({ from: o.at, to: c.at, mark: o.mark });
      break;
    }
  }
  // Walk the text: marks in a pair vanish, and switch their style on or off.
  const at = new Map<number, { mark: string; on: boolean }>();
  for (const p of pairs) {
    at.set(p.from, { mark: p.mark, on: true });
    at.set(p.to, { mark: p.mark, on: false });
  }
  const style: Record<string, boolean> = {};
  const runs: { text: string; bold?: boolean; italic?: boolean; highlight?: boolean }[] = [];
  let buf = '';
  const flush = () => {
    if (!buf) return;
    const run: { text: string; bold?: boolean; italic?: boolean; highlight?: boolean } = { text: buf };
    if (style.bold) run.bold = true;
    if (style.italic) run.italic = true;
    if (style.highlight) run.highlight = true;
    runs.push(run);
    buf = '';
  };
  for (let i = 0; i < src.length; ) {
    const hit = at.get(i);
    if (hit) {
      flush();
      style[keys[hit.mark]] = hit.on;
      i += hit.mark.length;
      continue;
    }
    buf += src[i];
    i++;
  }
  flush();
  return runs;
}

/** The text as read, without its marks. */
export function plainText(text: string): string {
  return richRuns(text).map((r) => r.text).join('');
}

export function hasMarks(text: string): boolean {
  const runs = richRuns(text);
  return runs.some((r) => r.bold || r.italic || r.highlight);
}

export type DeckMark = 'bold' | 'italic' | 'highlight';
const MARK: Record<DeckMark, string> = { bold: '**', italic: '*', highlight: '==' };

/**
 * Bold, italic or highlight the chosen part of a text, or take it off when
 * the choice is already wrapped in that mark. With nothing chosen, the word
 * under the caret. Returns the new text and what to select after.
 */
export function toggleMark(text: string, start: number, end: number, kind: DeckMark): { text: string; start: number; end: number } {
  const m = MARK[kind];
  let s = Math.max(0, Math.min(start, end));
  let e = Math.min(text.length, Math.max(start, end));
  if (s === e) {
    while (s > 0 && /[^\s*=]/.test(text[s - 1])) s--;
    while (e < text.length && /[^\s*=]/.test(text[e])) e++;
    if (s === e) return { text, start, end };
  }
  // Spaces at the edges stay outside the marks (a mark must hug its word).
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  if (s === e) return { text, start, end };
  // Already wrapped: just outside, or the choice includes the marks.
  // (A single * next to ** is part of the bold mark, not an italic one.)
  const outside = text.slice(s - m.length, s) === m && text.slice(e, e + m.length) === m
    && !(m === '*' && (text[s - 2] === '*' || text[e + 1] === '*'));
  if (outside) {
    return { text: text.slice(0, s - m.length) + text.slice(s, e) + text.slice(e + m.length), start: s - m.length, end: e - m.length };
  }
  const inner = text.slice(s, e);
  if (inner.length > m.length * 2 && inner.startsWith(m) && inner.endsWith(m) && !(m === '*' && inner.startsWith('**'))) {
    const bare = inner.slice(m.length, inner.length - m.length);
    return { text: text.slice(0, s) + bare + text.slice(e), start: s, end: s + bare.length };
  }
  return { text: text.slice(0, s) + m + inner + m + text.slice(e), start: s + m.length, end: e + m.length };
}

/** Ctrl+B, Ctrl+I and Ctrl+Shift+H (⌘ on a Mac) in a text field. */
export function markForKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): DeckMark | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === 'b' && !e.shiftKey) return 'bold';
  if (k === 'i' && !e.shiftKey) return 'italic';
  if (k === 'h' && e.shiftKey) return 'highlight';
  return null;
}

/** Applies a mark to a text field's chosen words; returns the new text. */
export function markField(field: { value: string; selectionStart: number | null; selectionEnd: number | null; setSelectionRange(a: number, b: number): void }, kind: DeckMark): string {
  const r = toggleMark(field.value, field.selectionStart ?? 0, field.selectionEnd ?? 0, kind);
  field.value = r.text;
  field.setSelectionRange(r.start, r.end);
  return r.text;
}
