/**
 * Who may put scan patterns on the projectors right now: one owner at a time (a paired iPad's scan
 * request, or a run started on this desktop), holding an expiring lease.
 *
 * - The first `show` takes the lease and remembers what the Screens showed before. Another owner's
 *   `show` is refused while the lease is live, so two scans never fight over the stripes.
 * - Every `show` renews the lease and starts a new generation. An acknowledgement ("shown") is only
 *   sent if its generation is still the current one, so a late answer can never vouch for a frame
 *   that has since been replaced.
 * - Only the owner can end it (or its link dropping). Ending, dropping or expiring puts back exactly
 *   what the Screens showed before; an `end` from anyone else clears nothing.
 */
export type PatternFrames = Record<string, number> | null;

export type LeaseResult =
  | { ok: true; generation: number }
  | { ok: false; error: string };

/** A lease nobody renews (a stalled or vanished scan) lets go after this long. */
export const PATTERN_LEASE_MS = 15_000;

export class PatternLease {
  private owner: string | null = null;
  private generation = 0;
  private expiresAt = 0;
  private prior: PatternFrames = null;

  /**
   * `read` gives what the Screens show now and `write` sets it (the desktop's pattern store);
   * `now` is a clock in milliseconds.
   */
  constructor(private read: () => PatternFrames, private write: (frames: PatternFrames) => void, private now: () => number = Date.now) {}

  get current(): { owner: string | null; generation: number } { return { owner: this.owner, generation: this.generation }; }

  /** Put `frames` up for `owner`. Refused while someone else holds a live lease. */
  show(owner: string, frames: Record<string, number>): LeaseResult {
    this.expire();
    if (this.owner && this.owner !== owner) return { ok: false, error: 'Another device is scanning the projectors. Wait for it to finish, then try again.' };
    if (!this.owner) {
      this.owner = owner;
      this.prior = this.read();
    }
    this.generation++;
    this.expiresAt = this.now() + PATTERN_LEASE_MS;
    this.write(frames);
    return { ok: true, generation: this.generation };
  }

  /** Whether an acknowledgement for `generation` is still true (nothing has replaced that frame). */
  stillShowing(owner: string, generation: number): boolean {
    this.expire();
    return this.owner === owner && this.generation === generation;
  }

  /** The owner is done (or its link dropped): put back what was there before. Anyone else: nothing. */
  end(owner: string): boolean {
    this.expire();
    if (this.owner !== owner) return false;
    this.release();
    return true;
  }

  /** A lease nobody renewed in time lets go (call from a timer as well as on each request). */
  expire(): boolean {
    if (!this.owner || this.now() < this.expiresAt) return false;
    this.release();
    return true;
  }

  private release() {
    const prior = this.prior;
    this.owner = null;
    this.prior = null;
    this.generation++;
    this.write(prior);
  }
}
