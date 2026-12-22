/**
 * Reference-Art Style Matcher (`styleMatch.ts` — Visual Engine v3 Phase 5).
 *
 * Analyzes any reference painting, fine-art print, or cinema still (RGBA8 pixel
 * buffer) and extracts:
 * - Dominant Kubelka-Munk pigment stops (shadow, midtone, highlight linear RGB)
 * - Brushstroke anisotropy & edge coherence (via 2D Sobel structure tensor)
 * - Highlight bloom/halation ratio & luminance contrast curve
 * - Estimated key/rim color temperature in Kelvin
 * - Best-matching Apparition 3D Art Medium & DP Cinematography Lighting Rig
 *
 * Emits a live 60 fps Apparition Visual Engine v3 preset (`optics`, `lights`,
 * `areaLights`, `environment`) ready to apply to any Specter or Studio world.
 */
import { kelvinToLinearRgb, type LinearRgb } from '../forge/colorScience';
import { getLightingRig, type LightingRigId } from '../forge/lightingRigs';

export type MatchedArtMediumKind =
  | 'none'
  | 'oil'
  | 'ink'
  | 'watercolor'
  | 'cel'
  | 'risograph'
  | 'woodblock'
  | 'stained-glass'
  | 'claymation'
  | 'cyanotype';

export interface ReferenceImageData {
  width: number;
  height: number;
  /** Tightly packed RGBA8 pixel bytes (length >= width * height * 4). */
  data: Uint8Array | Uint8ClampedArray;
}

export interface StyleMatchAnalysis {
  pigmentShadow: LinearRgb;
  pigmentMid: LinearRgb;
  pigmentHighlight: LinearRgb;
  meanLuma: number;
  contrast: number;
  saturation: number;
  edgeDensity: number;
  anisotropy: number;
  highlightClipRatio: number;
  estimatedKeyKelvin: number;
  estimatedRimKelvin: number;
}

export interface MatchedVisualPreset {
  medium: {
    kind: MatchedArtMediumKind;
    strength: number;
    strokeScale: number;
    relief: number;
    paperGrain: number;
    boilFps: number;
    pigment: number;
    inkWeight: number;
  };
  lightingRig: LightingRigId;
  optics: {
    halation: number;
    starburst: number;
    catsEye: number;
    exposure: number;
    medium: MatchedVisualPreset['medium'];
  };
  palette: {
    shadow: LinearRgb;
    mid: LinearRgb;
    highlight: LinearRgb;
  };
  keyKelvin: number;
  rimKelvin: number;
  scenePatch: Record<string, unknown>;
  analysis: StyleMatchAnalysis;
}

