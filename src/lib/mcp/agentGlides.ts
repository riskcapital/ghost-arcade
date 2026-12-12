import type { ShaderValue } from './agentSurface';

/**
 * Glides for the agent tools (agentTools.ts).
 *
 * An agent decides every few seconds; a jump from one value to the next
 * reads as a glitch on a projector. A glide moves numbers and colours there
 * over the given time. Booleans and choices switch at the end.
 *
 * Every input glides on its own clock, so starting or setting one never
 * disturbs another. When something else changes a gliding value (a person's
 * fader, a cue), the glide lets go of it.
 *
 * Kept free of stores so it can be tested without the app.
 */

/** The layer's opacity, next to its shader inputs (which are ISF names). */
export const OPACITY = '@opacity';

interface Glide {
  from: ShaderValue;
  to: ShaderValue;
  start: number;
  ms: number;
  /** Switch at the end instead of moving there (booleans, choices). */
  step: boolean;
  /** What the last step wrote; undefined before the first. */
  last?: ShaderValue;
}

export interface GlideTarget { to: ShaderValue; from: ShaderValue; step?: boolean }

export function lerpValue(a: ShaderValue, b: ShaderValue, t: number): ShaderValue {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((x, k) => x + (b[k] - x) * t);
  return t >= 1 ? b : a;
}

function same(a: ShaderValue | undefined, b: ShaderValue | undefined): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, k) => x === b[k]);
  return a === b;
}

export class AgentGlides {
  private layers = new Map<string, Map<string, Glide>>();

  get size(): number { return this.layers.size; }

  start(layerId: string, targets: Record<string, GlideTarget>, seconds: number, now: number): void {
    const glides = this.layers.get(layerId) ?? new Map<string, Glide>();
    for (const [name, t] of Object.entries(targets)) {
      glides.set(name, { from: t.from, to: t.to, start: now, ms: Math.max(1, seconds * 1000), step: t.step === true });
    }
    if (glides.size) this.layers.set(layerId, glides);
  }

  /** Stop some of a layer's glides, or all of them. */
  stop(layerId: string, names?: Iterable<string>): void {
    if (!names) { this.layers.delete(layerId); return; }
    const glides = this.layers.get(layerId);
    if (!glides) return;
    for (const name of names) glides.delete(name);
    if (!glides.size) this.layers.delete(layerId);
  }

  /**
   * One step of every glide. `read` gives a layer's current values (null: the
   * layer is gone, or no longer plays what was gliding); `write` gets the new
   * ones. `write` may stop glides.
   */
  step(
    now: number,
    read: (layerId: string) => Record<string, ShaderValue | undefined> | null,
    write: (layerId: string, values: Record<string, ShaderValue>) => void,
  ): void {
    for (const [layerId, glides] of [...this.layers]) {
      const current = read(layerId);
      if (!current) { this.layers.delete(layerId); continue; }
      const values: Record<string, ShaderValue> = {};
      for (const [name, g] of [...glides]) {
        if (!(name in current) || (g.last !== undefined && !same(g.last, current[name]))) { glides.delete(name); continue; }
        const raw = Math.min(1, Math.max(0, (now - g.start) / g.ms));
        if (g.step) {
          if (raw >= 1) values[name] = g.to;
        } else {
          const t = raw * raw * (3 - 2 * raw); // ease in-out
          values[name] = raw >= 1 ? g.to : lerpValue(g.from, g.to, t);
          g.last = values[name];
        }
        if (raw >= 1) glides.delete(name);
      }
      if (!glides.size) this.layers.delete(layerId);
      if (Object.keys(values).length) write(layerId, values);
    }
  }
}

/**
 * Spaces out what agents change on one surface. Two changes close together
 * wait for each other, so no sequence of calls, however fast, can flash a
 * layer or a strip more than about 1.25 times a second (two changes a
 * flash), well under the three a second that is a photosensitive-seizure
 * risk.
 */
export const AGENT_MIN_CHANGE_MS = 400;
const MAX_WAIT_MS = 8000;

export class ChangePacer {
  private next = new Map<string, number>();

  /** How long this change must wait, or null when too many already do. */
  reserve(surface: string, now: number): number | null {
    const at = Math.max(now, this.next.get(surface) ?? 0);
    if (at - now > MAX_WAIT_MS) return null;
    this.next.set(surface, at + AGENT_MIN_CHANGE_MS);
    return at - now;
  }
}
