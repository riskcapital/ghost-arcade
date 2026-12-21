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

export type MetalFinish = 'polished' | 'brushed' | 'turned' | 'hammered' | 'iridescent' | 'frosted' | 'porcelain' | 'velvet' | 'opal' | 'wax' | 'wet-rock' | 'mercury' | 'felt' | 'corduroy' | 'leather' | 'denim';

const FINISHES: { value: MetalFinish; label: string }[] = [
  { value: 'polished', label: 'Polished' },
  { value: 'brushed', label: 'Brushed metal' },
  { value: 'turned', label: 'Turned' },
  { value: 'hammered', label: 'Hammered' },
  { value: 'iridescent', label: 'Iridescent' },
  { value: 'frosted', label: 'Frosted' },
  { value: 'porcelain', label: 'Porcelain' },
  { value: 'velvet', label: 'Velvet' },
  { value: 'opal', label: 'Opal' },
  { value: 'wax', label: 'Wax' },
  { value: 'wet-rock', label: 'Wet rock' },
  { value: 'mercury', label: 'Mercury' },
  { value: 'felt', label: 'Felt' },
  { value: 'corduroy', label: 'Corduroy' },
  { value: 'leather', label: 'Leather' },
  { value: 'denim', label: 'Denim' },
];

export type CausticsMode = 'auto' | 'full' | 'floor' | 'off';

export interface ApparitionDefaults { taa: boolean; reflections: number; caustics?: CausticsMode }

const DEFAULTS: ApparitionDefaults = { taa: true, reflections: 1, caustics: 'off' };

/** The Surface controls, with a system's own defaults. */
export function apparitionControlsFor(defaults: ApparitionDefaults): ParamControl[] {
  return apparitionControls.map((c) => {
    if (c.key === 'taa' && c.kind === 'toggle') return { ...c, default: defaults.taa };
    if (c.key === 'reflections' && c.kind === 'slider') return { ...c, default: defaults.reflections };
    if (c.key === 'caustics' && c.kind === 'select') return { ...c, default: defaults.caustics ?? 'off' };
    return c;
  });
}

export const apparitionControls: ParamControl[] = [
  { kind: 'select', group: 'Surface', key: 'finish', label: 'Surface finish', default: 'polished', options: FINISHES },
  { kind: 'slider', group: 'Surface', key: 'finishAmount', label: 'Finish amount', min: 0, max: 1, step: 0.01, default: 0.6,
    showWhen: { finish: FINISHES.filter((f) => f.value !== 'polished').map((f) => f.value) } },
  { kind: 'color', group: 'Surface', key: 'coatingColor', label: 'Coating color', default: [255, 255, 255],
    showWhen: { finish: ['porcelain', 'wax', 'opal', 'velvet', 'wet-rock', 'mercury'] } },
  { kind: 'slider', group: 'Surface', key: 'lightReach', label: 'Light penetration', min: 0, max: 1, step: 0.01, default: 0.5,
    showWhen: { finish: ['porcelain', 'wax', 'opal'] } },
  { kind: 'toggle', group: 'Surface', key: 'taa', label: 'Temporal antialiasing', default: true },
  { kind: 'select', group: 'Surface', key: 'renderScale', label: 'Render resolution', default: '1', options: [
    { value: '1', label: '100% (Native)' },
    { value: '0.75', label: '75% (Temporal upscale)' },
    { value: '0.67', label: '67% (Balanced upscale)' },
    { value: '0.5', label: '50% (Performance upscale)' },
  ] },
  { kind: 'slider', group: 'Surface', key: 'reflections', label: 'Screen reflections', min: 0, max: 1, step: 0.01, default: 1 },
  // Light the glass focuses onto what lies beyond it. Auto: full on High and
  // Ultra, the stage floor only on Balanced, none on Low.
  { kind: 'select', group: 'Lighting', key: 'caustics', label: 'Caustics', default: 'off', options: [
    { value: 'auto', label: 'Auto' }, { value: 'full', label: 'Every surface' },
    { value: 'floor', label: 'Floor only' }, { value: 'off', label: 'Off' },
  ] },
  { kind: 'slider', group: 'Lighting', key: 'causticStrength', label: 'Caustic strength', min: 0, max: 3, step: 0.01, default: 1,
    showWhen: { caustics: ['auto', 'full', 'floor'] } },
  // The cinematic finishing chain: one fused pass after bloom (focus, motion
  // blur, bloom, lens, AgX from a baked LUT, film grain, dither), bloom that
  // holds still on tiny bright points, and focus pulls. Off keeps a look's
  // established picture, so existing presets render as before.
  { kind: 'toggle', group: 'Lens', key: 'cinematic', label: 'Cinematic finish', default: false },
  { kind: 'slider', group: 'Lens', key: 'grain', label: 'Film grain', min: 0, max: 1, step: 0.01, default: 0.25,
    showWhen: { cinematic: true } },
  { kind: 'select', group: 'Lens', key: 'tone', label: 'Tone', default: 'punchy', options: [
    { value: 'punchy', label: 'AgX punchy' }, { value: 'base', label: 'AgX neutral' }, { value: 'soft', label: 'AgX soft' },
  ], showWhen: { cinematic: true } },
  { kind: 'slider', group: 'Lens', key: 'rackTime', label: 'Focus pull (s)', min: 0, max: 3, step: 0.05, default: 0.8,
    showWhen: { cinematic: true } },
];

