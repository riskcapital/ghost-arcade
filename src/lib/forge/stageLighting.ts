/**
 * Unified Stage Lighting: editable Spotlights (IES profiles, barn doors,
 * frost, iris, 10 animated procedural gobos), LTC Area Lights (softboxes,
 * LED strips, beauty dishes, glowing neon tubes), 6 Director-of-Photography
 * lighting packages, IBL rooms, Physical Sky, and volumetric atmosphere.
 *
 * Designed as pure, serializable data stored on an Apparition Stage layer's
 * params so both the sidebar inspector and a future full-screen Stage Editor
 * workspace drive the exact same model.
 */
import {
  THEATRICAL_GELS,
  resolveFixtureColor,
  type LinearRgb,
  type TheatricalGelId,
} from './colorScience';
import {
  CINEMA_LIGHTING_RIGS,
  type AreaLightSpec,
  type CinemaSpotSpec,
  type LightingRigId,
} from './lightingRigs';

export type Vec3 = [number, number, number];

export type StageLightingMode = 'stage' | 'blend' | 'specters';
export type StageLightKind = 'spot' | 'rect' | 'strip' | 'disc' | 'tube';

export interface StageLight {
  id: string;
  label: string;
  kind: StageLightKind;
  enabled: boolean;
  position: Vec3;
  target: Vec3;
  intensity: number;
  kelvin?: number;
  gel?: TheatricalGelId;
  /** Optional custom tint (linear 0..1 RGB) multiplied with kelvin/gel when set. */
  color?: LinearRgb;
  // ── Spotlight properties ──
  /** Outer cone half-angle in radians (0.04..1.35). */
  angle?: number;
  /** Inner cone half-angle in radians (0..angle). */
  innerAngle?: number;
  softness?: number;
  shadow?: boolean;
  iesProfile?: string;
  frost?: number;
  iris?: number;
  barnDoors?: [number, number, number, number];
  procGobo?: string;
  goboScale?: number;
  goboSpeed?: number;
  goboBlur?: number;
  goboAmount?: number;
  // ── Area light properties (rect / strip / disc / tube) ──
  width?: number;
  height?: number;
  radius?: number;
  roll?: number;
  twoSided?: boolean;
  softFalloff?: number;
  /** >0 draws the glowing light panel / neon tube directly in frame & reflections. */
  visible?: number;
}

export type StageEnvMode = 'inherit' | 'ibl' | 'physical-sky';
export type StageIblPreset =
  | 'studio-softbox'
  | 'clerestory'
  | 'neon-corridor'
  | 'concrete-hall'
  | 'stage-rig'
  | 'void';

export type StageSkydomeMode =
  | 'none'
  | 'aurora'
  | 'nebula'
  | 'sunset-clouds'
  | 'stained-glass'
  | 'underwater-caustics'
  | 'cyber-rain'
  | 'holodeck'
  | 'sumi-sky';

export interface StageSkydomeConfig {
  mode: StageSkydomeMode;
  intensity?: number;
  speed?: number;
  rotation?: number;
  scale?: number;
  colorA?: [number, number, number];
  colorB?: [number, number, number];
  colorC?: [number, number, number];
}

export interface StageEnvironmentConfig {
  mode: StageEnvMode;
  preset?: StageIblPreset;
  intensity?: number;
  rotation?: number;
  tint?: LinearRgb;
  // Physical Sky
  sunElevationDeg?: number;
  sunAzimuthDeg?: number;
  turbidity?: number;
  ozone?: number;
  cloudCover?: number;
  eclipse?: number;
  // Animated 360° 3D Skydome
  skydome?: StageSkydomeConfig;
}

export interface StageAtmosphereConfig {
  fogDensity?: number;
  fogHeightFalloff?: number;
  fogAnisotropy?: number;
  fogNoise?: number;
  fogAlbedo?: LinearRgb;
  mist?: number;
  halation?: number;
  starburst?: number;
  streak?: number;
  denoise?: number;
}

export const MAX_STAGE_SPOTS = 16;
export const MAX_STAGE_AREAS = 8;

export const STAGE_LIGHT_KIND_OPTIONS: ReadonlyArray<{ value: StageLightKind; label: string; glyph: string }> = [
  { value: 'spot', label: 'Spotlight', glyph: '☀' },
  { value: 'rect', label: 'Softbox', glyph: '▭' },
  { value: 'strip', label: 'LED Strip', glyph: '▮' },
  { value: 'disc', label: 'Beauty Dish', glyph: '◉' },
  { value: 'tube', label: 'Neon Tube', glyph: '━' },
];

export const STAGE_IES_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'uniform', label: 'Uniform' },
  { value: 'leko', label: 'Theatrical Leko' },
  { value: 'pinspot', label: 'Pinspot' },
  { value: 'ellipsoidal', label: 'Ellipsoidal Sharp' },
  { value: 'par-can', label: 'PAR Can Oval' },
  { value: 'soft-flood', label: 'Soft Flood' },
  { value: 'stage-wash', label: 'Stage Wash' },
  { value: 'wall-washer', label: 'Wall Washer' },
  { value: 'narrow-blade', label: 'Narrow Blade' },
  { value: 'cathedral', label: 'Cathedral Shaft' },
  { value: 'ring-light', label: 'Ring Light' },
  { value: 'downlight', label: 'Architectural Downlight' },
  { value: 'double-cone', label: 'Double Cone Accent' },
  { value: 'barn-cut', label: 'Barn Cut' },
  { value: 'star-burst', label: 'Star Burst' },
  { value: 'arch-scallop', label: 'Arch Scallop' },
];