function srgbByteToLin(b: number): number {
  const c = Math.max(0, Math.min(255, b)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Estimate correlated color temperature in Kelvin from a linear RGB chromaticity. */
function estimateKelvinFromLinear(rgb: LinearRgb): number {
  const r = Math.max(rgb[0], 1e-4);
  const b = Math.max(rgb[2], 1e-4);
  const ratio = r / b;
  // Monotonic fit calibrated against kelvinToLinearRgb:
  // ratio ~ 4.0 -> 2400K, ratio ~ 1.0 -> 6500K, ratio ~ 0.45 -> 10500K.
  const k = 6500 * Math.pow(ratio, -0.68);
  return Math.round(Math.max(1800, Math.min(12000, k)) / 50) * 50;
}

/** Compute structural, tonal, and chromatic statistics of a reference image. */
export function analyzeReferenceArt(img: ReferenceImageData): StyleMatchAnalysis {
  const w = Math.max(1, Math.floor(img.width));
  const h = Math.max(1, Math.floor(img.height));
  const strideX = Math.max(1, Math.floor(w / 96));
  const strideY = Math.max(1, Math.floor(h / 96));

  let lumaSum = 0;
  let lumaSqSum = 0;
  let satSum = 0;
  let clipCount = 0;
  let samples = 0;

  const shadowAcc: [number, number, number, number] = [0, 0, 0, 0];
  const midAcc: [number, number, number, number] = [0, 0, 0, 0];
  const hiAcc: [number, number, number, number] = [0, 0, 0, 0];

  // Downsampled grayscale grid for structure-tensor anisotropy & edge density.
  const gw = Math.ceil(w / strideX);
  const gh = Math.ceil(h / strideY);
  const gray = new Float32Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const y = Math.min(h - 1, gy * strideY);
    for (let gx = 0; gx < gw; gx++) {
      const x = Math.min(w - 1, gx * strideX);
      const i = (y * w + x) * 4;
      const r = srgbByteToLin(img.data[i] ?? 0);
      const g = srgbByteToLin(img.data[i + 1] ?? 0);
      const b = srgbByteToLin(img.data[i + 2] ?? 0);
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = mx > 1e-4 ? (mx - mn) / mx : 0;

      gray[gy * gw + gx] = l;
      lumaSum += l;
      lumaSqSum += l * l;
      satSum += sat;
      if (mx > 0.88) clipCount++;
      samples++;

      const bucket = l < 0.14 ? shadowAcc : l < 0.58 ? midAcc : hiAcc;
      bucket[0] += r;
      bucket[1] += g;
      bucket[2] += b;
      bucket[3] += 1;
    }
  }

  let edgeAcc = 0;
  let anisoAcc = 0;
  let gradCount = 0;
  for (let y = 1; y < gh - 1; y++) {
    for (let x = 1; x < gw - 1; x++) {
      const gx = gray[y * gw + (x + 1)] - gray[y * gw + (x - 1)];
      const gy = gray[(y + 1) * gw + x] - gray[(y - 1) * gw + x];
      const mag = Math.hypot(gx, gy);
      edgeAcc += mag;
      // Local 2x2 tensor coherence approximation.
      const e = gx * gx;
      const g2 = gy * gy;
      const f = gx * gy;
      const tr = e + g2;
      if (tr > 1e-4) {
        const disc = Math.sqrt(Math.max(0, (e - g2) * (e - g2) + 4 * f * f));
        anisoAcc += disc / tr;
        gradCount++;
      }
    }
  }

  const inv = 1 / Math.max(samples, 1);
  const meanLuma = lumaSum * inv;
  const variance = Math.max(0, lumaSqSum * inv - meanLuma * meanLuma);
  const contrast = Math.min(2, Math.sqrt(variance) * 3.2);
  const saturation = satSum * inv;
  const edgeDensity = Math.min(1, (edgeAcc / Math.max((gw - 2) * (gh - 2), 1)) * 4.5);
  const anisotropy = gradCount > 0 ? anisoAcc / gradCount : 0.45;
  const highlightClipRatio = clipCount * inv;

  const normBucket = (b: [number, number, number, number], fb: LinearRgb): LinearRgb =>
    b[3] > 0 ? [b[0] / b[3], b[1] / b[3], b[2] / b[3]] : fb;

  const pigmentShadow = normBucket(shadowAcc, [0.04, 0.05, 0.08]);
  const pigmentMid = normBucket(midAcc, [0.32, 0.28, 0.24]);
  const pigmentHighlight = normBucket(hiAcc, [0.85, 0.82, 0.76]);

  const estimatedKeyKelvin = estimateKelvinFromLinear(pigmentHighlight);
  const estimatedRimKelvin = estimateKelvinFromLinear(pigmentShadow);

  return {
    pigmentShadow,
    pigmentMid,
    pigmentHighlight,
    meanLuma,
    contrast,
    saturation,
    edgeDensity,
    anisotropy,
    highlightClipRatio,
    estimatedKeyKelvin,
    estimatedRimKelvin,
  };
}

/**
 * Convert any reference artwork or film still into a live 60 fps Apparition
 * Visual Engine v3 preset (Art Medium + Cinematography Lighting Rig + Optics).
 */
export function matchReferenceStyle(img: ReferenceImageData): MatchedVisualPreset {
  const a = analyzeReferenceArt(img);

  // Classify dominant fine-art / cinema medium from chromatic & structural signature.
  let kind: MatchedArtMediumKind = 'oil';
  const blueDominant = a.pigmentMid[2] > a.pigmentMid[0] * 1.45 && a.pigmentMid[2] > a.pigmentMid[1] * 1.15;
  if (blueDominant && a.saturation > 0.35 && a.meanLuma < 0.48) {
    kind = 'cyanotype';
  } else if (a.saturation < 0.16 && a.edgeDensity > 0.22) {
    kind = 'ink';
  } else if (a.meanLuma > 0.56 && a.contrast < 0.75 && a.edgeDensity < 0.3) {
    kind = 'watercolor';
  } else if (a.saturation > 0.62 && a.edgeDensity > 0.38 && a.contrast > 0.85) {
    kind = 'risograph';
  } else if (a.edgeDensity > 0.45 && a.anisotropy > 0.72) {
    kind = 'woodblock';
  } else if (a.saturation > 0.55 && a.contrast > 0.95 && a.highlightClipRatio > 0.12) {
    kind = 'cel';
  } else {
    kind = 'oil';
  }

  // Pick complementary Cinematography Lighting Rig matching tonal key & warmth.
  let lightingRig: LightingRigId = 'fashion-softbox-studio';
  if (a.meanLuma < 0.22 && a.contrast > 0.75) {
    lightingRig = a.estimatedKeyKelvin < 4200 ? 'caravaggio-chiaroscuro' : 'blade-runner-neon-rain';
  } else if (blueDominant) {
    lightingRig = 'bioluminescent-abyss';
  } else if (a.highlightClipRatio > 0.15 && a.saturation > 0.55) {
    lightingRig = 'arena-truss-rig';
  } else if (a.estimatedKeyKelvin < 4800) {
    lightingRig = 'cathedral-clerestory';
  }

  const strokeScale = Number(Math.max(0.55, Math.min(2.2, 1.45 - a.edgeDensity * 0.75)).toFixed(2));
  const relief = Number(Math.max(0.35, Math.min(1.5, 0.45 + a.anisotropy * 0.85)).toFixed(2));
  const paperGrain = Number(Math.max(0.2, Math.min(0.85, 0.3 + (1 - a.contrast * 0.3) * 0.4)).toFixed(2));
  const pigment = Number(Math.max(0.65, Math.min(1.65, 0.8 + a.saturation * 0.8)).toFixed(2));
  const inkWeight = Number(Math.max(0.3, Math.min(1.6, 0.4 + a.edgeDensity * 1.4)).toFixed(2));
  const halation = Number(Math.max(0, Math.min(0.85, a.highlightClipRatio * 2.4 + (a.meanLuma < 0.3 ? 0.18 : 0))).toFixed(2));
  const starburst = Number(Math.max(0, Math.min(0.6, Math.max(0, a.highlightClipRatio - 0.1) * 2.5)).toFixed(2));

  const medium = {
    kind,
    strength: 0.92,
    strokeScale,
    relief,
    paperGrain,
    boilFps: kind === 'ink' || kind === 'claymation' ? 12 : 0,
    pigment,
    inkWeight,
  };

  const rig = getLightingRig(lightingRig);
  const keyTint = kelvinToLinearRgb(a.estimatedKeyKelvin);
  const rimTint = kelvinToLinearRgb(a.estimatedRimKelvin);

  const optics = {
    halation,
    starburst,
    catsEye: Number((a.contrast > 0.8 ? 0.35 : 0.15).toFixed(2)),
    exposure: Number(Math.max(0.85, Math.min(1.25, 0.92 + (0.45 - a.meanLuma) * 0.4)).toFixed(2)),
    medium,
  };

  const scenePatch: Record<string, unknown> = {
    environment: rig?.environment ?? { preset: 'studio-softbox', intensity: 1 },
    lights: (rig?.lights ?? []).map((l, idx) => ({
      ...l,
      color: idx === 0 ? keyTint : idx === 1 ? rimTint : l.color,
    })),
    areaLights: rig?.areaLights ?? [],
    fog: rig?.fog ?? {},
    optics: {
      ...(rig?.optics ?? {}),
      ...optics,
    },
  };

  return {
    medium,
    lightingRig,
    optics,
    palette: {
      shadow: a.pigmentShadow,
      mid: a.pigmentMid,
      highlight: a.pigmentHighlight,
    },
    keyKelvin: a.estimatedKeyKelvin,
    rimKelvin: a.estimatedRimKelvin,
    scenePatch,
    analysis: a,
  };
}
