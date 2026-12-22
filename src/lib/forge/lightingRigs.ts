/**
 * Six Curated Cinematography Lighting Rig Presets (`lightingRigs.ts`).
 *
 * Each preset combines LTC Area Lights (softboxes, strips, beauty dishes, neon
 * tubes), IES-shaped Spotlights with barn doors/gobos, Physical Sky or IBL room,
 * volumetric haze, and film halation into a one-click Director of Photography rig.
 */
import { resolveFixtureColor, type TheatricalGelId } from './colorScience';

export type LightingRigId =
  | 'caravaggio-chiaroscuro'
  | 'blade-runner-neon-rain'
  | 'fashion-softbox-studio'
  | 'cathedral-clerestory'
  | 'bioluminescent-abyss'
  | 'arena-truss-rig';

export interface AreaLightSpec {
  kind: 'rect' | 'strip' | 'disc' | 'tube';
  position: [number, number, number];
  target: [number, number, number];
  width?: number;
  height?: number;
  radius?: number;
  kelvin?: number;
  gel?: TheatricalGelId;
  color?: [number, number, number];
  intensity: number;
  twoSided?: boolean;
  softFalloff?: number;
  visible?: number;
  roll?: number;
}

export interface CinemaSpotSpec {
  position: [number, number, number];
  target: [number, number, number];
  kelvin?: number;
  gel?: TheatricalGelId;
  color?: [number, number, number];
  intensity: number;
  angle: number;
  innerAngle: number;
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
}

export interface CinemaLightingRig {
  id: LightingRigId;
  label: string;
  mood: string;
  lights: CinemaSpotSpec[];
  areaLights: AreaLightSpec[];
  environment: Record<string, unknown>;
  fog: Record<string, unknown>;
  optics: Record<string, unknown>;
}