export const STAGE_GOBO_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'None' },
  { value: 'venetian-blinds', label: 'Venetian Blinds' },
  { value: 'rain-window', label: 'Rain Window' },
  { value: 'cathedral-rose', label: 'Cathedral Rose' },
  { value: 'water-caustics', label: 'Water Caustics' },
  { value: 'forest-canopy', label: 'Forest Canopy' },
  { value: 'storm-clouds', label: 'Storm Clouds' },
  { value: 'prism-fan', label: 'Prism Fan' },
  { value: 'laser-grid', label: 'Laser Grid' },
  { value: 'arch-colonnade', label: 'Arch Colonnade' },
  { value: 'breakup-foliage', label: 'Breakup Foliage' },
];

export const STAGE_IBL_OPTIONS: ReadonlyArray<{ value: StageIblPreset; label: string }> = [
  { value: 'studio-softbox', label: 'Studio Softboxes' },
  { value: 'clerestory', label: 'Clerestory Hall' },
  { value: 'neon-corridor', label: 'Neon Corridor' },
  { value: 'concrete-hall', label: 'Concrete Skylight' },
  { value: 'stage-rig', label: 'Concert Stage Rig' },
  { value: 'void', label: 'Dark Void' },
];

export interface StageLightingPresetMeta {
  id: LightingRigId;
  label: string;
  mood: string;
  swatches: [string, string, string];
}

export const STAGE_LIGHTING_PRESETS: readonly StageLightingPresetMeta[] = [
  {
    id: 'caravaggio-chiaroscuro',
    label: 'Caravaggio Chiaroscuro',
    mood: 'Warm tungsten leko + velvet softbox + moonlight rim',
    swatches: ['#ffddae', '#ffefbd', '#a1ceff'],
  },
  {
    id: 'blade-runner-neon-rain',
    label: 'Blade Runner Neon Rain',
    mood: 'Rain-window gobo + pink & cyan neon tubes + haze',
    swatches: ['#ffb744', '#ff4ec8', '#38e4e9'],
  },
  {
    id: 'fashion-softbox-studio',
    label: 'Fashion Softbox Studio',
    mood: 'Overhead scrim + dual edge strips + beauty dish',
    swatches: ['#ffffff', '#dce8ff', '#ffefbd'],
  },
  {
    id: 'cathedral-clerestory',
    label: 'Cathedral Clerestory',
    mood: 'Golden-hour sky + stained-glass rose gobo shafts',
    swatches: ['#ffddae', '#a1ceff', '#f7b267'],
  },
  {
    id: 'bioluminescent-abyss',
    label: 'Bioluminescent Abyss',
    mood: 'Water-caustics overhead + cyan uplight + violet tube',
    swatches: ['#38e4e9', '#674eff', '#c59dff'],
  },
  {
    id: 'arena-truss-rig',
    label: 'Arena Truss Rig',
    mood: 'Laser-grid & prism-fan pinspots + concert haze',
    swatches: ['#ff4ec8', '#99f6ff', '#ffefbd'],
  },
];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (v: number, digits = 3) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const finite = (v: unknown, fallback: number, lo = -1e6, hi = 1e6) => {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
};

function readVec3(v: unknown, fallback: Vec3, lo = -50, hi = 50): Vec3 {
  if (!Array.isArray(v) || v.length < 3) return [...fallback];
  return [finite(v[0], fallback[0], lo, hi), finite(v[1], fallback[1], lo, hi), finite(v[2], fallback[2], lo, hi)];
}

export function uniqueStageLightId(list: readonly { id: string }[], kind: StageLightKind): string {
  const taken = new Set(list.map((l) => l.id));
  for (let n = list.length + 1; ; n++) {
    const id = `lt-${kind}-${n.toString(36)}`;
    if (!taken.has(id)) return id;
  }
}

export function createDefaultStageLight(kind: StageLightKind, existing: readonly StageLight[] = []): StageLight {
  const id = uniqueStageLightId(existing, kind);
  const idx = existing.length;
  // Stagger newly added lights slightly so they don't stack on top of each other.
  const side = idx % 2 === 0 ? -1 : 1;
  const spread = 2.6 + Math.floor(idx / 2) * 0.9;
  if (kind === 'spot') {
    return {
      id,
      label: `Spot ${idx + 1}`,
      kind: 'spot',
      enabled: true,
      position: [round(side * spread, 2), 5.2, 3.0],
      target: [0, 1.1, 0],
      intensity: 1600,
      kelvin: 5200,
      gel: 'none',
      angle: 0.45,
      innerAngle: 0.2,
      softness: 1.4,
      shadow: true,
      iesProfile: 'leko',
      frost: 0.1,
      iris: 1.0,
      barnDoors: [0, 0, 0, 0],
      procGobo: '',
      goboScale: 1.0,
      goboSpeed: 0.35,
      goboBlur: 0.2,
      goboAmount: 0.85,
    };
  }
  if (kind === 'strip') {
    return {
      id,
      label: `LED Strip ${idx + 1}`,
      kind: 'strip',
      enabled: true,
      position: [round(side * 3.1, 2), 2.1, -0.8],
      target: [0, 1.2, 0],
      intensity: 22,
      kelvin: 6200,
      gel: 'none',
      width: 0.4,
      height: 3.0,
      roll: 0,
      twoSided: false,
      softFalloff: 0.3,
      visible: 1.0,
    };
  }
  if (kind === 'disc') {
    return {
      id,
      label: `Beauty Dish ${idx + 1}`,
      kind: 'disc',
      enabled: true,
      position: [round(side * 1.4, 2), 2.8, 3.4],
      target: [0, 1.2, 0],
      intensity: 16,
      kelvin: 5400,
      gel: 'none',
      radius: 0.85,
      roll: 0,
      twoSided: false,
      softFalloff: 0.35,
      visible: 0.4,
    };
  }
  if (kind === 'tube') {
    return {
      id,
      label: `Neon Tube ${idx + 1}`,
      kind: 'tube',
      enabled: true,
      position: [round(side * 2.6, 2), 2.0, -1.5],
      target: [0, 1.2, 0],
      intensity: 24,
      kelvin: 5600,
      gel: side < 0 ? 'shocking-pink' : 'peacock-blue',
      width: 3.0,
      radius: 0.055,
      roll: 0,
      twoSided: true,
      softFalloff: 0.25,
      visible: 1.4,
    };
  }
  return {
    id,
    label: `Softbox ${idx + 1}`,
    kind: 'rect',
    enabled: true,
    position: [round(side * 2.8, 2), 3.6, 2.2],
    target: [0, 1.1, 0],
    intensity: 18,
    kelvin: 4800,
    gel: 'none',
    width: 2.2,
    height: 1.6,
    roll: 0,
    twoSided: false,
    softFalloff: 0.3,
    visible: 0.6,
  };
}

