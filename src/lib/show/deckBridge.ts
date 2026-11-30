/**
 * How show control (cues, MIDI, OSC, phones, zones, VJ pads) reaches a
 * presentation deck without loading the presenter: the presenter's deck
 * module plugs itself in when the app loads it (presenter/deckLayer.ts).
 */
export interface DeckRunner {
  /** Move a deck: 'go' is to a slide (from 1) and click; next and back are one step. */
  step(layerId: string, op: 'go' | 'next' | 'back', slide?: number, build?: number): boolean;
  /** The deck being presented, else the only one in the project, else ''. */
  defaultDeck(): string;
}

let runner: DeckRunner | null = null;

export function setDeckRunner(next: DeckRunner | null): void {
  runner = next;
}

export function runDeck(layerId: string | undefined, op: 'go' | 'next' | 'back', slide = 1, build = 0): boolean {
  if (!runner) return false;
  const target = layerId || runner.defaultDeck();
  return !!target && runner.step(target, op, slide, build);
}

/** The slide (from 1) a deck layer shows, read from the layers given (so it updates with them); 0 when it isn't a deck. */
export function slideShowing(layerId: string, layers: readonly { id: string; source?: { presenterDeck?: unknown; jsAnimation?: { paramValues?: Record<string, unknown> } } | null }[]): number {
  const layer = layers.find((l) => l.id === layerId);
  if (!layer?.source?.presenterDeck) return 0;
  return (Number(layer.source.jsAnimation?.paramValues?.slide) || 0) + 1;
}
