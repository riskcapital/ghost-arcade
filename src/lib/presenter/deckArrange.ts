/**
 * Front and back on a slide. A slide's elements draw in list order, so the
 * last is on top; arranging moves the chosen ones in that list and keeps the
 * order they had among themselves.
 */
import type { DeckElement } from './deckTypes';

export type DeckArrange = 'front' | 'forward' | 'backward' | 'back';

export function restack<T extends { id: string }>(elements: T[], ids: Iterable<string>, how: DeckArrange): T[] {
  const chosen = new Set(ids);
  if (!chosen.size) return elements;
  const picked = elements.filter((e) => chosen.has(e.id));
  const rest = elements.filter((e) => !chosen.has(e.id));
  if (!picked.length || !rest.length) return elements;
  if (how === 'front') return [...rest, ...picked];
  if (how === 'back') return [...picked, ...rest];
  // One step: past the nearest other element in that direction.
  const out = elements.slice();
  const order = how === 'forward' ? [...out.keys()].reverse() : [...out.keys()];
  for (const i of order) {
    if (!chosen.has(out[i].id)) continue;
    const j = how === 'forward' ? i + 1 : i - 1;
    if (j < 0 || j >= out.length || chosen.has(out[j].id)) continue;
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Whether arranging that way would change anything. */
export function canRestack(elements: { id: string }[], ids: Iterable<string>, how: DeckArrange): boolean {
  const before = elements.map((e) => e.id).join();
  return restack(elements, ids, how).map((e) => e.id).join() !== before;
}

/** The element a click lands on: the top one, but a locked element only when nothing else is there. */
export function hitElement(elements: DeckElement[], p: { x: number; y: number }): DeckElement | null {
  let locked: DeckElement | null = null;
  for (let i = elements.length - 1; i >= 0; i--) {
    const r = elements[i].rect;
    if (p.x < r.x || p.x > r.x + r.w || p.y < r.y || p.y > r.y + r.h) continue;
    if (!elements[i].locked) return elements[i];
    locked ??= elements[i];
  }
  return locked;
}