function spotFromSpec(spec: CinemaSpotSpec, idx: number, prefix: string): StageLight {
  return {
    id: `${prefix}-spot-${idx}`,
    label: spec.procGobo
      ? `Spot · ${spec.procGobo.replace(/-/g, ' ')}`
      : spec.iesProfile
        ? `Spot · ${spec.iesProfile.replace(/-/g, ' ')}`
        : `Spot ${idx + 1}`,
    kind: 'spot',
    enabled: true,
    position: [...spec.position],
    target: [...spec.target],
    intensity: spec.intensity,
    ...(spec.kelvin !== undefined ? { kelvin: spec.kelvin } : {}),
    ...(spec.gel ? { gel: spec.gel } : {}),
    ...(spec.color && !spec.kelvin && !spec.gel ? { color: [...spec.color] } : {}),
    angle: spec.angle,
    innerAngle: spec.innerAngle,
    softness: spec.softness ?? 1.4,
    shadow: spec.shadow !== false,
    iesProfile: spec.iesProfile ?? 'uniform',
    frost: spec.frost ?? 0,
    iris: spec.iris ?? 1,
    barnDoors: spec.barnDoors ? [...spec.barnDoors] : [0, 0, 0, 0],
    procGobo: spec.procGobo ?? '',
    goboScale: spec.goboScale ?? 1,
    goboSpeed: spec.goboSpeed ?? 0.35,
    goboBlur: spec.goboBlur ?? 0,
    goboAmount: spec.goboAmount ?? 0.85,
  };
}

function areaFromSpec(spec: AreaLightSpec, idx: number, prefix: string): StageLight {
  const names: Record<AreaLightSpec['kind'], string> = {
    rect: 'Softbox',
    strip: 'LED Strip',
    disc: 'Beauty Dish',
    tube: 'Neon Tube',
  };
  return {
    id: `${prefix}-area-${idx}`,
    label: `${names[spec.kind]} ${idx + 1}`,
    kind: spec.kind,
    enabled: true,
    position: [...spec.position],
    target: [...spec.target],
    intensity: spec.intensity,
    ...(spec.kelvin !== undefined ? { kelvin: spec.kelvin } : {}),
    ...(spec.gel ? { gel: spec.gel } : {}),
    ...(spec.color ? { color: [...spec.color] } : {}),
    width: spec.width ?? (spec.kind === 'strip' ? 0.4 : 2.0),
    height: spec.height ?? (spec.kind === 'strip' ? 2.8 : 1.6),
    radius: spec.radius ?? (spec.kind === 'disc' ? 0.85 : 0.055),
    roll: spec.roll ?? 0,
    twoSided: spec.twoSided ?? spec.kind === 'tube',
    softFalloff: spec.softFalloff ?? 0.3,
    visible: spec.visible ?? 0,
  };
}

/** Build a complete Stage params update for one of the 6 curated DP lighting packages. */
export function buildLightingPresetParams(rigId: LightingRigId): Record<string, unknown> {
  const rig = CINEMA_LIGHTING_RIGS[rigId];
  const stageLights: StageLight[] = [
    ...rig.lights.map((s, i) => spotFromSpec(s, i, rigId)),
    ...rig.areaLights.map((a, i) => areaFromSpec(a, i, rigId)),
  ];
  const envRaw = rig.environment ?? {};
  const stageEnv: StageEnvironmentConfig =
    envRaw.kind === 'physical-sky'
      ? {
          mode: 'physical-sky',
          sunElevationDeg: finite(envRaw.sunElevationDeg, 14, -12, 89),
          sunAzimuthDeg: finite(envRaw.sunAzimuthDeg, -35, -180, 180),
          turbidity: finite(envRaw.turbidity, 3.2, 1, 10),
          ozone: finite(envRaw.ozone, 1.4, 0, 3),
          cloudCover: finite(envRaw.cloudCover, 0.35, 0, 1),
          eclipse: finite(envRaw.eclipse, 0, 0, 1),
          intensity: finite(envRaw.intensity, 0.9, 0, 4),
        }
      : {
          mode: 'ibl',
          preset: (typeof envRaw.preset === 'string' ? envRaw.preset : 'studio-softbox') as StageIblPreset,
          intensity: finite(envRaw.intensity, 1.0, 0, 4),
          rotation: finite(envRaw.rotation, 0, -3.14, 3.14),
          ...(Array.isArray(envRaw.tint) ? { tint: readVec3(envRaw.tint, [1, 1, 1], 0, 4) } : {}),
        };
  const fogRaw = rig.fog ?? {};
  const optRaw = rig.optics ?? {};
  const stageAtmosphere: StageAtmosphereConfig = {
    fogDensity: finite(fogRaw.density, 0.015, 0, 0.25),
    fogHeightFalloff: finite(fogRaw.heightFalloff, 0.18, 0, 2),
    fogAnisotropy: finite(fogRaw.anisotropy, 0.45, -0.9, 0.9),
    fogNoise: finite(fogRaw.noise, 0.7, 0, 1),
    ...(Array.isArray(fogRaw.albedo) ? { fogAlbedo: readVec3(fogRaw.albedo, [0.92, 0.92, 0.95], 0, 1) } : {}),
    mist: finite(fogRaw.mist, 0, 0, 1),
    halation: finite(optRaw.halation, 0, 0, 1.5),
    starburst: finite(optRaw.starburst, 0, 0, 1.5),
    streak: finite(optRaw.streak, 0, 0, 1),
    denoise: finite(optRaw.denoise, 0.25, 0, 1),
  };
  return {
    stageLightingMode: 'stage' as StageLightingMode,
    stageLightingPreset: rigId,
    stageLights,
    stageLightSolo: '',
    stageEnv,
    stageAtmosphere,
    ...(typeof optRaw.exposure === 'number' ? { exposure: optRaw.exposure } : {}),
    ...(typeof optRaw.bloom === 'number' ? { bloom: optRaw.bloom } : {}),
  };
}

