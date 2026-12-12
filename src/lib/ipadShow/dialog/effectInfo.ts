/**
 * Export for iPad: what the "Before you export" list reads from the app's effects (their
 * default settings and names), kept apart so the planning stays importable without them.
 */
import { getDefaultEffectParams } from '../../renderer/effects';
import { EFFECT_CATALOG } from '../../effects/effectCatalog';
import type { EffectType } from '../../types';
import type { PreflightHelpers } from './run';

const labels = new Map(EFFECT_CATALOG.map((e) => [e.type as string, e.label]));

export const appPreflightHelpers: PreflightHelpers = {
  effectDefaults: (type) => {
    try { return getDefaultEffectParams(type as EffectType) as Record<string, unknown>; } catch { return undefined; }
  },
  effectLabel: (type) => labels.get(type),
};