export const CINEMA_LIGHTING_RIGS: Record<LightingRigId, CinemaLightingRig> = {
  'caravaggio-chiaroscuro': {
    id: 'caravaggio-chiaroscuro',
    label: 'Caravaggio Chiaroscuro',
    mood: 'High-contrast Baroque key through barn-doored tungsten leko & warm velvet scrim',
    lights: [
      {
        position: [-4.2, 5.4, 2.8],
        target: [0, 1.15, 0],
        color: resolveFixtureColor({ kelvin: 2900, gel: 'bastard-amber' }),
        intensity: 1950,
        angle: 0.38,
        innerAngle: 0.16,
        softness: 1.6,
        shadow: true,
        iesProfile: 'leko',
        barnDoors: [0.18, 0.12, 0.2, 0.08],
        frost: 0.15,
      },
      {
        position: [4.6, 3.2, -3.5],
        target: [0, 1.1, 0],
        color: resolveFixtureColor({ kelvin: 7500, gel: 'moonlight-blue' }),
        intensity: 420,
        angle: 0.45,
        innerAngle: 0.2,
        softness: 2.2,
        shadow: false,
        iesProfile: 'soft-flood',
      },
    ],
    areaLights: [
      {
        kind: 'rect',
        position: [-2.8, 3.1, 2.4],
        target: [0, 1.1, 0],
        width: 1.8,
        height: 2.2,
        kelvin: 3000,
        gel: 'warm-straw',
        intensity: 14,
        softFalloff: 0.35,
      },
    ],
    environment: { preset: 'void', intensity: 0.35 },
    fog: { density: 0.022, heightFalloff: 0.22, anisotropy: 0.55, noise: 0.7, albedo: [0.95, 0.85, 0.72] },
    optics: { halation: 0.38, starburst: 0.0, bloom: 0.05, exposure: 1.05 },
  },

  'blade-runner-neon-rain': {
    id: 'blade-runner-neon-rain',
    label: 'Blade Runner Neon Rain',
    mood: 'Wet neon tubes, rain-window projected gobo, sodium-vapor street bounce & crimson film halation',
    lights: [
      {
        position: [-3.5, 5.2, 3.2],
        target: [0, 1.0, 0],
        color: resolveFixtureColor({ kelvin: 3200, gel: 'sodium-vapor' }),
        intensity: 1550,
        angle: 0.52,
        innerAngle: 0.25,
        softness: 1.2,
        shadow: true,
        iesProfile: 'wall-washer',
        procGobo: 'rain-window',
        goboScale: 1.1,
        goboSpeed: 0.55,
        goboBlur: 0.4,
        goboAmount: 0.9,
      },
      {
        position: [4.2, 4.0, -2.6],
        target: [0, 1.2, 0],
        color: resolveFixtureColor({ gel: 'cyan-frost' }),
        intensity: 1300,
        angle: 0.48,
        innerAngle: 0.18,
        softness: 1.0,
        shadow: true,
        iesProfile: 'narrow-blade',
        procGobo: 'venetian-blinds',
        goboScale: 1.2,
        goboSpeed: 0.25,
        goboAmount: 0.85,
      },
    ],
    areaLights: [
      {
        kind: 'tube',
        position: [-2.6, 2.2, -1.8],
        target: [0, 1.2, 0],
        width: 3.4,
        radius: 0.05,
        gel: 'shocking-pink',
        intensity: 26,
        twoSided: true,
        visible: 1.4,
      },
      {
        kind: 'tube',
        position: [2.8, 1.8, -1.4],
        target: [0, 1.2, 0],
        width: 3.2,
        radius: 0.05,
        gel: 'peacock-blue',
        intensity: 24,
        twoSided: true,
        visible: 1.4,
      },
    ],
    environment: { preset: 'neon-corridor', intensity: 0.85 },
    fog: { density: 0.042, heightFalloff: 0.14, anisotropy: 0.68, noise: 0.85, albedo: [0.75, 0.88, 1.0], mist: 0.35 },
    optics: { halation: 0.62, starburst: 0.28, bloom: 0.12, streak: 0.14, exposure: 1.0 },
  },

  'fashion-softbox-studio': {
    id: 'fashion-softbox-studio',
    label: 'Fashion Softbox Studio',
    mood: 'Overhead butterfly scrim, dual vertical edge strips & crisp beauty dish fill',
    lights: [
      {
        position: [0.4, 5.8, 4.2],
        target: [0, 1.2, 0],
        color: resolveFixtureColor({ kelvin: 5600 }),
        intensity: 1200,
        angle: 0.62,
        innerAngle: 0.32,
        softness: 2.0,
        shadow: true,
        iesProfile: 'ring-light',
        frost: 0.45,
      },
    ],
    areaLights: [
      {
        kind: 'rect',
        position: [0, 4.6, 0.4],
        target: [0, 0.8, 0],
        width: 3.6,
        height: 2.6,
        kelvin: 5600,
        intensity: 22,
        visible: 0.8,
      },
      {
        kind: 'strip',
        position: [-3.2, 2.0, -0.8],
        target: [0, 1.2, 0],
        width: 0.45,
        height: 3.0,
        kelvin: 6800,
        intensity: 20,
        visible: 1.0,
      },
      {
        kind: 'strip',
        position: [3.2, 2.0, -0.8],
        target: [0, 1.2, 0],
        width: 0.45,
        height: 3.0,
        kelvin: 4200,
        gel: 'warm-straw',
        intensity: 18,
        visible: 1.0,
      },
      {
        kind: 'disc',
        position: [0.8, 2.3, 3.6],
        target: [0, 1.3, 0],
        radius: 0.75,
        kelvin: 5400,
        intensity: 12,
        visible: 0.0,
      },
    ],
    environment: { preset: 'studio-softbox', intensity: 1.0 },
    fog: { density: 0.004, heightFalloff: 0.2, anisotropy: 0.35, noise: 0.3 },
    optics: { halation: 0.12, starburst: 0.0, bloom: 0.04, exposure: 1.02 },
  },

  'cathedral-clerestory': {
    id: 'cathedral-clerestory',
    label: 'Cathedral Clerestory',
    mood: 'Golden-hour physical sky shafts through stained-glass rose gobo & vaulted volumetric haze',
    lights: [
      {
        position: [-5.4, 7.6, -2.4],
        target: [0.2, 0.9, 0.2],
        color: resolveFixtureColor({ kelvin: 3800, gel: 'bastard-amber' }),
        intensity: 2600,
        angle: 0.44,
        innerAngle: 0.18,
        softness: 1.4,
        shadow: true,
        iesProfile: 'cathedral',
        procGobo: 'cathedral-rose',
        goboScale: 1.0,
        goboSpeed: 0.12,
        goboBlur: 0.35,
        goboAmount: 0.95,
      },
      {
        position: [5.0, 6.2, 2.0],
        target: [0, 1.0, 0],
        color: resolveFixtureColor({ kelvin: 8200, gel: 'moonlight-blue' }),
        intensity: 900,
        angle: 0.5,
        innerAngle: 0.25,
        softness: 1.8,
        shadow: true,
        iesProfile: 'arch-scallop',
        procGobo: 'arch-colonnade',
        goboScale: 1.0,
        goboSpeed: 0.08,
        goboAmount: 0.7,
      },
    ],
    areaLights: [
      {
        kind: 'rect',
        position: [0, 6.5, 0],
        target: [0, 0, 0],
        width: 4.0,
        height: 4.0,
        kelvin: 6500,
        intensity: 8,
        softFalloff: 0.5,
      },
    ],
    environment: {
      kind: 'physical-sky',
      sunElevationDeg: 14,
      sunAzimuthDeg: -35,
      turbidity: 3.2,
      ozone: 1.4,
      cloudCover: 0.35,
      intensity: 0.9,
    },
    fog: { density: 0.036, heightFalloff: 0.1, anisotropy: 0.72, noise: 0.65, albedo: [1.0, 0.92, 0.82] },
    optics: { halation: 0.28, starburst: 0.18, bloom: 0.08, exposure: 1.0 },
  },

  'bioluminescent-abyss': {
    id: 'bioluminescent-abyss',
    label: 'Bioluminescent Abyss',
    mood: 'Deep-sea water-caustic overhead shimmer, cyan-violet glow tubes & pelagic depth haze',
    lights: [
      {
        position: [0.0, 7.2, 0.6],
        target: [0, 0.6, 0],
        color: resolveFixtureColor({ gel: 'peacock-blue' }),
        intensity: 2100,
        angle: 0.65,
        innerAngle: 0.3,
        softness: 1.8,
        shadow: true,
        iesProfile: 'soft-flood',
        procGobo: 'water-caustics',
        goboScale: 1.25,
        goboSpeed: 0.45,
        goboBlur: 0.2,
        goboAmount: 1.0,
      },
      {
        position: [-3.8, 2.2, -3.4],
        target: [0, 1.2, 0],
        color: resolveFixtureColor({ gel: 'congo-blue' }),
        intensity: 1100,
        angle: 0.55,
        innerAngle: 0.25,
        softness: 2.0,
        shadow: false,
        iesProfile: 'stage-wash',
      },
    ],
    areaLights: [
      {
        kind: 'disc',
        position: [0, -0.4, 0],
        target: [0, 3.0, 0],
        radius: 1.8,
        gel: 'cyan-frost',
        intensity: 14,
        twoSided: true,
        softFalloff: 0.45,
      },
      {
        kind: 'tube',
        position: [3.2, 2.5, 1.6],
        target: [0, 1.0, 0],
        width: 2.2,
        radius: 0.06,
        gel: 'deep-lavender',
        intensity: 16,
        twoSided: true,
      },
    ],
    environment: { preset: 'void', intensity: 0.6, tint: [0.12, 0.45, 0.85] },
    fog: { density: 0.048, heightFalloff: 0.06, anisotropy: 0.62, noise: 0.9, albedo: [0.22, 0.72, 0.95] },
    optics: { halation: 0.32, starburst: 0.15, bloom: 0.14, exposure: 1.08 },
  },

  'arena-truss-rig': {
    id: 'arena-truss-rig',
    label: 'Arena Truss Rig',
    mood: 'Concert truss pinspots, rotating prism fan & laser grid gobos cutting thick concert haze',
    lights: [
      {
        position: [-4.5, 6.8, -2.5],
        target: [0, 1.0, 0],
        color: resolveFixtureColor({ gel: 'shocking-pink' }),
        intensity: 2800,
        angle: 0.24,
        innerAngle: 0.09,
        softness: 0.8,
        shadow: true,
        iesProfile: 'pinspot',
        procGobo: 'laser-grid',
        goboScale: 1.0,
        goboSpeed: 0.5,
        goboAmount: 0.9,
      },
      {
        position: [4.5, 6.8, -2.5],
        target: [0, 1.0, 0],
        color: resolveFixtureColor({ gel: 'cyan-frost' }),
        intensity: 2800,
        angle: 0.24,
        innerAngle: 0.09,
        softness: 0.8,
        shadow: true,
        iesProfile: 'pinspot',
        procGobo: 'prism-fan',
        goboScale: 1.0,
        goboSpeed: 0.4,
        goboAmount: 0.95,
      },
      {
        position: [0, 7.2, 3.8],
        target: [0, 1.2, 0],
        color: resolveFixtureColor({ kelvin: 5800 }),
        intensity: 2200,
        angle: 0.34,
        innerAngle: 0.14,
        softness: 1.0,
        shadow: true,
        iesProfile: 'ellipsoidal',
        iris: 0.85,
      },
    ],
    areaLights: [
      {
        kind: 'strip',
        position: [0, 5.8, -3.6],
        target: [0, 1.2, 0],
        width: 6.4,
        height: 0.25,
        kelvin: 4800,
        gel: 'warm-straw',
        intensity: 34,
        visible: 1.8,
      },
    ],
    environment: { preset: 'stage-rig', intensity: 1.0 },
    fog: { density: 0.045, heightFalloff: 0.12, anisotropy: 0.78, noise: 0.8, albedo: [0.9, 0.92, 1.0] },
    optics: { halation: 0.42, starburst: 0.48, bloom: 0.14, streak: 0.18, exposure: 1.0 },
  },
};

export const LIGHTING_RIG_OPTIONS = Object.values(CINEMA_LIGHTING_RIGS).map((rig) => ({
  value: rig.id,
  label: rig.label,
}));

export function getLightingRig(id: string | undefined): CinemaLightingRig | undefined {
  if (!id) return undefined;
  return CINEMA_LIGHTING_RIGS[id as LightingRigId];
}