/** Read stage lighting mode from layer params (defaults to 'specters' on legacy stages without stageLights). */
export function stageLightingModeOf(p: Record<string, unknown> = {}): StageLightingMode {
  const m = p.stageLightingMode;
  if (m === 'stage' || m === 'blend' || m === 'specters') return m;
  return Array.isArray(p.stageLights) && p.stageLights.length > 0 ? 'stage' : 'specters';
}

/** Parse and sanitize stored StageLight records from layer params. */
export function stageLightsOf(p: Record<string, unknown> = {}): StageLight[] {
  if (!Array.isArray(p.stageLights)) return [];
  const seen = new Set<string>();
  const out: StageLight[] = [];
  for (let i = 0; i < p.stageLights.length; i++) {
    const raw = p.stageLights[i] as Partial<StageLight> | null;
    if (!raw || typeof raw !== 'object') continue;
    const kind: StageLightKind =
      raw.kind === 'rect' || raw.kind === 'strip' || raw.kind === 'disc' || raw.kind === 'tube' ? raw.kind : 'spot';
    let id = typeof raw.id === 'string' && raw.id ? raw.id : `lt-${kind}-${i}`;
    while (seen.has(id)) id += '-c';
    seen.add(id);
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.slice(0, 48) : `${kind} ${i + 1}`;
    out.push({
      id,
      label,
      kind,
      enabled: raw.enabled !== false,
      position: readVec3(raw.position, [0, 4, 3], -30, 30),
      target: readVec3(raw.target, [0, 1, 0], -30, 30),
      intensity: finite(raw.intensity, kind === 'spot' ? 1400 : 18, 0, kind === 'spot' ? 20000 : 500),
      ...(raw.kelvin !== undefined ? { kelvin: finite(raw.kelvin, 5600, 1000, 15000) } : {}),
      ...(typeof raw.gel === 'string' ? { gel: raw.gel as TheatricalGelId } : {}),
      ...(Array.isArray(raw.color) ? { color: readVec3(raw.color, [1, 1, 1], 0, 2) } : {}),
      ...(kind === 'spot'
        ? {
            angle: finite(raw.angle, 0.45, 0.04, 1.35),
            innerAngle: finite(raw.innerAngle, 0.2, 0, finite(raw.angle, 0.45, 0.04, 1.35)),
            softness: finite(raw.softness, 1.4, 0, 4),
            shadow: raw.shadow !== false,
            iesProfile: typeof raw.iesProfile === 'string' ? raw.iesProfile : 'uniform',
            frost: finite(raw.frost, 0, 0, 1),
            iris: finite(raw.iris, 1, 0.05, 1),
            barnDoors: Array.isArray(raw.barnDoors) && raw.barnDoors.length >= 4
              ? ([0, 1, 2, 3].map((k) => finite(raw.barnDoors![k], 0, 0, 0.95)) as [number, number, number, number])
              : [0, 0, 0, 0],
            procGobo: typeof raw.procGobo === 'string' ? raw.procGobo : '',
            goboScale: finite(raw.goboScale, 1, 0.2, 6),
            goboSpeed: finite(raw.goboSpeed, 0.35, -3, 3),
            goboBlur: finite(raw.goboBlur, 0, 0, 3),
            goboAmount: finite(raw.goboAmount, 0.85, 0, 1),
          }
        : {
            width: finite(raw.width, kind === 'strip' ? 0.4 : 2.0, 0.1, 16),
            height: finite(raw.height, kind === 'strip' ? 2.8 : 1.6, 0.1, 16),
            radius: finite(raw.radius, kind === 'disc' ? 0.85 : 0.055, 0.02, 6),
            roll: finite(raw.roll, 0, -180, 180),
            twoSided: raw.twoSided ?? kind === 'tube',
            softFalloff: finite(raw.softFalloff, 0.3, 0, 1),
            visible: finite(raw.visible, 0, 0, 3),
          }),
    });
  }
  return out;
}

