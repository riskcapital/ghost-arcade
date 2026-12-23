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

export type ClothFabric = 'felt' | 'wool' | 'velvet' | 'silk' | 'satin' | 'denim' | 'cotton' | 'linen';
export type ExoticFinish =
  | 'crushed-diamond'
  | 'glitter-snow'
  | 'holographic-foil'
  | 'bismuth'
  | 'marschner-hair'
  | 'kintsugi-gold'
  | 'frosted-crystal'
  | 'verdigris-patina'
  | 'clay-thumbprint';
export type MetalFinish = 'polished' | 'brushed' | 'turned' | 'hammered' | 'iridescent' | 'frosted' | 'porcelain' | 'velvet' | 'opal' | 'wax' | 'wet-rock' | 'mercury' | 'felt' | 'corduroy' | 'leather' | 'denim' | `cloth-${ClothFabric}` | ExoticFinish;

/**
 * The render core's cloth model (finish.rs CLOTH_WGSL) per fabric, over the
 * surface's own base color: fibre sheen at grazing angles (`cloth`, its
 * softness `sheenRoughness`), light through the weave (`translucency`), the
 * terminator's softness (`wrap`), loose fibres on the silhouette (`fuzz`),
 * highlights stretched along the thread (`anisotropy`) and the weave itself.
 * native-renderer cloth_stills.rs renders the same fabrics.
 */
export const CLOTH_FABRICS: Record<ClothFabric, Record<string, number | string>> = {
  felt: { cloth: 0.55, sheenRoughness: 0.85, fuzz: 0.45, wrap: 0.3, translucency: 0.04, microPattern: 'felt', microStrength: 0.85, microScale: 16 },
  wool: { cloth: 0.7, sheenRoughness: 0.7, fuzz: 0.6, wrap: 0.32, translucency: 0.08, microPattern: 'felt', microStrength: 0.9, microScale: 11 },
  velvet: { cloth: 1, sheenRoughness: 0.3, fuzz: 0.2, wrap: 0.12, clothRoughness: 1 },
  silk: { cloth: 0.45, sheenRoughness: 0.3, translucency: 0.4, wrap: 0.3, anisotropy: 0.55, clothRoughness: 0.4, microPattern: 'plain', microStrength: 0.2, microScale: 90 },
  satin: { cloth: 0.3, sheenRoughness: 0.3, translucency: 0.2, wrap: 0.2, anisotropy: 0.7, clothRoughness: 0.36, microPattern: 'satin', microStrength: 0.25, microScale: 48 },
  denim: { cloth: 0.3, sheenRoughness: 0.6, fuzz: 0.25, wrap: 0.2, anisotropy: 0.1, microPattern: 'denim', microStrength: 0.9, microScale: 16 },
  cotton: { cloth: 0.35, sheenRoughness: 0.7, fuzz: 0.3, wrap: 0.35, translucency: 0.25, microPattern: 'plain', microStrength: 0.6, microScale: 40 },
  linen: { cloth: 0.22, sheenRoughness: 0.6, fuzz: 0.15, wrap: 0.3, translucency: 0.3, anisotropy: 0.1, microPattern: 'plain', microStrength: 0.85, microScale: 22 },
};

export const CLOTH_FABRIC_OPTIONS: { value: ClothFabric; label: string }[] = [
  { value: 'felt', label: 'Felt' }, { value: 'wool', label: 'Wool' }, { value: 'velvet', label: 'Velvet' },
  { value: 'silk', label: 'Silk' }, { value: 'satin', label: 'Satin' }, { value: 'denim', label: 'Denim' },
  { value: 'cotton', label: 'Cotton' }, { value: 'linen', label: 'Linen' },
];

/** Adjustments over a fabric: multipliers (1 = the fabric as made), colors linear 0..1. */
export interface ClothTweaks {
  /** Weave depth, 0..1 (0.65 = the fabric's own). */
  amount?: number;
  sheen?: number;
  softness?: number;
  through?: number;
  fuzz?: number;
  grain?: number;
  /** How far light wraps past the shadow edge (multiplier). */
  wrap?: number;
  weave?: number;
  /** A weave other than the fabric's own ('none': smooth). */
  pattern?: ClothWeave;
  /** Omitted: a lighter tone of the base color. */
  sheenColor?: [number, number, number];
  throughColor?: [number, number, number];
}

