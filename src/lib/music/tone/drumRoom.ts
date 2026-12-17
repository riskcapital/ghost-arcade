import type { DrumKit } from './toneTypes';

/** Flush to zero: a decaying tail this small is silence, and slow as x86 denormals. */
const ftz = (x: number) => (x < 1e-15 && x > -1e-15 ? 0 : x);

// Two short unequal reflection paths share a damped, cross-fed return.
// Only the close mic carries sub. A separate band-limited loop takes selected
// strikes to tape without sending the kick or every hi-hat around the loop.
export class DrumRoom {
  private left: Float32Array;
  private right: Float32Array;
  private tape: Float32Array;
  private l = 0;
  private r = 0;
  private w = 0;
  private low = 0;
  private high = 0;
  private returnLow = 0;
  private returnHigh = 0;
  private delay = 0;
  private envelope = 0;
  /** Fading out what the tape held before a mark (a new song): samples left, fade length, the mark. */
  private fadeLeft = 0;
  private readonly fadeLen: number;
  private fadeMark = 0;
  private readonly hp: number;
  private readonly lp: number;
  private readonly release: number;
  private readonly slew: number;
  private readonly tapL: number;
  private readonly tapR: number;
  constructor(private sr: number) {
    this.left = new Float32Array(Math.round(0.0193 * sr));
    this.right = new Float32Array(Math.round(0.0237 * sr));
    this.tape = new Float32Array(Math.ceil(2 * sr));
    this.tapL = Math.round(0.011 * sr);
    this.tapR = Math.round(0.0161 * sr);
    this.hp = 1 - Math.exp((-2 * Math.PI * 205) / sr);
    this.lp = 1 - Math.exp((-2 * Math.PI * 4300) / sr);
    this.release = Math.exp(-1 / (0.075 * sr));
    this.slew = 1 - Math.exp(-1 / (0.036 * sr));
    this.fadeLen = Math.round(0.06 * sr);
  }
  /** A new song comes in: the tape echo held from before fades out and is emptied; new strikes echo as usual. */
  fadeTape() {
    if (this.fadeLeft > 0) return;
    this.fadeLeft = this.fadeLen;
    this.fadeMark = this.w;
  }
  private endFade() {
    this.fadeLeft = 0;
    const from = this.w,
      to = this.fadeMark;
    if (from < to) this.tape.fill(0, from, to);
    else {
      this.tape.fill(0, from);
      this.tape.fill(0, 0, to);
    }
  }
  flush() {
    this.left.fill(0);
    this.right.fill(0);
    this.tape.fill(0);
    this.low = this.high = this.returnLow = this.returnHigh = this.envelope = this.delay = 0;
    this.fadeLeft = 0;
  }
  mix(L: Float32Array, R: Float32Array, send: Float32Array, n: number, bpm: number, live: NonNullable<DrumKit['live']>) {
    const left = this.left,
      right = this.right,
      tape = this.tape;
    const period = Math.min(tape.length - 2, Math.max(2, (this.sr * 45) / Math.max(1, bpm)));
    if (!this.delay) this.delay = period;
    for (let i = 0; i < n; i++) {
      const dry = L[i];
      this.low += this.hp * (dry - this.low);
      this.high += this.lp * (dry - this.low - this.high);
      const a = left[this.l],
        b = right[this.r];
      const earlyL = left[(this.l + this.tapL) % left.length];
      const earlyR = right[(this.r + this.tapR) % right.length];
      left[this.l] = ftz(this.high + 0.33 * (a + b));
      right[this.r] = ftz(this.high + 0.33 * (b - a));
      if (++this.l === left.length) this.l = 0;
      if (++this.r === right.length) this.r = 0;
      let echo = 0;
      // A tape loop runs once a kit has one (its level only scales what goes in), so turning it down lets the echoes ring out.
      if (live.echo !== undefined && live.echo !== false) {
        this.delay += this.slew * (period - this.delay);
        const read = (this.w + tape.length - this.delay) % tape.length;
        const j = Math.floor(read);
        let sample = tape[j] + (read - j) * (tape[(j + 1) % tape.length] - tape[j]);
        if (this.fadeLeft > 0) sample *= Math.max(0, (this.fadeLeft - i) / this.fadeLen);
        this.returnLow += this.hp * (sample - this.returnLow);
        this.returnHigh += this.lp * (sample - this.returnLow - this.returnHigh);
        echo = this.returnHigh;
        // While the old echo fades it is not fed back.
        tape[this.w] = ftz(send[i] + (this.fadeLeft > 0 ? 0 : (0.63 * echo) / (1 + 0.6 * Math.abs(echo))));
        if (++this.w === tape.length) this.w = 0;
      }
      // Parallel crush keeps a dry transient above the compressed room.
      this.envelope = Math.max(Math.abs(dry), this.envelope * this.release);
      const body = dry * (0.72 + live.crush / (0.38 + this.envelope));
      L[i] = body + live.room * (earlyL + 0.62 * a - 0.32 * b) + 0.51 * echo;
      R[i] = body + live.room * (earlyR + 0.62 * b - 0.32 * a) + 0.37 * echo;
    }
    if (this.fadeLeft > 0 && (this.fadeLeft -= n) <= 0) this.endFade();
    this.low = ftz(this.low);
    this.high = ftz(this.high);
    this.returnLow = ftz(this.returnLow);
    this.returnHigh = ftz(this.returnHigh);
  }
}
