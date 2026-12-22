/**
 * Physical Color Science for Apparition Cinema Lighting:
 * - Tanner/CIE Kelvin-to-Linear-RGB correlated color temperature (1000K..15000K)
 * - Blackbody thermal emission (fire, embers, molten metal, electric arcs)
 * - 18 calibrated Theatrical Gel presets modeled on classic Lee / Rosco filters
 */

export type LinearRgb = [number, number, number];
export type SrgbTuple = [number, number, number];

function srgbToLinearChannel(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgbChannel(c: number): number {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

/** Convert Kelvin (1000..15000) to normalized linear sRGB chromaticity. */
export function kelvinToLinearRgb(kelvin: number): LinearRgb {
  const k = Math.max(1000, Math.min(15000, Number.isFinite(kelvin) ? kelvin : 5600));
  const t = k / 100;

  const r = t <= 66 ? 1 : Math.max(0, Math.min(1, (329.69873 * Math.pow(t - 60, -0.13320476)) / 255));
  const g =
    t <= 66
      ? Math.max(0, Math.min(1, (99.4708 * Math.log(t) - 161.11957) / 255))
      : Math.max(0, Math.min(1, (288.12216 * Math.pow(t - 60, -0.07551485)) / 255));
  const b =
    t >= 66 ? 1 : t <= 19 ? 0 : Math.max(0, Math.min(1, (138.51773 * Math.log(t - 10) - 305.0448) / 255));

  const lin: LinearRgb = [srgbToLinearChannel(r), srgbToLinearChannel(g), srgbToLinearChannel(b)];
  const peak = Math.max(lin[0], lin[1], lin[2], 1e-5);
  return [lin[0] / peak, lin[1] / peak, lin[2] / peak];
}

/** Convert Kelvin to 0..255 sRGB UI swatch. */
export function kelvinToSrgb(kelvin: number): SrgbTuple {
  const lin = kelvinToLinearRgb(kelvin);
  return [
    Math.round(linearToSrgbChannel(lin[0]) * 255),
    Math.round(linearToSrgbChannel(lin[1]) * 255),
    Math.round(linearToSrgbChannel(lin[2]) * 255),
  ];
}

/** Physical blackbody thermal emission radiance tint (linear RGB). */
export function blackbodyEmission(kelvin: number, scaleIntensity = true): LinearRgb {
  const k = Math.max(800, Math.min(12000, Number.isFinite(kelvin) ? kelvin : 3200));
  const chroma = kelvinToLinearRgb(Math.max(k, 1000));
  if (!scaleIntensity) return chroma;
  const gain = Math.max(0.02, Math.min(24, Math.pow(k / 3200, 2.2)));
  return [chroma[0] * gain, chroma[1] * gain, chroma[2] * gain];
}

export type TheatricalGelId =
  | 'none'
  | 'bastard-amber'
  | 'warm-straw'
  | 'congo-blue'
  | 'tokyo-blue'
  | 'deep-lavender'
  | 'shocking-pink'
  | 'steel-green'
  | 'peacock-blue'
  | 'primary-red'
  | 'moonlight-blue'
  | 'sodium-vapor'
  | 'mercury-vapor'
  | 'canary-yellow'
  | 'flame-orange'
  | 'rose-purple'
  | 'cyan-frost'
  | 'emerald-green'
  | 'mauve-mist';

export interface TheatricalGelPreset {
  id: TheatricalGelId;
  label: string;
  code: string;
  linear: LinearRgb;
  swatch: string;
}

export const THEATRICAL_GELS: readonly TheatricalGelPreset[] = [
  { id: 'none', label: 'Open White (No Gel)', code: 'OPEN', linear: [1.0, 1.0, 1.0], swatch: '#ffffff' },
  { id: 'bastard-amber', label: 'Bastard Amber', code: 'L162', linear: [1.0, 0.72, 0.44], swatch: '#ffddae' },
  { id: 'warm-straw', label: 'Warm Straw', code: 'L103', linear: [1.0, 0.86, 0.52], swatch: '#ffefbd' },
  { id: 'congo-blue', label: 'Congo Blue', code: 'L181', linear: [0.14, 0.08, 1.0], swatch: '#674eff' },
  { id: 'tokyo-blue', label: 'Tokyo Blue', code: 'L071', linear: [0.05, 0.22, 1.0], swatch: '#3f7fff' },
  { id: 'deep-lavender', label: 'Deep Lavender', code: 'L170', linear: [0.56, 0.34, 1.0], swatch: '#c59dff' },
  { id: 'shocking-pink', label: 'Shocking Pink', code: 'L128', linear: [1.0, 0.08, 0.58], swatch: '#ff4ec8' },
  { id: 'steel-green', label: 'Steel Green', code: 'L728', linear: [0.46, 0.84, 0.74], swatch: '#b4ecdf' },
  { id: 'peacock-blue', label: 'Peacock Blue', code: 'L115', linear: [0.04, 0.78, 0.82], swatch: '#38e4e9' },
  { id: 'primary-red', label: 'Primary Red', code: 'L106', linear: [1.0, 0.04, 0.03], swatch: '#ff3830' },
  { id: 'moonlight-blue', label: 'Moonlight Blue', code: 'L183', linear: [0.36, 0.62, 1.0], swatch: '#a1ceff' },
  { id: 'sodium-vapor', label: 'Sodium Vapor', code: 'L652', linear: [1.0, 0.48, 0.06], swatch: '#ffb744' },
  { id: 'mercury-vapor', label: 'Mercury Vapor', code: 'L241', linear: [0.58, 0.94, 0.88], swatch: '#c8f8f0' },
  { id: 'canary-yellow', label: 'Canary Yellow', code: 'L101', linear: [1.0, 0.92, 0.14], swatch: '#fff668' },
  { id: 'flame-orange', label: 'Flame Orange', code: 'L105', linear: [1.0, 0.28, 0.03], swatch: '#ff8f30' },
  { id: 'rose-purple', label: 'Rose Purple', code: 'L048', linear: [0.92, 0.16, 0.68], swatch: '#f56fd6' },
  { id: 'cyan-frost', label: 'Cyan Frost', code: 'L116', linear: [0.32, 0.92, 1.0], swatch: '#99f6ff' },
  { id: 'emerald-green', label: 'Emerald Green', code: 'L124', linear: [0.06, 0.92, 0.34], swatch: '#44f69d' },
  { id: 'mauve-mist', label: 'Mauve Mist', code: 'L126', linear: [0.76, 0.46, 0.84], swatch: '#e1b4ec' },
] as const;

export const THEATRICAL_GEL_OPTIONS = THEATRICAL_GELS.map((g) => ({
  value: g.id,
  label: `${g.label} (${g.code})`,
}));

export function gelLinearRgb(id: string | undefined): LinearRgb {
  const found = THEATRICAL_GELS.find((g) => g.id === id);
  return found ? [...found.linear] : [1, 1, 1];
}

/** Combine optional base linear RGB, Kelvin temperature, and Theatrical Gel. */
export function resolveFixtureColor(opts: {
  color?: LinearRgb;
  kelvin?: number;
  gel?: TheatricalGelId | string;
}): LinearRgb {
  let c: LinearRgb = opts.color ? [...opts.color] : [1, 1, 1];
  if (typeof opts.kelvin === 'number' && Number.isFinite(opts.kelvin)) {
    const k = kelvinToLinearRgb(opts.kelvin);
    c = [c[0] * k[0], c[1] * k[1], c[2] * k[2]];
  }
  if (opts.gel && opts.gel !== 'none') {
    const g = gelLinearRgb(opts.gel);
    c = [c[0] * g[0], c[1] * g[1], c[2] * g[2]];
  }
  return c;
}