export type ClothWeave = 'felt' | 'corduroy' | 'denim' | 'plain' | 'satin' | 'none';
/** Cells per UV unit each weave is drawn at. */
const WEAVE_SCALE: Record<Exclude<ClothWeave, 'none'>, number> = { felt: 16, corduroy: 16, denim: 16, plain: 40, satin: 48 };

const fin = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** A fabric's finish keys for the render core, with any adjustments. */
export function clothFinish(fabric: ClothFabric, t: ClothTweaks = {}): Record<string, unknown> {
  const p = CLOTH_FABRICS[fabric] ?? CLOTH_FABRICS.felt;
  const out: Record<string, unknown> = { ...p };
  if (t.pattern === 'none') {
    delete out.microPattern;
    delete out.microStrength;
    delete out.microScale;
  } else if (t.pattern && t.pattern !== p.microPattern) {
    out.microPattern = t.pattern;
    out.microStrength = 0.85;
    out.microScale = WEAVE_SCALE[t.pattern];
  }
  out.cloth = Math.min(1, Math.max(0.001, fin(p.cloth, 0.5) * fin(t.sheen, 1)));
  out.sheenRoughness = Math.min(1, Math.max(0.07, fin(p.sheenRoughness, 0.6) * fin(t.softness, 1)));
  out.translucency = clamp01(fin(p.translucency, 0) * fin(t.through, 1));
  out.fuzz = clamp01(fin(p.fuzz, 0) * fin(t.fuzz, 1));
  if (typeof p.anisotropy === 'number') out.anisotropy = Math.min(0.95, Math.max(-0.95, p.anisotropy * fin(t.grain, 1)));
  out.wrap = clamp01(fin(p.wrap, 0) * fin(t.wrap, 1));
  if (typeof out.microStrength === 'number') {
    out.microStrength = clamp01(out.microStrength * Math.min(1.5, fin(t.amount, 0.65) / 0.65));
    out.microScale = Math.min(400, Math.max(1, fin(out.microScale, 16) / Math.max(0.25, fin(t.weave, 1))));
  }
  if (t.sheenColor) out.sheenColor = t.sheenColor.map(clamp01);
  if (t.throughColor) out.translucencyColor = t.throughColor.map(clamp01);
  return out;
}

export const CLOTH_FINISHES = CLOTH_FABRIC_OPTIONS.map((f) => `cloth-${f.value}` as MetalFinish);

