/**
 * VJ FX on mapped Screen layers (issue #34).
 *
 * With the VJ picture shown through Mapping screen layers (a layer with a VJ
 * row or group feed), the VJ composition effects and the performance macros
 * run on those layers, inside their shape, instead of on the whole output:
 * a kaleidoscope no longer spills past the screen and a colour macro no
 * longer tints the whole projector. The sync's composite chain leaves them
 * out while any screen carries VJ (NativeRendererSync.vjFxOnScreens).
 */
import type { Layer } from '../../types';
import { withLiveCompositionValues } from './effects';

type LayerEffects = NonNullable<Layer['effects']>;

type Effect = LayerEffects[number];
/** What this needs of the VJ launcher and the macros (passed in: importing
 *  those stores from here would make a cycle with the sync). */
export interface VjScreenFxInput {
  isLive: boolean;
  compositionEffects?: Effect[] | null;
  macros: readonly { value: number; effects?: Effect[] | null }[];
}

/** The VJ composition FX and the playing macros as layer effects (a macro's
 *  level becomes its effect's mix), or none when VJ is not live. */
export function vjScreenEffects(input: VjScreenFxInput): LayerEffects {
  if (!input.isLive) return [];
  const composition = withLiveCompositionValues(input.compositionEffects ?? [], 'vj')
    .filter((effect) => effect && effect.enabled !== false);
  const fromMacros = input.macros.flatMap((macro) => {
    const value = Number.isFinite(macro.value) ? Math.max(0, Math.min(1, macro.value)) : 0;
    if (value <= 0.001) return [];
    return (macro.effects ?? [])
      .filter((effect) => effect && effect.enabled !== false)
      .map((effect) => ({ ...effect, opacity: value * Number(effect.opacity ?? 1) }));
  });
  return [...composition, ...fromMacros].filter((effect) => Number(effect.opacity ?? 1) > 0) as LayerEffects;
}

/** A screen layer just given a VJ feed: append the VJ effects to it, chained
 *  after the feed (as a takeover copy is), so the effects that sample their
 *  neighbours (kaleidoscope, blur) work on the screen. */
export function giveScreenVjEffects(target: Layer, effects: LayerEffects): void {
  if (!effects.length) return;
  target.effects = [...(target.effects ?? []), ...effects];
  const effectSource = target.source?.effectSource as Record<string, unknown> | undefined;
  if (effectSource) effectSource.vjmixLayerEffectChain = true;
}