export function stageEnvironmentOf(p: Record<string, unknown> = {}): StageEnvironmentConfig {
  const raw = (p.stageEnv && typeof p.stageEnv === 'object' ? p.stageEnv : {}) as Partial<StageEnvironmentConfig>;
  const mode: StageEnvMode = raw.mode === 'ibl' || raw.mode === 'physical-sky' ? raw.mode : 'inherit';
  return {
    mode,
    preset: (typeof raw.preset === 'string' ? raw.preset : 'studio-softbox') as StageIblPreset,
    intensity: finite(raw.intensity, 1.0, 0, 4),
    rotation: finite(raw.rotation, 0, -3.14, 3.14),
    ...(Array.isArray(raw.tint) ? { tint: readVec3(raw.tint, [1, 1, 1], 0, 4) } : {}),
    sunElevationDeg: finite(raw.sunElevationDeg, 18, -12, 89),
    sunAzimuthDeg: finite(raw.sunAzimuthDeg, -35, -180, 180),
    turbidity: finite(raw.turbidity, 2.8, 1, 10),
    ozone: finite(raw.ozone, 1.2, 0, 3),
    cloudCover: finite(raw.cloudCover, 0.25, 0, 1),
    eclipse: finite(raw.eclipse, 0, 0, 1),
    ...(raw.skydome && typeof raw.skydome === 'object' && typeof raw.skydome.mode === 'string'
      ? {
          skydome: {
            mode: raw.skydome.mode as StageSkydomeMode,
            intensity: finite(raw.skydome.intensity, 1.15, 0.05, 4),
            speed: finite(raw.skydome.speed, 1.0, -4, 4),
            rotation: finite(raw.skydome.rotation, 0, -6.28, 6.28),
            scale: finite(raw.skydome.scale, 1.0, 0.25, 4),
            ...(Array.isArray(raw.skydome.colorA) ? { colorA: readVec3(raw.skydome.colorA, [36, 245, 178], 0, 255) } : {}),
            ...(Array.isArray(raw.skydome.colorB) ? { colorB: readVec3(raw.skydome.colorB, [128, 64, 255], 0, 255) } : {}),
            ...(Array.isArray(raw.skydome.colorC) ? { colorC: readVec3(raw.skydome.colorC, [6, 12, 32], 0, 255) } : {}),
          },
        }
      : {}),
  };
}

export function stageAtmosphereOf(p: Record<string, unknown> = {}): StageAtmosphereConfig {
  const raw = (p.stageAtmosphere && typeof p.stageAtmosphere === 'object'
    ? p.stageAtmosphere
    : {}) as Partial<StageAtmosphereConfig>;
  return {
    ...(raw.fogDensity !== undefined ? { fogDensity: finite(raw.fogDensity, 0.01, 0, 0.25) } : {}),
    ...(raw.fogHeightFalloff !== undefined ? { fogHeightFalloff: finite(raw.fogHeightFalloff, 0.18, 0, 2) } : {}),
    ...(raw.fogAnisotropy !== undefined ? { fogAnisotropy: finite(raw.fogAnisotropy, 0.45, -0.9, 0.9) } : {}),
    ...(raw.fogNoise !== undefined ? { fogNoise: finite(raw.fogNoise, 0.7, 0, 1) } : {}),
    ...(Array.isArray(raw.fogAlbedo) ? { fogAlbedo: readVec3(raw.fogAlbedo, [0.92, 0.92, 0.95], 0, 1) } : {}),
    ...(raw.mist !== undefined ? { mist: finite(raw.mist, 0, 0, 1) } : {}),
    ...(raw.halation !== undefined ? { halation: finite(raw.halation, 0, 0, 1.5) } : {}),
    ...(raw.starburst !== undefined ? { starburst: finite(raw.starburst, 0, 0, 1.5) } : {}),
    ...(raw.streak !== undefined ? { streak: finite(raw.streak, 0, 0, 1) } : {}),
    ...(raw.denoise !== undefined ? { denoise: finite(raw.denoise, 0, 0, 1) } : {}),
  };
}

/** UI hex swatch for a StageLight (combines kelvin, gel, and optional custom tint). */
export function stageLightSwatch(light: StageLight): string {
  const gelInfo = light.gel && light.gel !== 'none' ? THEATRICAL_GELS.find((g) => g.id === light.gel) : undefined;
  if (gelInfo && !light.color && (!light.kelvin || Math.abs(light.kelvin - 5600) < 800)) return gelInfo.swatch;
  const lin = resolveFixtureColor({ color: light.color, kelvin: light.kelvin, gel: light.gel });
  const peak = Math.max(lin[0], lin[1], lin[2], 1e-4);
  const toByte = (x: number) => Math.round(Math.pow(clamp(x / peak, 0, 1), 1 / 2.2) * 255);
  return `#${[lin[0], lin[1], lin[2]].map((c) => toByte(c).toString(16).padStart(2, '0')).join('')}`;
}

// ── 3D Gizmo math for Stage Lights ───────────────────────────────────────

export const STAGE_LIGHT_POS_MIN = -14;
export const STAGE_LIGHT_POS_MAX = 14;

/** Derive aim angles (degrees) + aim distance from `position -> target`. */
export function lightAimFromPoints(position: Vec3, target: Vec3): { yaw: number; pitch: number; distance: number } {
  const dx = target[0] - position[0];
  const dy = target[1] - position[1];
  const dz = target[2] - position[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-4) return { yaw: 0, pitch: -20, distance: 4 };
  const horiz = Math.hypot(dx, dz);
  const yaw = (Math.atan2(dx, dz) * 180) / Math.PI;
  const pitch = (Math.atan2(dy, horiz) * 180) / Math.PI;
  return { yaw: round(yaw, 1), pitch: round(pitch, 1), distance: dist };
}

/** Compute new `target` point at `distance` from `position` given aim `yaw` & `pitch` (degrees). */
export function targetFromLightAim(position: Vec3, yawDeg: number, pitchDeg: number, distance: number): Vec3 {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (clamp(pitchDeg, -88, 88) * Math.PI) / 180;
  const d = Math.max(0.5, distance);
  const cp = Math.cos(pitch);
  return [
    round(position[0] + Math.sin(yaw) * cp * d, 3),
    round(position[1] + Math.sin(pitch) * d, 3),
    round(position[2] + Math.cos(yaw) * cp * d, 3),
  ];
}

/**
 * Convert a 3D gizmo transform delta into an updated StageLight:
 * - Move (`positionX/Y/Z`) translates the fixture position (target stays aimed at subject).
 * - Rotate (`rotationY` = yaw, `rotationX` = pitch, `rotationZ` = roll) aims the beam/panel.
 * - Scale (`scaleUniform`) scales the spot cone angle on spotlights, or physical size on area lights.
 */
