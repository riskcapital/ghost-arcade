/**
 * Soft takeover ("pickup") for Audio Lab knobs on a MIDI controller.
 *
 * A song or scene recall moves a level the controller's knob does not know
 * about; the next touch of the knob used to snap it to the knob's position,
 * up to +12 dB on a PA. Here a knob only takes a control over once it
 * reaches the control's current value (comes within CATCH of it, or sweeps
 * across it). While the knob is the last thing that set the control it
 * moves it directly, however fast it turns.
 *
 * Positions are 0-1, as the control's `read()` gives and `run()` takes.
 */

/** How close (0-1) a knob must come to the current value to pick it up. */
export const CATCH = 0.03;
/** A control that still reads (within this) what the knob last set is the knob's. */
const OWNED = 0.025;

interface KnobState {
  /** The knob's last position, picked up or not (for "swept across"). */
  knob: number | null;
  /** The position the knob last set the control to (null: never, or lost it). */
  applied: number | null;
}

export class SoftTakeover {
  private readonly knobs = new Map<string, KnobState>();

  /** Whether a knob move to `knob` should set control `id`, now at `current`. */
  accept(id: string, knob: number, current: number): boolean {
    const state = this.knobs.get(id) ?? { knob: null, applied: null };
    const owned = state.applied !== null && Math.abs(current - state.applied) <= OWNED;
    const near = Math.abs(knob - current) <= CATCH;
    const crossed = state.knob !== null && (state.knob - current) * (knob - current) <= 0;
    const ok = owned || near || crossed;
    this.knobs.set(id, { knob, applied: ok ? knob : null });
    return ok;
  }

  /** Forget every knob (a controller was unplugged). */
  reset(): void {
    this.knobs.clear();
  }
}

export const studioPickup = new SoftTakeover();

/** One step of a relative encoder, as a share of a control's range. */
export const ENCODER_STEP = 1 / 100;

/** A relative encoder's turn (signed steps) applied to a 0-1 position. */
export function encoderPosition(current: number, steps: number): number {
  return Math.max(0, Math.min(1, current + steps * ENCODER_STEP));
}