/** `cloth-velvet` -> `velvet` (undefined for every other finish). */
export function clothFabricOf(finish: unknown): ClothFabric | undefined {
  if (typeof finish !== 'string' || !finish.startsWith('cloth-')) return undefined;
  const f = finish.slice(6) as ClothFabric;
  return f in CLOTH_FABRICS ? f : undefined;
}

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
  { value: 'cloth-felt', label: 'Cloth: felt' }, { value: 'cloth-wool', label: 'Cloth: wool' },
  { value: 'cloth-velvet', label: 'Cloth: velvet' }, { value: 'cloth-silk', label: 'Cloth: silk' },
  { value: 'cloth-satin', label: 'Cloth: satin' }, { value: 'cloth-denim', label: 'Cloth: denim' },
  { value: 'cloth-cotton', label: 'Cloth: cotton' }, { value: 'cloth-linen', label: 'Cloth: linen' },
  { value: 'crushed-diamond', label: 'Glitter: Crushed diamond' },
  { value: 'glitter-snow', label: 'Glitter: Snow sparkle' },
  { value: 'holographic-foil', label: 'Diffraction: Holographic foil' },
  { value: 'bismuth', label: 'Diffraction: Bismuth crystal' },
  { value: 'marschner-hair', label: 'Fiber: Marschner hair' },
  { value: 'kintsugi-gold', label: 'Growth: Kintsugi molten gold' },
  { value: 'frosted-crystal', label: 'Growth: Frost crystallize' },
  { value: 'verdigris-patina', label: 'Growth: Verdigris patina' },
  { value: 'clay-thumbprint', label: 'Relief: Claymation thumbprint' },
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
  { kind: 'select', group: 'Lighting', key: 'giMode', label: 'Global Illumination', default: 'off', options: [
    { value: 'off', label: 'Off (Ambient + GTAO)' },
    { value: 'hrc', label: 'HRC 2.5D Radiance Cascades' },
    { value: 'nrc', label: 'Neural Radiance Cache (Multi-Bounce)' },
  ] },
  { kind: 'slider', group: 'Lighting', key: 'giStrength', label: 'GI bounce strength', min: 0, max: 2, step: 0.02, default: 0.85,
    showWhen: { giMode: ['hrc', 'nrc'] } },
  { kind: 'slider', group: 'Lens', key: 'halation', label: 'Film halation', min: 0, max: 1, step: 0.02, default: 0 },
  { kind: 'slider', group: 'Lens', key: 'starburst', label: 'Aperture starburst', min: 0, max: 1, step: 0.02, default: 0 },
  { kind: 'slider', group: 'Lens', key: 'denoise', label: 'HDR denoise', min: 0, max: 1, step: 0.02, default: 0 },
  { kind: 'select', group: 'Lens', key: 'artMedium', label: '3D Art / Drawing FX', default: 'none', options: [
    { value: 'none', label: 'None (Photoreal PBR)' },
    { value: 'signal-ink', label: 'Signal Pass Ink Print' },
    { value: 'ink', label: 'Hand-Drawn Ink & Hatch' },
    { value: 'charcoal', label: 'Charcoal & Chalk Sketch' },
    { value: 'scratchboard', label: 'Scratchboard / Linocut' },
    { value: 'manga', label: 'Manga G-Pen & Screentone' },
    { value: 'sumi-e', label: 'Sumi-e Brush Wash' },
    { value: 'pastel', label: 'Oil Pastel & Chalk' },
    { value: 'architect', label: 'Architect Technical Pen' },
    { value: 'oil', label: 'Oil Impasto' },
    { value: 'watercolor', label: 'Watercolor Wash' },
    { value: 'cel', label: 'Cel & Halftone' },
    { value: 'risograph', label: 'Risograph Print' },
    { value: 'woodblock', label: 'Woodblock Ukiyo-e' },
    { value: 'stained-glass', label: 'Stained Glass Lead' },
    { value: 'claymation', label: 'Stop-Motion Claymation' },
    { value: 'cyanotype', label: 'Cyanotype Blueprint' },
    { value: 'holo-scan', label: '3D Depth Topo Scan' },
    { value: 'xray', label: 'Electron X-Ray Glass' },
    { value: 'thermal', label: 'Thermal Depth Vision' },
    { value: 'chrono-smear', label: '3D Velocity Chrono-Smear' },
  ] },
  { kind: 'slider', group: 'Lens', key: 'artStrength', label: 'Art FX strength', min: 0, max: 1, step: 0.02, default: 0.9,
    showWhen: { artMedium: ['signal-ink', 'ink', 'charcoal', 'scratchboard', 'manga', 'sumi-e', 'pastel', 'architect', 'oil', 'watercolor', 'cel', 'risograph', 'woodblock', 'stained-glass', 'claymation', 'cyanotype', 'holo-scan', 'xray', 'thermal', 'chrono-smear'] } },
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