export function applyLightGizmoPatch(
  light: StageLight,
  updates: {
    positionX?: number;
    positionY?: number;
    positionZ?: number;
    rotationX?: number;
    rotationY?: number;
    rotationZ?: number;
    scaleUniform?: number;
  },
): StageLight {
  const next: StageLight = {
    ...light,
    position: [...light.position],
    target: [...light.target],
  };

  if (updates.positionX !== undefined || updates.positionY !== undefined || updates.positionZ !== undefined) {
    next.position = [
      round(clamp(updates.positionX ?? next.position[0], STAGE_LIGHT_POS_MIN, STAGE_LIGHT_POS_MAX)),
      round(clamp(updates.positionY ?? next.position[1], STAGE_LIGHT_POS_MIN, STAGE_LIGHT_POS_MAX)),
      round(clamp(updates.positionZ ?? next.position[2], STAGE_LIGHT_POS_MIN, STAGE_LIGHT_POS_MAX)),
    ];
  }

  if (updates.rotationX !== undefined || updates.rotationY !== undefined) {
    const cur = lightAimFromPoints(next.position, next.target);
    const yaw = updates.rotationY ?? cur.yaw;
    const pitch = updates.rotationX ?? cur.pitch;
    next.target = targetFromLightAim(next.position, yaw, pitch, cur.distance);
  }

  if (updates.rotationZ !== undefined && next.kind !== 'spot') {
    const wrapped = ((((updates.rotationZ + 180) % 360) + 360) % 360) - 180;
    next.roll = round(wrapped, 1);
  }

  if (updates.scaleUniform !== undefined && Number.isFinite(updates.scaleUniform)) {
    if (next.kind === 'spot') {
      // Scale gizmo controls the spot cone half-angle (scale 1.0 = 0.45 rad ≈ 52° full beam).
      const prevAngle = Math.max(0.04, light.angle ?? 0.45);
      const innerRatio = clamp((light.innerAngle ?? prevAngle * 0.45) / prevAngle, 0.05, 0.95);
      const nextAngle = round(clamp(updates.scaleUniform * 0.45, 0.05, 1.35), 3);
      next.angle = nextAngle;
      next.innerAngle = round(clamp(nextAngle * innerRatio, 0.01, nextAngle * 0.95), 3);
    } else if (next.kind === 'disc') {
      next.radius = round(clamp(updates.scaleUniform * 0.85, 0.15, 5.0), 3);
    } else if (next.kind === 'tube') {
      next.width = round(clamp(updates.scaleUniform * 3.0, 0.4, 12.0), 3);
    } else {
      const ratio = clamp((light.height ?? 1.6) / Math.max(0.1, light.width ?? 2.0), 0.1, 10);
      const baseW = next.kind === 'strip' ? 0.4 : 2.0;
      const w = round(clamp(updates.scaleUniform * baseW, 0.15, 12.0), 3);
      next.width = w;
      next.height = round(clamp(w * ratio, 0.15, 12.0), 3);
    }
  }

  return next;
}

/**
 * Sweep a Stage light's aim target across the screen in camera space:
 * dragging right (`dx > 0`) ALWAYS sweeps the beam right across the viewport,
 * dragging down (`dy > 0`) ALWAYS sweeps the beam down, and dragging clockwise
 * (`rollDeltaDeg > 0`) rolls area lights clockwise — regardless of where the
 * light sits or where the Stage camera is orbited.
 */
export function aimStageLightInCameraSpace(
  startLight: StageLight,
  basis: { right: Vec3; up: Vec3; forward: Vec3 },
  delta: { rightRad?: number; downRad?: number; rollDeltaDeg?: number },
): StageLight {
  const next: StageLight = {
    ...startLight,
    position: [...startLight.position],
    target: [...startLight.target],
  };
  const dx = startLight.target[0] - startLight.position[0];
  const dy = startLight.target[1] - startLight.position[1];
  const dz = startLight.target[2] - startLight.position[2];
  const dist = Math.max(0.5, Math.hypot(dx, dy, dz));
  let ux = dx / dist;
  let uy = dy / dist;
  let uz = dz / dist;

  const rAmt = delta.rightRad ?? 0;
  const dAmt = delta.downRad ?? 0;
  if (rAmt !== 0 || dAmt !== 0) {
    ux += basis.right[0] * rAmt - basis.up[0] * dAmt;
    uy += basis.right[1] * rAmt - basis.up[1] * dAmt;
    uz += basis.right[2] * rAmt - basis.up[2] * dAmt;
    const len = Math.max(1e-5, Math.hypot(ux, uy, uz));
    next.target = [
      round(startLight.position[0] + (ux / len) * dist, 3),
      round(startLight.position[1] + (uy / len) * dist, 3),
      round(startLight.position[2] + (uz / len) * dist, 3),
    ];
  }
  if (delta.rollDeltaDeg && next.kind !== 'spot') {
    const wrapped = ((((startLight.roll ?? 0) + delta.rollDeltaDeg + 180) % 360) + 360) % 360 - 180;
    next.roll = round(wrapped, 1);
  }
  return next;
}

// ── Single Camera Mode & Curated Cinematography Camera Presets ───────────

export type StageCameraMode = 'single' | 'switcher';

export interface StageCameraPreset {
  id: string;
  label: string;
  hint: string;
  params: {
    stageCameraMode: StageCameraMode;
    stageCameraPreset: string;
    rig: 'orbit' | 'dolly' | 'look' | 'handheld';
    orbit: number;
    distance: number;
    height: number;
    lens: number;
    sensorWidth: number;
    aperture: number;
    rackFocus: boolean;
    focusDistance: number;
    rackTime: number;
    cameraRoll: number;
    cameraAngle: number;
    maxCoc: number;
    catsEye: number;
    shutter: number;
    dispersion: number;
    vignette: number;
    streak: number;
    halation: number;
    starburst: number;
    bloom: number;
    exposure: number;
    cinematic: boolean;
    grain: number;
    tone: 'punchy' | 'base' | 'soft';
    handheld?: number;
    dollyPeriod?: number;
  };
}