const TONES = ['punchy', 'base', 'soft'] as const;

/** The cinematic chain's optics keys (none while it is off, so a look that
 *  never turned it on sends exactly what it always did). */
export function cinematicOptics(p: Record<string, unknown>): { cinematic?: true; grain?: number; tone?: string; rackTime?: number } {
  if (p.cinematic !== true) return {};
  const tone = TONES.includes(p.tone as (typeof TONES)[number]) ? (p.tone as string) : 'punchy';
  const rack = Number(p.rackTime ?? 0.8);
  return {
    cinematic: true,
    grain: unit(p.grain, 0.25),
    tone,
    rackTime: Number.isFinite(rack) ? Math.min(3, Math.max(0, rack)) : 0.8,
  };
}

const unit = (value: unknown, fallback: number) => {
  const v = Number(value ?? fallback);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
};

/** The optics keys these controls set (merged into a scene's `optics`). */
const CAUSTICS: CausticsMode[] = ['auto', 'full', 'floor', 'off'];

export function apparitionOptics(p: Record<string, unknown>, defaults: ApparitionDefaults = DEFAULTS): { taa: boolean; ssr: number; caustics: CausticsMode; causticStrength: number; renderScale?: number } & ReturnType<typeof cinematicOptics> {
  const caustics = CAUSTICS.includes(p.caustics as CausticsMode) ? p.caustics as CausticsMode : defaults.caustics ?? 'off';
  const s = Number(p.causticStrength ?? 1);
  const rawScale = Number(p.renderScale ?? 1);
  const renderScale = Number.isFinite(rawScale) ? Math.min(1, Math.max(0.5, rawScale)) : 1;
  return {
    taa: renderScale < 0.999 ? true : typeof p.taa === 'boolean' ? p.taa : defaults.taa,
    ssr: unit(p.reflections, defaults.reflections),
    caustics,
    causticStrength: Number.isFinite(s) ? Math.min(3, Math.max(0, s)) : 1,
    ...(renderScale < 0.999 ? { renderScale } : {}),
    ...cinematicOptics(p),
  };
}

/** The scene's `finish` for its metal (none when polished: today's surface). */
export function apparitionFinish(p: Record<string, unknown>): Record<string, unknown> | undefined {
  const amount = unit(p.finishAmount, 0.6);
  switch (p.finish) {
    case 'felt':
    case 'corduroy':
    case 'leather':
    case 'denim':
      return { microPattern: p.finish, microStrength: amount, microScale: 16,
        sheen: amount * (p.finish === 'leather' ? 0.03 : p.finish === 'denim' ? 0.32 : 0.68) };
    case 'porcelain':
    case 'velvet':
    case 'opal':
    case 'wax':
    case 'wet-rock':
    case 'mercury': {
      if (!amount) return undefined;
      const color = Array.isArray(p.coatingColor) ? p.coatingColor : [];
      const tint = (base: number[]) => base.map((v, i) => v * unit(Number(color[i] ?? 255) / 255, 1) ** 2.2);
      const reach = 4 ** (0.5 - unit(p.lightReach, 0.5));
      const coat = { coverage: amount };
      if (p.finish === 'velvet') return { ...coat, coatTint: tint([0.16, 0.095, 0.13]), coatRoughness: 0.84, sheen: amount };
      if (p.finish === 'wet-rock') return { ...coat, coatTint: tint([0.055, 0.062, 0.072]), coatRoughness: 0.42,
        coatGlaze: 0.94, microPattern: 'stone', microScale: 24, microStrength: amount * 0.85 };
      if (p.finish === 'mercury') return { ...coat, coatMetal: 1, coatTint: tint([0.92, 0.94, 0.98]), coatRoughness: 0.03,
        coatGlaze: 0.35, iridescence: amount * 0.18, filmThicknessNm: 260, filmIor: 1.8,
        microPattern: 'liquid', microScale: 12, microStrength: amount * 0.22 };
      if (p.finish === 'wax') return { ...coat, coatTint: tint([0.91, 0.61, 0.33]), coatRoughness: 0.46,
        coatGlaze: 0.07, sss: amount, sssColor: [1, 0.36, 0.12], attenuation: 7 * reach };
      if (p.finish === 'opal') return { ...coat, coatTint: tint([0.53, 0.79, 0.9]), coatRoughness: 0.24,
        coatGlaze: 0.5, sss: amount * 0.65, sssColor: [0.25, 0.8, 1], attenuation: 16 * reach,
        iridescence: amount * 0.85, filmThicknessNm: 560, filmIor: 1.46 };
      return { ...coat, coatTint: tint([0.94, 0.91, 0.82]), coatRoughness: 0.3,
        coatGlaze: 0.68, sss: amount * 0.42, sssColor: [1, 0.71, 0.47], attenuation: 42 * reach };
    }
    case 'brushed': return { anisotropy: 0.55 * amount + 0.2, microPattern: 'brushed', microScale: 60, microStrength: amount * 0.7 };
    case 'turned': return { anisotropy: 0.75 * amount + 0.1, anisotropyRotation: 90 };
    case 'hammered': return { microPattern: 'hammered', microScale: 28, microStrength: amount };
    case 'iridescent': return { iridescence: amount, filmThicknessNm: 420, filmIor: 1.5 };
    case 'frosted': return { microPattern: 'frost', microScale: 45, microStrength: amount };
    default: return undefined;
  }
}
