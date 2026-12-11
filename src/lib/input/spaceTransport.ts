/**
 * Space as play / stop for every editor with a playhead (the Timeline,
 * Keyframes, the Sequencer, the pattern editor). An editor claims Space while
 * it is open; the latest claim wins, so the editor opened last (usually the
 * one in front) plays. With no claim, App.svelte falls back to the show
 * Timeline's transport and then to hold-to-pan on the canvas.
 */
export interface SpaceTransport {
  id: string;
  /** Play when stopped, stop when playing. */
  toggle(): void;
  /** Still able to take Space right now (default: yes while claimed). */
  active?(): boolean;
}

const stack: SpaceTransport[] = [];

/** Claim Space; returns the release. Claiming the same id again moves it to the top. */
export function claimSpace(transport: SpaceTransport): () => void {
  const at = stack.findIndex((t) => t.id === transport.id);
  if (at >= 0) stack.splice(at, 1);
  stack.push(transport);
  return () => {
    const i = stack.indexOf(transport);
    if (i >= 0) stack.splice(i, 1);
  };
}

/** The transport Space drives now, or null. */
export function spaceTransport(): SpaceTransport | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    const t = stack[i];
    if (!t.active || t.active()) return t;
  }
  return null;
}

/** For tests. */
export function resetSpaceTransports(): void {
  stack.length = 0;
}