export const STAGE_SENSOR_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 16, label: 'Super 16 (16mm)' },
  { value: 24, label: 'APS-C / Super 35 (24mm)' },
  { value: 36, label: 'Full Frame (36mm)' },
  { value: 54, label: 'Medium Format (54mm)' },
  { value: 65, label: 'IMAX 70mm (65mm)' },
];

export const STAGE_CAMERA_PRESETS: readonly StageCameraPreset[] = [
  {
    id: 'hero-establishing',
    label: 'Hero Establishing',
    hint: '35mm Full Frame balanced hero shot with subtle optical depth',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'hero-establishing', rig: 'orbit',
      orbit: 0.25, distance: 7.5, height: 1.1, lens: 35, sensorWidth: 36, aperture: 4.0,
      rackFocus: true, focusDistance: 7.5, rackTime: 0.6, cameraRoll: 0, cameraAngle: 0,
      maxCoc: 16, catsEye: 0.1, shutter: 0, dispersion: 0.002, vignette: 0.25,
      streak: 0, halation: 0.1, starburst: 0, bloom: 0.04, exposure: 1.0,
      cinematic: true, grain: 0.08, tone: 'punchy',
    },
  },
  {
    id: 'anamorphic-cinemascope',
    label: 'Anamorphic Scope',
    hint: '40mm 65mm sensor, f/1.8, horizontal flare streak, cat-eye bokeh & warm halation',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'anamorphic-cinemascope', rig: 'orbit',
      orbit: 0.18, distance: 6.6, height: 0.9, lens: 40, sensorWidth: 65, aperture: 1.8,
      rackFocus: false, focusDistance: 6.6, rackTime: 0.85, cameraRoll: 0, cameraAngle: 0,
      maxCoc: 28, catsEye: 0.65, shutter: 0.25, dispersion: 0.008, vignette: 0.45,
      streak: 0.34, halation: 0.36, starburst: 0.12, bloom: 0.08, exposure: 1.02,
      cinematic: true, grain: 0.2, tone: 'punchy',
    },
  },
  {
    id: 'vintage-35mm',
    label: 'Vintage 35mm Film',
    hint: '50mm f/1.4 soft film glow, warm halation, corner bokeh & 35mm grain',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'vintage-35mm', rig: 'orbit',
      orbit: -0.22, distance: 6.8, height: 1.0, lens: 50, sensorWidth: 36, aperture: 1.4,
      rackFocus: false, focusDistance: 6.8, rackTime: 0.9, cameraRoll: 0, cameraAngle: 0,
      maxCoc: 30, catsEye: 0.55, shutter: 0.35, dispersion: 0.007, vignette: 0.62,
      streak: 0.08, halation: 0.62, starburst: 0.0, bloom: 0.09, exposure: 1.04,
      cinematic: true, grain: 0.38, tone: 'soft',
    },
  },
  {
    id: 'imax-monument',
    label: 'IMAX 70mm Low',
    hint: '28mm 65mm large-format low angle looking up with crisp depth',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'imax-monument', rig: 'orbit',
      orbit: -0.35, distance: 6.2, height: -0.55, lens: 28, sensorWidth: 65, aperture: 2.2,
      rackFocus: true, focusDistance: 6.2, rackTime: 0.7, cameraRoll: 0, cameraAngle: 0,
      maxCoc: 24, catsEye: 0.2, shutter: 0.15, dispersion: 0.003, vignette: 0.32,
      streak: 0.1, halation: 0.2, starburst: 0.18, bloom: 0.06, exposure: 1.02,
      cinematic: true, grain: 0.1, tone: 'punchy',
    },
  },
  {
    id: 'telephoto-macro',
    label: 'Telephoto Bokeh',
    hint: '85mm Medium Format f/1.2 ultra-shallow manual focus with creamy bokeh',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'telephoto-macro', rig: 'orbit',
      orbit: 0.15, distance: 9.2, height: 0.85, lens: 85, sensorWidth: 54, aperture: 1.2,
      rackFocus: false, focusDistance: 9.2, rackTime: 0.85, cameraRoll: 0, cameraAngle: 0,
      maxCoc: 36, catsEye: 0.48, shutter: 0, dispersion: 0.004, vignette: 0.38,
      streak: 0.06, halation: 0.22, starburst: 0.0, bloom: 0.06, exposure: 1.0,
      cinematic: true, grain: 0.12, tone: 'base',
    },
  },
  {
    id: 'dutch-drama',
    label: 'Dutch Tilt Noir',
    hint: '32mm f/2.0 canted horizon with dramatic vignette & halation',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'dutch-drama', rig: 'orbit',
      orbit: 0.55, distance: 6.8, height: 0.65, lens: 32, sensorWidth: 36, aperture: 2.0,
      rackFocus: true, focusDistance: 6.8, rackTime: 0.65, cameraRoll: -12, cameraAngle: 0,
      maxCoc: 22, catsEye: 0.35, shutter: 0.2, dispersion: 0.005, vignette: 0.78,
      streak: 0.14, halation: 0.42, starburst: 0.12, bloom: 0.07, exposure: 0.98,
      cinematic: true, grain: 0.28, tone: 'punchy',
    },
  },
  {
    id: 'overhead-crane',
    label: 'Overhead Crane',
    hint: '28mm elevated architectural vista',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'overhead-crane', rig: 'orbit',
      orbit: 0.0, distance: 7.0, height: 4.4, lens: 28, sensorWidth: 36, aperture: 4.0,
      rackFocus: true, focusDistance: 7.0, rackTime: 0.5, cameraRoll: 0, cameraAngle: 0,
      maxCoc: 14, catsEye: 0, shutter: 0, dispersion: 0.001, vignette: 0.2,
      streak: 0, halation: 0.1, starburst: 0, bloom: 0.04, exposure: 1.0,
      cinematic: true, grain: 0.06, tone: 'base',
    },
  },
  {
    id: 'cinema-dolly',
    label: 'Slow Cinema Dolly',
    hint: '45mm f/2.0 sweeping loop-safe orbital crane with motion blur',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'cinema-dolly', rig: 'dolly',
      orbit: 0.2, distance: 7.2, height: 1.0, lens: 45, sensorWidth: 36, aperture: 2.0,
      rackFocus: true, focusDistance: 7.2, rackTime: 0.8, cameraRoll: 0, cameraAngle: 0,
      maxCoc: 22, catsEye: 0.3, shutter: 0.28, dispersion: 0.003, vignette: 0.3,
      streak: 0.12, halation: 0.24, starburst: 0.08, bloom: 0.06, exposure: 1.0,
      cinematic: true, grain: 0.14, tone: 'punchy', dollyPeriod: 28,
    },
  },
  {
    id: 'handheld-super16',
    label: 'Handheld Super 16',
    hint: '28mm Super16 organic loop-safe handheld sway, film grain & halation',
    params: {
      stageCameraMode: 'single', stageCameraPreset: 'handheld-super16', rig: 'handheld',
      orbit: -0.2, distance: 6.0, height: 0.9, lens: 28, sensorWidth: 16, aperture: 1.8,
      rackFocus: false, focusDistance: 6.0, rackTime: 0.75, cameraRoll: 0, cameraAngle: 0,
      maxCoc: 18, catsEye: 0.35, shutter: 0.35, dispersion: 0.006, vignette: 0.52,
      streak: 0.06, halation: 0.45, starburst: 0, bloom: 0.07, exposure: 1.02,
      cinematic: true, grain: 0.52, tone: 'soft', handheld: 0.45,
    },
  },
];