export function apparitionOptics(
  p: Record<string, unknown>,
  defaults: ApparitionDefaults = DEFAULTS,
): {
  taa: boolean;
  ssr: number;
  caustics: CausticsMode;
  causticStrength: number;
  renderScale?: number;
  hrc?: { enabled: true; intensity: number };
  nrc?: { enabled: true; strength: number; intensity: number };
  halation?: number;
  starburst?: number;
  denoise?: number;
  medium?: { kind: string; strength: number };
} & ReturnType<typeof cinematicOptics> {
  const caustics = CAUSTICS.includes(p.caustics as CausticsMode) ? p.caustics as CausticsMode : defaults.caustics ?? 'off';
  const s = Number(p.causticStrength ?? 1);
  const rawScale = Number(p.renderScale ?? 1);
  const renderScale = Number.isFinite(rawScale) ? Math.min(1, Math.max(0.5, rawScale)) : 1;
  const giMode = typeof p.giMode === 'string' ? p.giMode : 'off';
  const giStrength = Math.min(2, Math.max(0, Number(p.giStrength ?? 0.85) || 0));
  const halation = unit(p.halation, 0);
  const starburst = unit(p.starburst, 0);
  const denoise = unit(p.denoise, 0);
  const artMedium = typeof p.artMedium === 'string' && p.artMedium !== 'none' ? p.artMedium : '';
  const artStrength = unit(p.artStrength, 0.9);
  return {
    taa: renderScale < 0.999 ? true : typeof p.taa === 'boolean' ? p.taa : defaults.taa,
    ssr: unit(p.reflections, defaults.reflections),
    caustics,
    causticStrength: Number.isFinite(s) ? Math.min(3, Math.max(0, s)) : 1,
    ...(renderScale < 0.999 ? { renderScale } : {}),
    ...(giMode === 'hrc' && giStrength > 0.001 ? { hrc: { enabled: true as const, intensity: giStrength } } : {}),
    ...(giMode === 'nrc' && giStrength > 0.001 ? { nrc: { enabled: true as const, strength: giStrength, intensity: giStrength } } : {}),
    ...(halation > 0.001 ? { halation } : {}),
    ...(starburst > 0.001 ? { starburst } : {}),
    ...(denoise > 0.001 ? { denoise } : {}),
    ...(artMedium && artStrength > 0.001 ? { medium: { kind: artMedium, strength: artStrength } } : {}),
    ...cinematicOptics(p),
  };
}

/** The scene's `finish` for its metal (none when polished: today's surface). */
export function apparitionFinish(p: Record<string, unknown>): Record<string, unknown> | undefined {
  const amount = unit(p.finishAmount, 0.6);
  const fabric = clothFabricOf(p.finish);
  if (fabric) return clothFinish(fabric, { amount });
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
    case 'crushed-diamond': return { glitter: amount * 1.4, glitterScale: 140, glitterSpread: 0.55, glitterColor: [1, 0.98, 0.96], coatGlaze: 0.9 };
    case 'glitter-snow': return { glitter: amount * 1.1, glitterScale: 95, glitterSpread: 0.4, glitterColor: [0.92, 0.96, 1.0], sss: amount * 0.45, sssColor: [0.65, 0.82, 1.0] };
    case 'holographic-foil': return { diffraction: amount * 1.35, gratingSpacingNm: 1150, gratingAngle: 18, iridescence: amount * 0.4, filmThicknessNm: 480 };
    case 'bismuth': return { diffraction: amount * 1.1, gratingSpacingNm: 1650, gratingAngle: 45, iridescence: amount * 0.85, filmThicknessNm: 620, filmIor: 1.75 };
    case 'marschner-hair': return { hair: amount, hairShift: 0.07, hairRoughness: 0.26, glitterColor: [1.0, 0.92, 0.82] };
    case 'kintsugi-gold': return { growthMode: 'kintsugi', growthAmount: amount, growthScale: 1.2, growthTint: [1.0, 0.74, 0.16] };
    case 'frosted-crystal': return { growthMode: 'frost', growthAmount: amount, growthScale: 1.4, growthTint: [0.78, 0.92, 1.0] };
    case 'verdigris-patina': return { growthMode: 'patina', growthAmount: amount, growthScale: 1.5, growthTint: [0.16, 0.58, 0.48] };
    case 'clay-thumbprint': return { growthMode: 'clay-thumbprint', growthAmount: amount, growthScale: 1.0, sss: amount * 0.25 };
    default: return undefined;
  }
}
