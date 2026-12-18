/**
 * The open Studio, for AI control: while it is open, `target: "studio"`
 * reads and writes the document on screen (each write one undo step, with a
 * note in the status line), so a person watches an agent build and can grab
 * any slider at once; their edits are what the agent reads next.
 */
import type { ApparitionGraph } from './graph';

export interface LiveStudio {
  get(): ApparitionGraph;
  set(graph: ApparitionGraph, note: string): void;
}

let live: LiveStudio | null = null;

export function registerLiveStudio(studio: LiveStudio): () => void {
  live = studio;
  return () => {
    if (live === studio) live = null;
  };
}

export function liveStudio(): LiveStudio | null {
  return live;
}
