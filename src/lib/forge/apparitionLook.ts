import type { ParamControl } from '$lib/renderer/gpuShaderTypes';

/**
 * The engine-wide picture controls every Apparition system shares: temporal
 * antialiasing, screen-space reflections and the metal finish. Polished keeps
 * a system's established surface. TAA and reflections are on where they only
 * remove shimmer and add what really sits beside the metal; a system whose
 * look they change passes its own defaults (Molting Mill: both off. TAA
 * calms the glass core's sparkle and dims it; the chrome would mirror that
 * sparkle without TAA to settle it).
 */

export type MetalFinish = 'polished' | 'brushed' | 'turned' | 'hammered' | 'iridescent' | 'frosted';

const FINISHES: { value: MetalFinish; label: string }[] = [
  { value: 'polished', label: 'Polished' },
  { value: 'brushed', label: 'Brushed metal' },
  { value: 'turned', label: 'Turned' },
  { value: 'hammered', label: 'Hammered' },
  { value: 'iridescent', label: 'Iridescent' },
  { value: 'frosted', label: 'Frosted' },
];

export interface ApparitionDefaults { taa: boolean; reflections: number }

const DEFAULTS: ApparitionDefaults = { taa: true, reflections: 1 };

/** The Surface controls, with a system's own defaults. */
export function apparitionControlsFor(defaults: ApparitionDefaults): ParamControl[] {
  return apparitionControls.map((c) => {
    if (c.key === 'taa' && c.kind === 'toggle') return { ...c, default: defaults.taa };
    if (c.key === 'reflections' && c.kind === 'slider') return { ...c, default: defaults.reflections };
    return c;
  });
}

export const apparitionControls: ParamControl[] = [
  { kind: 'toggle', group: 'Surface', key: 'taa', label: 'Temporal antialiasing', default: true },
  { kind: 'slider', group: 'Surface', key: 'reflections', label: 'Screen reflections', min: 0, max: 1, step: 0.01, default: 1 },
  { kind: 'select', group: 'Surface', key: 'finish', label: 'Metal finish', default: 'polished', options: FINISHES },
  { kind: 'slider', group: 'Surface', key: 'finishAmount', label: 'Finish amount', min: 0, max: 1, step: 0.01, default: 0.6,
    showWhen: { finish: FINISHES.filter((f) => f.value !== 'polished').map((f) => f.value) } },
];

const unit = (value: unknown, fallback: number) => {
  const v = Number(value ?? fallback);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
};

/** The optics keys these controls set (merged into a scene's `optics`). */
export function apparitionOptics(p: Record<string, unknown>, defaults: ApparitionDefaults = DEFAULTS): { taa: boolean; ssr: number } {
  return { taa: typeof p.taa === 'boolean' ? p.taa : defaults.taa, ssr: unit(p.reflections, defaults.reflections) };
}

/** The scene's `finish` for its metal (none when polished: today's surface). */
export function apparitionFinish(p: Record<string, unknown>): Record<string, unknown> | undefined {
  const amount = unit(p.finishAmount, 0.6);
  switch (p.finish) {
    case 'brushed': return { anisotropy: 0.55 * amount + 0.2, microPattern: 'brushed', microScale: 60, microStrength: amount * 0.7 };
    case 'turned': return { anisotropy: 0.75 * amount + 0.1, anisotropyRotation: 90 };
    case 'hammered': return { microPattern: 'hammered', microScale: 28, microStrength: amount };
    case 'iridescent': return { iridescence: amount, filmThicknessNm: 420, filmIor: 1.5 };
    case 'frosted': return { microPattern: 'frost', microScale: 45, microStrength: amount };
    default: return undefined;
  }
}