/** Euclidean distance (m) from a camera position to a Stage object's center `[x, y + 1, z]`. */
export function focusDistanceToStageObject(camPos: Vec3, objectPosition: Vec3): number {
  const dx = objectPosition[0] - camPos[0];
  const dy = objectPosition[1] + 1 - camPos[1];
  const dz = objectPosition[2] - camPos[2];
  return round(clamp(Math.hypot(dx, dy, dz), 0.4, 30), 2);
}

export function stageCameraModeOf(p: Record<string, unknown> = {}): StageCameraMode {
  return p.stageCameraMode === 'switcher' ? 'switcher' : 'single';
}

const CAMERA_OWNED_GROUPS = new Set(['camera', 'lens', 'framing', 'view', 'optics']);
const CAMERA_OWNED_KEYS = new Set([
  'orbit', 'distance', 'height', 'lens', 'aperture', 'fov', 'exposure', 'bloom',
  'vignette', 'cinematic', 'grain', 'tone', 'racktime', 'rackfocus', 'renderscale',
  'taa', 'reflections', 'handheld', 'dollyperiod', 'camerax', 'cameray', 'cameraz',
  'cameraroll', 'cameraangle', 'cameraorbit', 'cameradistance', 'cameraheight',
]);

const LIGHT_OWNED_GROUPS = new Set(['lighting', 'light', 'lights', 'beacon', 'pendulum', 'environment', 'sky', 'atmosphere']);
const LIGHT_OWNED_KEYS = new Set([
  'spotcolor', 'cone', 'reach', 'lamp', 'lampx', 'lampy', 'lampz', 'haze', 'smoke',
  'caustics', 'causticstrength', 'kelvin', 'gel',
]);

/** True when a Specter param is overridden by the Stage's single shared camera/optics. */
export function isStageOverriddenCameraParam(c: { key: string; group?: string }): boolean {
  const g = String(c.group ?? '').trim().toLowerCase();
  if (CAMERA_OWNED_GROUPS.has(g)) return true;
  const k = c.key.trim().toLowerCase();
  return CAMERA_OWNED_KEYS.has(k) || k.startsWith('camera');
}

/** True when a Specter param is overridden by Stage Rig lighting mode. */
export function isStageOverriddenLightParam(c: { key: string; group?: string }): boolean {
  const g = String(c.group ?? '').trim().toLowerCase();
  if (LIGHT_OWNED_GROUPS.has(g)) return true;
  const k = c.key.trim().toLowerCase();
  return LIGHT_OWNED_KEYS.has(k) || k.startsWith('gobo') || k.startsWith('lamp');
}

/** Read a StageLight as the gizmo's uniform transform representation. */
export function stageLightAsGizmoTransform(light: StageLight): {
  positionX: number;
  positionY: number;
  positionZ: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  scaleUniform: number;
} {
  const aim = lightAimFromPoints(light.position, light.target);
  let scaleUniform = 1;
  if (light.kind === 'spot') scaleUniform = round((light.angle ?? 0.45) / 0.45, 3);
  else if (light.kind === 'disc') scaleUniform = round((light.radius ?? 0.85) / 0.85, 3);
  else if (light.kind === 'tube') scaleUniform = round((light.width ?? 3.0) / 3.0, 3);
  else scaleUniform = round((light.width ?? (light.kind === 'strip' ? 0.4 : 2.0)) / (light.kind === 'strip' ? 0.4 : 2.0), 3);

  return {
    positionX: light.position[0],
    positionY: light.position[1],
    positionZ: light.position[2],
    rotationX: aim.pitch,
    rotationY: aim.yaw,
    rotationZ: light.roll ?? 0,
    scaleUniform: Math.max(0.05, scaleUniform),
  };
}
