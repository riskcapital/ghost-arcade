/**
 * What a WLED strip shows (WLEDController.ledSource):
 *
 * - 'picture': the picture under the strip, with a playing LED FX over it.
 * - 'fx': the LED FX on their own, whatever the picture is doing.
 * - 'auto': the picture while there is one; when it goes dark (a composition
 *   with a lot of black), the LED FX fade in on their own and fade out again
 *   when the picture comes back.
 */
import type { WLEDController, WLEDEffect, WLEDEffectAutomation, WLEDGroup } from '../types';
import { applyWLEDEffects, ledBufferLuma, ledFxTakeover } from './effects';

export const DEFAULT_LED_DARK_LEVEL = 0.08;
/** How quickly 'auto' follows the picture going dark or lighting up. */
const TAKEOVER_TIME_MS = 250;

export interface LedSourceState {
  /** 'auto': how much of the LED FX is showing, 0..1. */
  mix: number;
  lastMs: number;
  /** Scratch: the LED FX rendered over black. */
  fx: Uint8Array;
  blank: Uint8Array;
}

/**
 * Multiply, Gate and Colorize shape what is under them; over black they
 * leave black. With nothing under them they draw as Add instead.
 */
function overBlack(effects: WLEDEffect[]): WLEDEffect[] {
  if (!effects.some(effect => effect.blendMode === 'multiply' || effect.blendMode === 'gate' || effect.blendMode === 'colorize')) return effects;
  return effects.map(effect => effect.blendMode === 'multiply' || effect.blendMode === 'gate' || effect.blendMode === 'colorize'
    ? { ...effect, blendMode: 'add' }
    : effect);
}

export function createLedSourceState(count: number): LedSourceState {
  return { mix: 0, lastMs: Number.NaN, fx: new Uint8Array(count * 3), blank: new Uint8Array(count * 3) };
}

/** Whether this strip needs the picture sampled at all. */
export function ledSourceNeedsPicture(controller: Pick<WLEDController, 'ledSource'>): boolean {
  return (controller.ledSource ?? 'picture') !== 'fx';
}

/** Fill `output` with what the strip shows, from the sampled `source`. */
export function renderLedSource(
  source: Uint8Array,
  output: Uint8Array,
  state: LedSourceState,
  controller: WLEDController,
  groups: WLEDGroup[],
  effects: WLEDEffect[],
  automation: WLEDEffectAutomation | undefined,
  nowMs: number,
  bpm: number,
): Uint8Array {
  const mode = controller.ledSource ?? 'picture';
  if (mode === 'picture') {
    state.mix = 0;
    state.lastMs = nowMs;
    return applyWLEDEffects(source, output, controller, groups, effects, automation, nowMs, bpm);
  }
  if (mode === 'fx') {
    state.mix = 1;
    state.lastMs = nowMs;
    state.blank.fill(0);
    return applyWLEDEffects(state.blank, output, controller, groups, overBlack(effects), automation, nowMs, bpm);
  }

  const target = ledFxTakeover(ledBufferLuma(source), controller.darkLevel ?? DEFAULT_LED_DARK_LEVEL);
  const dt = Number.isFinite(state.lastMs) ? Math.min(500, Math.max(0, nowMs - state.lastMs)) : 500;
  state.lastMs = nowMs;
  state.mix += (target - state.mix) * (1 - Math.exp(-dt / TAKEOVER_TIME_MS));
  if (state.mix < 0.002) state.mix = 0;
  if (state.mix > 0.998) state.mix = 1;

  output.set(source.subarray(0, output.length));
  if (state.mix === 0) return output;
  state.blank.fill(0);
  applyWLEDEffects(state.blank, state.fx, controller, groups, overBlack(effects), automation, nowMs, bpm);
  const mix = state.mix;
  for (let index = 0; index < output.length; index += 1) {
    output[index] = Math.round(output[index] * (1 - mix) + state.fx[index] * mix);
  }
  return output;
}
