/**
 * The Audio Lab's control outputs for the signal bus: musicRuntime.ts hands
 * its reader over once it runs (it reads them as the control cables do), and
 * the bus's `cv:` source reads through it. Kept apart so the music runtime
 * does not load the bus's other sources.
 */
let read: ((jack: string) => number) | null = null;

export function setCvReader(reader: ((jack: string) => number) | null): void {
  read = reader;
}

/** A control output's value now, `jack` as `cv:drum.kick`; 0 while the Audio Lab is not running. */
export function readCv(jack: string): number {
  return read ? read(jack) : 0;
}
