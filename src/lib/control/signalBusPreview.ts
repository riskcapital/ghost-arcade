/**
 * The patch matrix's envelope preview: a route's response to a test kick,
 * run through the real evaluator, so it is the route's own curve and
 * follower and not a drawing of them.
 */
import { compileSignalBus, evaluateSignalBus, type SignalRoute, type SignalSourceId } from './signalBus';

/** The test signal the preview plays: a kick-like hit every half second with a short tail. */
export function previewSignal(t: number): number {
  const phase = t % 0.5;
  return phase < 0.02 ? 1 : Math.exp(-(phase - 0.02) / 0.06);
}

/**
 * A route's output over `seconds` of the test signal, `samples` points,
 * normalised 0..1 across a 0..1 target that rests at 0.5 (add and mul read
 * against that rest). Run through the real evaluator, so it is the route's
 * own response, curve, follower and all.
 */
export function previewRoute(route: Pick<SignalRoute, 'mode' | 'amount' | 'attackMs' | 'releaseMs' | 'curve'>, seconds = 1.5, samples = 150): Float32Array {
  const fps = 240;
  let now = 0;
  const bus = compileSignalBus(
    [{ id: 'preview', source: 'preview:x' as SignalSourceId, targetPath: 'preview', layerId: 'preview', mode: route.mode, amount: route.amount, attackMs: route.attackMs, releaseMs: route.releaseMs, curve: route.curve }],
    () => ({ min: 0, max: 1, base: 0.5, step: 0, kind: 'continuous' }),
    () => () => previewSignal(now),
  );
  const out = new Float32Array(samples);
  const frames = Math.round(seconds * fps);
  let next = 0;
  for (let f = 0; f < frames && next < samples; f++) {
    now = f / fps;
    evaluateSignalBus(bus, 1 / fps);
    while (next < samples && next * frames <= f * samples) out[next++] = bus.out[0]!;
  }
  while (next < samples) out[next++] = bus.out[0]!;
  return out;
}
