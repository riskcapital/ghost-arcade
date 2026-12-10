/**
 * The last stage before the speakers: a brickwall limiter and a soft clipper,
 * so nothing Audio Lab makes (a drop, a stacked drum hit, +18 dB of macro
 * makeup, a hot live input) can hard-clip the interface on a PA.
 *
 *   input → limiter (-1 dBFS, fast) → soft clip (ceiling CEILING, 4× oversampled) → output
 *
 * `input` is the pre-limiter mix: the master meters read it, so their clip
 * light still says when the mix runs into the limiter.
 */

/** The highest sample value that leaves the soft clipper (about -0.3 dBFS). */
export const CEILING = 0.966;
/** Below this the clipper is a straight line: quiet and normal levels are untouched. */
export const KNEE = 0.8;

/** The soft clipper's transfer: linear to KNEE, then a tanh curve into CEILING. */
export function softClip(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const room = CEILING - KNEE;
  return Math.sign(x) * (KNEE + room * Math.tanh((a - KNEE) / room));
}

/** The clipper's curve for a WaveShaperNode, from -1 to 1 (inputs past ±1 are held at the ends). */
export function softClipCurve(points = 2049): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(points * 4));
  for (let i = 0; i < points; i += 1) curve[i] = softClip((i / (points - 1)) * 2 - 1);
  return curve;
}

export class MasterSafety {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly nodes: AudioNode[];

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.08;
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    clip.oversample = '4x';
    this.output = ctx.createGain();
    this.input.connect(limiter).connect(clip).connect(this.output);
    this.nodes = [this.input, limiter, clip, this.output];
  }

  dispose(): void {
    for (const node of this.nodes) {
      try { node.disconnect(); } catch { /* already gone */ }
    }
  }
}
