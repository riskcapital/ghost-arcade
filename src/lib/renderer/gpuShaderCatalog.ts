import { inkDefs } from '../forge/ink';
import { INK_IDS } from '../forge/inkIds';
import { reelDefs } from '../forge/particleReel';
import { REEL_IDS } from '../forge/particleForms';
import { choreographDefs } from '../forge/choreograph';
import { CHOREO_IDS } from '../forge/choreographIds';
import { orreryDef } from '$lib/forge/chronoOrrery';
import { opticalLensDef } from '$lib/forge/opticalLens';
import { eternalBloomDef } from '$lib/forge/eternalBloom';
import { lumenFloraDef } from '$lib/forge/lumenFlora';
import { floraDef } from '$lib/forge/obsidianFlora';
import { tectonicDef } from '$lib/forge/fractureEngine';
import { loomDef } from '$lib/forge/cathedralLoom';
import { millDef } from '$lib/forge/moltingMill';
import { mercurialDef } from '$lib/forge/mercurial';
import { stageDef } from '$lib/forge/apparitionStage';
import { getApparitionDef, isApparitionShaderId } from '$lib/apparition/registry';
/**
 * gpuShaderCatalog — registry of WebGPU shaders available inside
 * a gpu layer. Each entry is metadata + factory + param schema.
 * The panel renders the shader-picker dropdown from this catalog;
 * the runner uses `create` to instantiate.
 *
 * Adding a new shader is a one-stop edit:
 *   1. Implement GpuShaderImpl in src/lib/renderer/shaders/your.ts
 *   2. Export an entry below with a unique `id`, label, schema
 *   3. Done — UI + lifecycle are handled by the runner.
 */

import type { GpuShaderDef, GpuShaderQualityApplyResult, GpuShaderQualityContext, GpuShaderQualityTierBudget, ParamControl } from './gpuShaderTypes';
import { deriveDefaults } from './gpuShaderTypes';
import { forgeMatterParamSchema } from '$lib/forge/forgeMatter';
import { forgeSculptureParamSchema, SCULPTURE_LOOKS } from '$lib/forge/forgeSculpture';
import { forgeRoomParamSchema, ROOM_LOOKS } from '$lib/forge/forgeRoom';
import { GHOST_GPU_QUALITY_PROFILES, type GhostGpuQualityTier } from './gpuCaps';
import { WebGPUPlanet, prewarmWebGPUPlanet } from './shaders/webgpuPlanet';
import { planetControls, planetDefaults, PLANET_LOOKS } from '$lib/forge/planetScene';
import { volumetricNodesControls, volumetricNodesDefaults, VOLUMETRIC_NODES_LOOKS, randomVolumetricNodes } from '$lib/forge/volumetricNodesScene';
import {
  particleFieldControls, particleFieldDefaults, gravityWellsDefaults, PARTICLE_FIELD_LOOKS, GRAVITY_WELLS_LOOKS, randomParticleField, randomGravityWells,
} from '$lib/forge/particleFieldScene';
import { WebGPUPixelParticlesShader, pixelParticlesParamSchema, pixelParticlesParamDefaults } from './shaders/webgpuPixelParticlesShader';
import { WebGPUFlythroughShader } from './shaders/webgpuFlythroughShader';
import { flythroughControls, flythroughDefaults, FLYTHROUGH_LOOKS, randomFlythrough } from '$lib/forge/flythroughScene';
import { WebGPUPointCloudFXShader, pointCloudFXParamSchema, pointCloudFXParamDefaults } from './shaders/webgpuPointCloudFXShader';
import { WebGPUParticleFieldShader, particleFieldParamDefaults } from './shaders/webgpuParticleFieldShader';
import { WebGPUVolumetricSpheresShader } from './shaders/webgpuVolumetricSpheresShader';
import { WebGPUInkCloudShader } from './shaders/webgpuInkCloudShader';
import { inkCloudControls, inkCloudDefaults, INK_CLOUD_LOOKS, randomInkCloud } from '$lib/forge/inkCloudScene';
// Fluid Smoke removed from catalog — overlapped with Ink Cloud.
// The shader file remains on disk for now as dead code; can clean up
// later if we're sure we won't bring it back.
import { WebGPU3DSmokeShader } from './shaders/webgpu3DSmokeShader';
import { smoke3dControls, smoke3dDefaults, SMOKE_3D_LOOKS, randomSmoke3d } from '$lib/forge/smoke3dScene';
import {
  WebGPUSmokeRidersShader,
  smokeRidersParamSchema,
  smokeRidersParamDefaults,
  smokeRidersQualityResolution,
  type SmokeRidersQualityLevel,
} from './shaders/webgpuSmokeRidersShader';
import { WebGPUFluidRidersShader, fluidRidersParamSchema, fluidRidersParamDefaults } from './shaders/webgpuFluidRidersShader';
import { WebGPUWarpLoom, warpLoomParamSchema, warpLoomParamDefaults } from './shaders/webgpuWarpLoom';
import { APPARITION_CATEGORY, isUpgradedSpecterId } from '$lib/forge/apparition';

const PLANET_DEF: GpuShaderDef = {
  id: 'planet',
  label: 'Planet',
  description: 'A ray-traced world: Earth, Mars, the gas giants, an ember world or an ice moon. Real air with sunsets and a glowing limb, weather with storm spirals and cloud shadows, ocean glint, city lights, aurorae, rings, moons and a nebula sky, all moving with the music.',
  // A Specter on Apparition 3D layers (forge/apparition.ts UPGRADED_SPECTER_IDS).
  category: APPARITION_CATEGORY,
  // Drawn by Apparition's planet producer (forge/planetScene.ts); the old
  // single-pass shader stays as the browser fallback and reads the same keys.
  paramSchema: planetControls,
  defaultParams: planetDefaults,
  looks: PLANET_LOOKS,
  exactLoop: true,
  needsSource: false,
  create: (device, presentFormat) => new WebGPUPlanet(device, presentFormat),
  prewarm: prewarmWebGPUPlanet,
};

const PIXEL_PARTICLES_DEF: GpuShaderDef = {
  id: 'pixel-particles',
  label: 'Pixel Particles',
  description: 'Source image/video point-cloud shader. Pulls depth from luminance, inverse luma, edges, or saturation while keeping each particle color pinned to its source pixel. Smooth drift, orbit, ripple, swarm, and breathing motion styles make photo/video clouds move cleanly without losing the picture.',
  category: 'Source-driven',
  paramSchema: pixelParticlesParamSchema,
  defaultParams: pixelParticlesParamDefaults,
  needsSource: true,
  create: (device, presentFormat) => new WebGPUPixelParticlesShader(device, presentFormat),
};

// Flythrough — endless point-cloud tunnel of the source. Camera flies
// forward through N replicated slabs continuously; particles inside
// each slab swirl under a curl-noise velocity field. Optional worm-
// stroke topology (quads extruded along velocity) for the volumetric
// brush-stroke look.
const FLYTHROUGH_DEF: GpuShaderDef = {
  id: 'flythrough',
  label: 'Flythrough',
  description: 'An endless lit tunnel through your picture or video: its pixels become grains with real depth, stacked into slabs that fly past the lens and wrap, with slabs of glowing haze between them and a key light whose beam crosses the tunnel. Strokes trail into the depth like motion lines; points can be soft or lit. Swirling flow, music surges and Perfect Loop.',
  // A Specter on Apparition 3D layers (forge/apparition.ts UPGRADED_SPECTER_IDS),
  // drawn by the engine's particle field in picture mode with a tunnel
  // (forge/flythroughScene.ts); the old WebGPU instrument stays as the
  // browser fallback and reads the same keys.
  category: APPARITION_CATEGORY,
  paramSchema: flythroughControls,
  defaultParams: flythroughDefaults,
  looks: FLYTHROUGH_LOOKS,
  random: randomFlythrough,
  exactLoop: true,
  needsSource: true,
  create: (device, presentFormat) => new WebGPUFlythroughShader(device, presentFormat),
};

// Point Cloud FX — load a .ply or .splat into a living
// instrument. Bass-triggered radial burst, curl-noise wind,
// treble shimmer, a moving "proximity wave" sphere that pushes points
// outward, dissolve radius, hue/sat/brightness, three topologies
// (points / billboards / worm strokes). Source = file picker; the
// runner detects .ply/.splat by extension and dispatches into a
// dedicated ArrayBuffer path instead of the image/video texture path.
const POINTCLOUD_FX_DEF: GpuShaderDef = {
  id: 'point-cloud-fx',
  label: 'Point Cloud FX',
  description: 'Drop a .ply or .splat. Audio-reactive bass bursts, curl-noise wind, orbiting proximity waves, dissolve, hue cycling, and named gesture filters: drift, swarm, scan slice, contours, signal rift, prism split, and fog veil. Worm-stroke topology gives the volumetric brush look as the cloud breathes.',
  category: 'Source-driven',
  paramSchema: pointCloudFXParamSchema,
  defaultParams: pointCloudFXParamDefaults,
  needsSource: true,
  create: (device, presentFormat) => new WebGPUPointCloudFXShader(device, presentFormat),
};

// Particle Field — the everything-bagel particle shader. Six visible
// behavior modes (galaxy / atomic / swarm / lattice / field / gravity),
// five topologies (points / glow / streaks / sphere / soft spheres),
// GPU-side nearest-neighbor edge generation with two-color local +
// bridge connections, depth-fog atmosphere, directional lighting, full
// color palette/mapping system. The user-facing "wow" shader.
const PARTICLE_FIELD_DEF: GpuShaderDef = {
  id: 'particle-field',
  label: 'Particle Field',
  description: 'A particle universe of lit dust in a real room: galaxy arms, atomic shells, flocking swarms, crystal lattices, drifting currents or gravity wells. A shadowed spot cuts beams through the haze, the dust shadows itself and glows, mist lies on a reflective floor, connections glow in their own colors with pulses chasing round, and the lens focuses, blooms and streaks.',
  // A Specter on Apparition 3D layers (forge/apparition.ts UPGRADED_SPECTER_IDS),
  // drawn by the engine's particle field (forge/particleFieldScene.ts); the old
  // WebGPU instrument stays as the browser fallback and reads the same keys.
  category: APPARITION_CATEGORY,
  paramSchema: particleFieldControls,
  defaultParams: particleFieldDefaults,
  looks: PARTICLE_FIELD_LOOKS,
  random: randomParticleField,
  exactLoop: true,
  // Keep this true so older saved projects that still have mode=media
  // and a source continue to render, even though media is no longer a
  // visible picker option.
  needsSource: true,
  create: (device, presentFormat) => new WebGPUParticleFieldShader(device, presentFormat),
  // `maxParams` is the ceiling an authored project may reach at this tier;
  // `tierParams` is where the tier parks a knob the operator never touched
  // (default particleCount 80k, partnerCount 12). Balanced's target is the
  // shader default exactly, so the out-of-the-box cost does not move.
  qualityBudgets: {
    low: {
      maxParams: { particleCount: 100000, partnerCount: 8 },
      scaleMaxParams: ['particleCount', 'partnerCount'],
      tierParams: { particleCount: 60000, partnerCount: 8 },
    },
    balanced: {
      maxParams: { particleCount: 250000, partnerCount: 12 },
      scaleMaxParams: ['particleCount', 'partnerCount'],
      tierParams: { particleCount: 80000, partnerCount: 12 },
    },
    high: {
      maxParams: { particleCount: 500000, partnerCount: 16 },
      scaleMaxParams: ['particleCount', 'partnerCount'],
      tierParams: { particleCount: 180000, partnerCount: 16 },
    },
    ultra: {
      maxParams: { particleCount: 500000, partnerCount: 24 },
      scaleMaxParams: ['particleCount', 'partnerCount'],
      tierParams: { particleCount: 320000, partnerCount: 24 },
    },
  },
};

const VOLUMETRIC_BALLS_DEF: GpuShaderDef = {
  id: 'volumetric-balls',
  label: 'Volumetric Nodes',
  description: 'A field of glass, chrome, lacquer and glowing lantern nodes joined by light filaments, in a real lit room: a shadowed spot cuts beams through the haze, mist lies on a reflective floor and pulses chase along the filaments with the music. Spheres, boxes, octahedra, capsules or tori, in clusters, orbits, columns, caverns or lattices.',
  // A Specter on Apparition 3D layers (forge/apparition.ts UPGRADED_SPECTER_IDS).
  category: APPARITION_CATEGORY,
  // Drawn by Apparition's nodes producer (forge/volumetricNodesScene.ts); the
  // old ray-traced shader stays as the browser fallback and reads the same keys.
  paramSchema: volumetricNodesControls,
  defaultParams: volumetricNodesDefaults,
  looks: VOLUMETRIC_NODES_LOOKS,
  random: randomVolumetricNodes,
  exactLoop: true,
  needsSource: false,
  create: (device, presentFormat) => new WebGPUVolumetricSpheresShader(device, presentFormat),
  // The real levers here are the node population, how deep the K-hit
  // transparency sort goes, how many steps the haze march takes and how
  // fine the light-space opacity volume is. `maxParams` are authored
  // ceilings; `tierParams` is where a tier parks a knob the operator
  // never touched — Balanced sits exactly on the shader defaults, so an
  // untouched project's cost does not move when tiers went live.
  qualityBudgets: {
    low: {
      maxParams: { sphereCount: 320, marchSteps: 28, sphereHits: 2, maxLinks: 4, shadowRes: 64 },
      scaleMaxParams: ['sphereCount', 'marchSteps'],
      tierParams: { sphereCount: 150, marchSteps: 20, sphereHits: 2, maxLinks: 3, shadowRes: '48' },
    },
    balanced: {
      maxParams: { sphereCount: 700, marchSteps: 72, sphereHits: 4, maxLinks: 6, shadowRes: 80 },
      scaleMaxParams: ['sphereCount', 'marchSteps'],
      tierParams: { sphereCount: 260, marchSteps: 40, sphereHits: 3, maxLinks: 4, shadowRes: '64' },
    },
    high: {
      maxParams: { sphereCount: 1000, marchSteps: 104, sphereHits: 5, maxLinks: 8, shadowRes: 80 },
      scaleMaxParams: ['sphereCount', 'marchSteps'],
      tierParams: { sphereCount: 460, marchSteps: 64, sphereHits: 4, maxLinks: 5, shadowRes: '80' },
    },
    ultra: {
      maxParams: { sphereCount: 1200, marchSteps: 128, sphereHits: 6, maxLinks: 8, shadowRes: 80 },
      scaleMaxParams: ['sphereCount', 'marchSteps'],
      tierParams: { sphereCount: 720, marchSteps: 96, sphereHits: 6, maxLinks: 6, shadowRes: '80' },
    },
  },
};

/**
 * Build a riders tier operating point from the EFFECTIVE workload it
 * should produce.
 *
 * The riders instruments do not have a `gridSize` param — the grid, the
 * pressure sweeps, the rider-hit count and multipliers on march / rider /
 * shadow counts are all re-derived by the core from the per-layer
 * `quality` enum. So the tier's real lever here is `quality`, and any
 * numeric target has to be expressed as the value to AUTHOR such that the
 * core's multiplier lands it on the number we actually want.
 *
 * Writing that inverse by hand would be exactly the silent mismatch this
 * whole change is meant to remove, so it is computed from the shared
 * resolution table instead: change a multiplier and these recompute.
 */
function ridersTierParams(
  quality: SmokeRidersQualityLevel,
  effective: { marchSteps?: number; shadowSteps?: number; riderCount?: number; shadowRes?: number } = {},
): Record<string, any> {
  const scales = smokeRidersQualityResolution(quality);
  const out: Record<string, any> = { quality };
  if (effective.marchSteps) out.marchSteps = Math.round(effective.marchSteps / scales.marchScale);
  if (effective.shadowSteps) out.shadowSteps = Math.round(effective.shadowSteps / scales.shadowScale);
  if (effective.riderCount) out.riderCount = Math.round(effective.riderCount / scales.countScale);
  // The light-space opacity volume is authored directly (it is a select,
  // not a scaled count) and separately ceilinged by `shadowDimCap` in
  // both resolvers, so a tier can only ever ask for something the core
  // will honour. Balanced deliberately authors 48 — the shader default —
  // rather than its 64 ceiling, so the stock cost is unchanged.
  const shadowResDefault = quality === 'ultra' ? 64 : quality === 'performance' ? 32 : 48;
  out.shadowRes = String(Math.min(effective.shadowRes ?? shadowResDefault, scales.shadowDimCap));
  return out;
}

const SMOKE_RIDERS_DEF: GpuShaderDef = {
  id: 'smoke-riders',
  label: 'Smoke Riders',
  description: 'Twin plumes curl around suspended particles. Shape the rising smoke with Chimney Roll, turbulence and volumetric shadows. Pull focus through the plume on an opaque backdrop.',
  category: 'Generative',
  paramSchema: smokeRidersParamSchema,
  defaultParams: smokeRidersParamDefaults,
  needsSource: false,
  create: (device, presentFormat) => new WebGPUSmokeRidersShader(device, presentFormat),
  // The tier's real lever on this instrument is the `quality` enum, which
  // the core turns into the sim grid (32/48/64), the pressure sweep count,
  // the rider-hit count, MacCormack on/off, and multipliers on the
  // authored march / rider / shadow counts.
  //
  // FIXED: every tier here used to declare a `gridSize` cap, but
  // smoke-riders has no `gridSize` param — those four caps could never
  // match anything and the grid stayed wherever `quality` put it. They are
  // replaced by the `quality` targets below, which move the grid for real.
  //
  // `maxParams` are authored ceilings and stay generous except on Live
  // Saver, whose entire job is to cap. The old balanced ceilings (72 march
  // / 480 riders) would have started clipping ordinary authored projects
  // the moment tiers went live, so they are raised to sit above the
  // instrument's own defaults rather than on top of them.
  qualityBudgets: {
    low: {
      maxParams: { shadowSteps: 6, marchSteps: 72, riderCount: 512, emitterCount: 6 },
      scaleMaxParams: ['shadowSteps', 'marchSteps', 'riderCount', 'emitterCount'],
      tierParams: ridersTierParams('performance'),
      forceParams: { advection: 'semi-lagrangian' },
    },
    balanced: {
      // Targets the shader defaults exactly (48^3, 72 march, 5 shadow,
      // 220 riders) so the stock look and cost are unchanged.
      maxParams: { shadowSteps: 8, marchSteps: 120, riderCount: 1024, emitterCount: 8 },
      scaleMaxParams: ['shadowSteps', 'marchSteps', 'riderCount', 'emitterCount'],
      tierParams: ridersTierParams('balanced'),
    },
    high: {
      // 64^3 grid, 24 pressure sweeps, 4 rider hits, and the core's 1.4x
      // march / 1.35x rider multipliers on the untouched defaults.
      maxParams: { shadowSteps: 12, marchSteps: 160, riderCount: 2048, emitterCount: 8 },
      scaleMaxParams: ['shadowSteps', 'marchSteps', 'riderCount'],
      tierParams: ridersTierParams('ultra'),
    },
    ultra: {
      // Same 64^3 solve as High, but pushed to the instrument's declared
      // render ceiling: the full 160-step march, every shadow step, and a
      // rider population four times the default.
      maxParams: { shadowSteps: 12, marchSteps: 160, riderCount: 2048, emitterCount: 8 },
      scaleMaxParams: ['shadowSteps', 'marchSteps', 'riderCount'],
      tierParams: ridersTierParams('ultra', { marchSteps: 160, shadowSteps: 10, riderCount: 900, shadowRes: 80 }),
    },
  },
};
// The liquid's iso-surface hunt needs a finer march than the smoke
// instrument's scatter integral (default 96 vs 72), so its budgets carry
// proportionally higher marchSteps ceilings.
const FLUID_RIDERS_DEF: GpuShaderDef = {
  id: 'fluid-riders',
  label: 'Fluid Riders',
  description: 'Colliding jets fold into a refractive liquid sculpture. Tune the undertow, viscosity and surface tension, then rack focus between the droplets and the submerged riders.',
  category: 'Generative',
  paramSchema: fluidRidersParamSchema,
  defaultParams: fluidRidersParamDefaults,
  needsSource: false,
  create: (device, presentFormat) => new WebGPUFluidRidersShader(device, presentFormat),
  // Same structure as smoke-riders (the core's builder is literally the
  // same function), but the liquid's iso-surface hunt needs a finer march
  // than a scatter integral, so the default is 96 rather than 72 and the
  // ceilings sit proportionally higher.
  //
  // FIXED: the dead `gridSize` caps are gone here too — see SMOKE_RIDERS_DEF.
  qualityBudgets: {
    low: {
      maxParams: { shadowSteps: 6, marchSteps: 96, riderCount: 512, emitterCount: 6 },
      scaleMaxParams: ['shadowSteps', 'marchSteps', 'riderCount', 'emitterCount'],
      tierParams: ridersTierParams('performance'),
      forceParams: { advection: 'semi-lagrangian' },
    },
    balanced: {
      maxParams: { shadowSteps: 8, marchSteps: 140, riderCount: 1024, emitterCount: 8 },
      scaleMaxParams: ['shadowSteps', 'marchSteps', 'riderCount', 'emitterCount'],
      tierParams: ridersTierParams('balanced'),
    },
    high: {
      maxParams: { shadowSteps: 12, marchSteps: 160, riderCount: 2048, emitterCount: 8 },
      scaleMaxParams: ['shadowSteps', 'marchSteps', 'riderCount'],
      tierParams: ridersTierParams('ultra'),
    },
    ultra: {
      maxParams: { shadowSteps: 12, marchSteps: 160, riderCount: 2048, emitterCount: 8 },
      scaleMaxParams: ['shadowSteps', 'marchSteps', 'riderCount'],
      tierParams: ridersTierParams('ultra', { marchSteps: 160, shadowSteps: 10, riderCount: 900, shadowRes: 80 }),
    },
  },
};

export const gravityWellsDefaultParams: Record<string, any> = {
  ...particleFieldParamDefaults,
  mode: 'gravity',
  particleCount: 140000,
  baseSize: 0.010,
  opacity: 0.9,
  topology: 'glow',
  connectEnabled: true,
  partnerCount: 16,
  localRadius: 0.075,
  bridgeRadius: 0.32,
  alphaLocal: 0.18,
  alphaBridge: 0.065,
  fogDensity: 0.55,
  fogOpacity: 0.72,
  fogColor: [2, 3, 10],
  colorMode: 'palette4',
  colorMap: 'radial',
  colorMix: 1,
  colorCycleSpeed: 0.045,
  hueShiftSpeed: 0.018,
  saturation: 1.35,
  brightness: 1.45,
  colorA: [30, 90, 255],
  colorB: [255, 55, 120],
  colorC: [255, 190, 40],
  colorD: [55, 240, 255],
  colorLocal: [70, 230, 255],
  colorBridge: [255, 70, 165],
  lightX: -0.6,
  lightY: 0.8,
  lightZ: 0.35,
  lightStrength: 0.85,
  materialAmbient: 0.32,
  materialDiffuse: 1.05,
  materialSpecular: 0.78,
  materialShininess: 64,
  materialReflection: 0.22,
  fovDeg: 48,
  cameraZ: 2.7,
  autoRotateX: 1.5,
  autoRotateY: 8,
  autoRotateZ: -1,
  burstGain: 1.05,
  burstDecay: 3.0,
  shimmerStrength: 0.032,
  audioSmoothing: 0.84,
  gravityWells: 5,
  gravityStrength: 0.22,
  gravityOrbit: 0.55,
  gravityCoreSize: 0.1,
  gravityVortex: 0.48,
  gravityMaxVelocity: 6.2,
  gravityAudioDrive: 1.6,
  gravityChaos: 0.24,
};

// Gravity Wells — original WGSL implementation inspired by WebGPU
// compute-body demos: GPU-side attractors, softened core repulsion,
// velocity clamp, filament connections, and smoothed audio drive.
const GRAVITY_WELLS_DEF: GpuShaderDef = {
  id: 'gravity-wells',
  label: 'Gravity Wells',
  description: 'Dust falls through orbiting gravity wells and braids into luminous filaments round lit glass cores that bend the light behind them and light the dust from inside, with glow pulses running round the orbits. A shadowed spot through haze, floor mist and reflections; the wells swell and the dust is thrown out on the music.',
  // A Specter: the Particle Field engine with its own defaults and looks.
  category: APPARITION_CATEGORY,
  paramSchema: particleFieldControls,
  defaultParams: gravityWellsDefaults,
  looks: GRAVITY_WELLS_LOOKS,
  random: randomGravityWells,
  exactLoop: true,
  needsSource: false,
  create: (device, presentFormat) => new WebGPUParticleFieldShader(device, presentFormat),
  // Gravity Wells ships with a much heavier default than Particle Field
  // (140k particles, 16 partners) because the filament braid IS the look.
  // Balanced therefore targets exactly that default — the stock experience
  // must not get cheaper OR more expensive when tiers went live. Ultra
  // targets 500k, which is also the core's hard particle ceiling.
  //
  // The old balanced cap of 12 partners was one of the caps that had never
  // been exercised: it silently thinned the signature braid below the
  // instrument's own default of 16. Raised to 16 so Balanced renders the
  // instrument as designed.
  qualityBudgets: {
    low: {
      maxParams: { particleCount: 90000, partnerCount: 8 },
      scaleMaxParams: ['particleCount', 'partnerCount'],
      tierParams: { particleCount: 90000, partnerCount: 8 },
    },
    balanced: {
      maxParams: { particleCount: 180000, partnerCount: 16 },
      scaleMaxParams: ['particleCount', 'partnerCount'],
      tierParams: { particleCount: 140000, partnerCount: 16 },
    },
    high: {
      maxParams: { particleCount: 320000, partnerCount: 20 },
      scaleMaxParams: ['particleCount', 'partnerCount'],
      tierParams: { particleCount: 260000, partnerCount: 16 },
    },
    ultra: {
      maxParams: { particleCount: 500000, partnerCount: 24 },
      scaleMaxParams: ['particleCount', 'partnerCount'],
      tierParams: { particleCount: 500000, partnerCount: 24 },
    },
  },
};

// Ink Cloud — volumetric smoke / ink-in-water particle simulator.
// Continuous emission from up to 8 colored sources; particles age,
// disperse under multi-octave curl-noise turbulence, and respawn
// at their assigned emitter. Reads as multiple distinct ink streams
// dispersing through invisible currents — the closest we get in
// real-time to actual fluid sim without paying for a 3D Navier-
// Stokes grid or volumetric raymarching.
const INK_CLOUD_DEF: GpuShaderDef = {
  id: 'ink-cloud',
  label: 'Ink Cloud',
  description: 'Ink dropped in water, lit: up to 8 colored emitters pour soft billows that grow, curl through two scales of turbulence, fade over their life and shadow themselves. A shadowed key cuts beams through the haze, the ink glows in its own colors and settles into mist on a reflective floor. Hits pour fresh bursts, the swell lifts the flow, and an optional vortex pulls it into a drain.',
  // A Specter on Apparition 3D layers (forge/apparition.ts UPGRADED_SPECTER_IDS),
  // drawn by the engine's particle field in its emitter mode (forge/inkCloudScene.ts);
  // the old WebGPU instrument stays as the browser fallback and reads the same keys.
  category: APPARITION_CATEGORY,
  paramSchema: inkCloudControls,
  defaultParams: inkCloudDefaults,
  looks: INK_CLOUD_LOOKS,
  random: randomInkCloud,
  needsSource: false,
  create: (device, presentFormat) => new WebGPUInkCloudShader(device, presentFormat),
};

// 3D Smoke — true volumetric Stable-Fluids on a 3D voxel grid +
// raymarched volume renderer. The biggest ambition shader in the
// catalog: per-voxel Navier-Stokes (advect → divergence → 20×
// Jacobi pressure → subtract gradient → advect density), then a
// fullscreen raymarch with blue-noise dither for banding-free
// sampling. Same family as the threejs-blocks 3D smoke example.
const SMOKE_3D_DEF: GpuShaderDef = {
  id: 'smoke-3d',
  label: '3D Smoke',
  description: 'Colored smoke as a lit medium: a real fluid solve rises from the emitters, curls and frays into wisps carried by its own flow. A shadowed key light shines through it and cuts a beam through the haze, a back light edges it, and mist lies on a reflective floor. Hits puff fresh bursts and the swell breathes the plumes.',
  // A Specter on Apparition 3D layers (forge/apparition.ts UPGRADED_SPECTER_IDS),
  // drawn by the engine's smoke volume (forge/smoke3dScene.ts); the old WebGPU
  // instrument stays as the browser fallback and reads the same keys.
  category: APPARITION_CATEGORY,
  paramSchema: smoke3dControls,
  defaultParams: smoke3dDefaults,
  looks: SMOKE_3D_LOOKS,
  random: randomSmoke3d,
  needsSource: false,
  create: (device, presentFormat) => new WebGPU3DSmokeShader(device, presentFormat),
  // 3D Smoke is the one volumetric instrument whose grid IS a real param,
  // so the tier can move it directly. Note the targets are NUMBERS while
  // the schema default is the string '48' — the funnel coerces
  // select-backed numerics on the way to the core, which reads them as
  // JSON numbers and silently ignores strings.
  //
  // `emitterCount` is left alone by the tier: how many plumes are in the
  // shot is a look decision, not a budget one. It is still capped.
  qualityBudgets: {
    low: {
      maxParams: { gridSize: 32, shadowSteps: 2, emitterCount: 4 },
      scaleMaxParams: ['shadowSteps', 'emitterCount'],
      tierParams: { gridSize: 32, shadowSteps: 2 },
    },
    balanced: {
      maxParams: { gridSize: 48, shadowSteps: 4, emitterCount: 6 },
      scaleMaxParams: ['shadowSteps', 'emitterCount'],
      tierParams: { gridSize: 48, shadowSteps: 4 },
    },
    high: {
      maxParams: { gridSize: 64, shadowSteps: 6, emitterCount: 8 },
      scaleMaxParams: ['shadowSteps'],
      tierParams: { gridSize: 64, shadowSteps: 6 },
    },
    ultra: {
      maxParams: { gridSize: 64, shadowSteps: 8, emitterCount: 8 },
      scaleMaxParams: ['shadowSteps'],
      tierParams: { gridSize: 64, shadowSteps: 8 },
    },
  },
};

// Depth FX — visuals driven by a Kinect v1 depth camera. Drawn only by the
// native core (visuals/depth_fx.rs), which also runs the Kinect itself; there
// is no browser renderer. Every look keeps its own controls and palettes
// (keys prefixed by the look), so switching looks never loses a setting.
const depthFxLook = (look: string) => ({ showWhen: { look } });
const DEPTH_FX_FLAT_LOOKS = ['smoke', 'ink', 'plexus', 'kaleido', 'burst', 'arcs', 'echo', 'contour', 'fog', 'ember', 'swarm', 'water', 'garden', 'fur', 'growth', 'hex'];
// Volumetric light controls show while it is on: set On, or Auto on a
// look it is on for by default.
const VOL_AUTO_LOOKS = ['ember', 'garden'];
const VOL_ON = { group: 'Light', showWhenAny: [{ volLight: 'on' }, { volLight: 'auto', look: VOL_AUTO_LOOKS }] };
const depthFxParamSchema: ParamControl[] = [
  { kind: 'select', key: 'look', label: 'Look', default: 'smoke', options: [
    { value: 'smoke', label: 'Motion Smoke' },
    { value: 'ink', label: 'Ink Flow' },
    { value: 'plexus', label: 'Plexus' },
    { value: 'crystal', label: 'Crystal Mesh' },
    { value: 'scan', label: 'Room Scan' },
    { value: 'kaleido', label: 'Kaleido Bloom' },
    { value: 'burst', label: 'Trigger Burst' },
    { value: 'arcs', label: 'Hand Arcs' },
    { value: 'echo', label: 'Prism Echo' },
    { value: 'contour', label: 'Contour Field' },
    { value: 'fog', label: 'Lumen Fog' },
    { value: 'ember', label: 'Ember Body' },
    { value: 'voxels', label: 'Voxel Body' },
    { value: 'cloud', label: 'Data Dust' },
    { value: 'swarm', label: 'Particle Swarm' },
    { value: 'water', label: 'Ripple Pool' },
    { value: 'garden', label: 'Bloom Garden' },
    { value: 'fur', label: 'Fur' },
    { value: 'growth', label: 'Overgrowth' },
    { value: 'hex', label: 'Hex Field' },
    { value: 'rows', label: 'Strata' },
  ] },
  // Motion Smoke
  { kind: 'select', key: 'smokePalette', label: 'Colours', default: 'ember', ...depthFxLook('smoke'), options: [
    { value: 'ember', label: 'Ember' }, { value: 'ghost', label: 'Ghost' },
    { value: 'toxic', label: 'Toxic' }, { value: 'velvet', label: 'Velvet' },
  ] },
  { kind: 'slider', key: 'smokeEmission', label: 'Emission', min: 0, max: 4, step: 0.01, default: 1.2, ...depthFxLook('smoke') },
  { kind: 'slider', key: 'smokePush', label: 'Push from body', min: 0, max: 4, step: 0.01, default: 1, ...depthFxLook('smoke') },
  { kind: 'slider', key: 'smokeRise', label: 'Rise', min: 0, max: 4, step: 0.01, default: 1, ...depthFxLook('smoke') },
  { kind: 'slider', key: 'smokeSwirl', label: 'Swirl', min: 0, max: 4, step: 0.01, default: 1.2, ...depthFxLook('smoke') },
  { kind: 'slider', key: 'smokeFade', label: 'Linger', min: 0.05, max: 0.99, step: 0.01, default: 0.55, ...depthFxLook('smoke') },
  { kind: 'slider', key: 'smokeBodyGlow', label: 'Body outline', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('smoke') },
  { kind: 'toggle', key: 'smokeObstacle', label: 'Smoke flows round the body', default: true, ...depthFxLook('smoke') },
  // Crystal Mesh
  { kind: 'select', key: 'crystalPalette', label: 'Colours', default: 'ice', ...depthFxLook('crystal'), options: [
    { value: 'ice', label: 'Ice' }, { value: 'amethyst', label: 'Amethyst' },
    { value: 'gold', label: 'Gold' }, { value: 'obsidian', label: 'Obsidian' },
  ] },
  { kind: 'slider', key: 'crystalFacets', label: 'Facets across', min: 16, max: 160, step: 1, default: 72, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalShatter', label: 'Shatter on motion', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalDrift', label: 'Shard drift', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalEdges', label: 'Edge glow', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalFill', label: 'Facet fill', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalJitter', label: 'Irregular facets', min: 0, max: 1, step: 0.01, default: 0.7, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalZoom', label: 'Zoom', min: 0.3, max: 4, step: 0.01, default: 1, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalPitch', label: 'Camera height', min: -60, max: 60, step: 1, default: 6, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalYaw', label: 'Camera angle', min: -180, max: 180, step: 1, default: 0, ...depthFxLook('crystal') },
  { kind: 'slider', key: 'crystalOrbit', label: 'Camera swing speed', min: -2, max: 2, step: 0.01, default: 0.25, ...depthFxLook('crystal') },
  // Room Scan
  { kind: 'select', key: 'scanPalette', label: 'Colours', default: 'cyan', ...depthFxLook('scan'), options: [
    { value: 'cyan', label: 'Cyan' }, { value: 'sodium', label: 'Sodium' },
    { value: 'matrix', label: 'Matrix' }, { value: 'rose', label: 'Rose' },
  ] },
  { kind: 'slider', key: 'scanRows', label: 'Scan lines', min: 20, max: 240, step: 1, default: 110, ...depthFxLook('scan') },
  { kind: 'slider', key: 'scanWidth', label: 'Line width', min: 0.5, max: 6, step: 0.1, default: 1.4, ...depthFxLook('scan') },
  { kind: 'slider', key: 'scanBodyGlow', label: 'Body highlight', min: 0, max: 3, step: 0.01, default: 1.4, ...depthFxLook('scan') },
  { kind: 'slider', key: 'scanRipple', label: 'Ripple', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('scan') },
  { kind: 'slider', key: 'scanYaw', label: 'Camera angle', min: -180, max: 180, step: 1, default: 28, ...depthFxLook('scan') },
  { kind: 'slider', key: 'scanPitch', label: 'Camera height', min: -60, max: 60, step: 1, default: 14, ...depthFxLook('scan') },
  { kind: 'slider', key: 'scanDistance', label: 'Camera distance', min: 0.5, max: 8, step: 0.05, default: 2.6, ...depthFxLook('scan') },
  { kind: 'slider', key: 'scanFly', label: 'Camera swing speed', min: -2, max: 2, step: 0.01, default: 0.15, ...depthFxLook('scan') },
  // Ink Flow
  { kind: 'select', key: 'inkPalette', label: 'Colours', default: 'marble', ...depthFxLook('ink'), options: [ { value: 'marble', label: 'Marble' }, { value: 'indigo', label: 'Indigo' }, { value: 'sumi', label: 'Sumi' }, { value: 'tropic', label: 'Tropic' } ] },
  { kind: 'slider', key: 'inkAmount', label: 'Ink', min: 0, max: 4, step: 0.01, default: 1.4, ...depthFxLook('ink') },
  { kind: 'slider', key: 'inkPush', label: 'Push from body', min: 0, max: 4, step: 0.01, default: 1.4, ...depthFxLook('ink') },
  { kind: 'slider', key: 'inkSwirl', label: 'Swirl', min: 0, max: 4, step: 0.01, default: 1.6, ...depthFxLook('ink') },
  { kind: 'slider', key: 'inkLinger', label: 'Linger', min: 0.05, max: 0.99, step: 0.01, default: 0.8, ...depthFxLook('ink') },
  { kind: 'slider', key: 'inkSheen', label: 'Sheen and outline', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('ink') },
  { kind: 'toggle', key: 'inkBeatSwap', label: 'Beat swaps the inks', default: true, ...depthFxLook('ink') },
  // Plexus
  { kind: 'select', key: 'plexusPalette', label: 'Colours', default: 'neon', ...depthFxLook('plexus'), options: [ { value: 'neon', label: 'Neon' }, { value: 'gold', label: 'Gold' }, { value: 'mint', label: 'Mint' }, { value: 'mono', label: 'Mono' } ] },
  { kind: 'slider', key: 'plexusNodes', label: 'Nodes across', min: 16, max: 72, step: 1, default: 40, ...depthFxLook('plexus') },
  { kind: 'slider', key: 'plexusLink', label: 'Link distance', min: 0.02, max: 0.25, step: 0.005, default: 0.09, ...depthFxLook('plexus') },
  { kind: 'slider', key: 'plexusFling', label: 'Fling on motion', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('plexus') },
  { kind: 'slider', key: 'plexusNodeSize', label: 'Node size', min: 0.3, max: 3, step: 0.01, default: 1, ...depthFxLook('plexus') },
  { kind: 'slider', key: 'plexusLines', label: 'Line brightness', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('plexus') },
  // Kaleido Bloom
  { kind: 'select', key: 'kaleidoPalette', label: 'Colours', default: 'lotus', ...depthFxLook('kaleido'), options: [ { value: 'lotus', label: 'Lotus' }, { value: 'aurora', label: 'Aurora' }, { value: 'saffron', label: 'Saffron' }, { value: 'glacier', label: 'Glacier' } ] },
  { kind: 'slider', key: 'kaleidoFolds', label: 'Folds', min: 2, max: 16, step: 1, default: 8, ...depthFxLook('kaleido') },
  { kind: 'slider', key: 'kaleidoOpen', label: 'Open on motion', min: 0, max: 3, step: 0.01, default: 1.2, ...depthFxLook('kaleido') },
  { kind: 'slider', key: 'kaleidoSpin', label: 'Spin', min: -2, max: 2, step: 0.01, default: 0.2, ...depthFxLook('kaleido') },
  { kind: 'slider', key: 'kaleidoDot', label: 'Dot size', min: 0.2, max: 1.6, step: 0.01, default: 0.8, ...depthFxLook('kaleido') },
  { kind: 'slider', key: 'kaleidoZoom', label: 'Zoom', min: 0.4, max: 3, step: 0.01, default: 1.1, ...depthFxLook('kaleido') },
  { kind: 'slider', key: 'kaleidoSpacing', label: 'Dot spacing', min: 2, max: 12, step: 0.1, default: 5, ...depthFxLook('kaleido') },
  // Trigger Burst: Fire is a button to bind to a Kinect zone, a pad or a cue.
  { kind: 'select', key: 'burstPalette', label: 'Colours', default: 'plasma', ...depthFxLook('burst'), options: [ { value: 'plasma', label: 'Plasma' }, { value: 'solar', label: 'Solar' }, { value: 'ion', label: 'Ion' }, { value: 'toxic', label: 'Toxic' } ] },
  { kind: 'toggle', key: 'burstFire', label: 'Fire', default: false, button: true, ...depthFxLook('burst') },
  { kind: 'slider', key: 'burstOnMotion', label: 'Fire on a punch (0 = off)', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('burst') },
  { kind: 'toggle', key: 'burstOnBeat', label: 'Fire on the beat', default: false, ...depthFxLook('burst') },
  { kind: 'slider', key: 'burstSpeed', label: 'Speed', min: 0.2, max: 3, step: 0.01, default: 1, ...depthFxLook('burst') },
  { kind: 'slider', key: 'burstWidth', label: 'Ring width', min: 0.2, max: 3, step: 0.01, default: 1, ...depthFxLook('burst') },
  { kind: 'slider', key: 'burstShards', label: 'Shards', min: 0, max: 1, step: 0.01, default: 0.7, ...depthFxLook('burst') },
  { kind: 'slider', key: 'burstFloor', label: 'Floor rings', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('burst') },
  { kind: 'slider', key: 'burstBodyGlow', label: 'Body glow', min: 0, max: 2, step: 0.01, default: 0.6, ...depthFxLook('burst') },
  // Hand Arcs
  { kind: 'select', key: 'arcsPalette', label: 'Colours', default: 'tesla', ...depthFxLook('arcs'), options: [ { value: 'tesla', label: 'Tesla' }, { value: 'plasma', label: 'Plasma' }, { value: 'solar', label: 'Solar' }, { value: 'venom', label: 'Venom' } ] },
  { kind: 'slider', key: 'arcsBrightness', label: 'Brightness of the arcs', min: 0, max: 3, step: 0.01, default: 1.2, ...depthFxLook('arcs') },
  { kind: 'slider', key: 'arcsJagged', label: 'Jagged', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('arcs') },
  { kind: 'slider', key: 'arcsBranches', label: 'Branches to the body', min: 0, max: 1, step: 0.01, default: 0.6, ...depthFxLook('arcs') },
  { kind: 'slider', key: 'arcsWidth', label: 'Width', min: 0.3, max: 3, step: 0.01, default: 1, ...depthFxLook('arcs') },
  { kind: 'slider', key: 'arcsFlicker', label: 'Flicker', min: 1, max: 30, step: 0.1, default: 14, ...depthFxLook('arcs') },
  { kind: 'slider', key: 'arcsBodyGlow', label: 'Body glow', min: 0, max: 2, step: 0.01, default: 0.6, ...depthFxLook('arcs') },
  // Prism Echo
  { kind: 'select', key: 'echoPalette', label: 'Colours', default: 'prism', ...depthFxLook('echo'), options: [ { value: 'prism', label: 'Prism' }, { value: 'sunset', label: 'Sunset' }, { value: 'ocean', label: 'Ocean' }, { value: 'mono', label: 'Mono' } ] },
  { kind: 'slider', key: 'echoCount', label: 'Echoes', min: 1, max: 8, step: 1, default: 6, ...depthFxLook('echo') },
  { kind: 'slider', key: 'echoInterval', label: 'Frames between steps', min: 1, max: 12, step: 1, default: 3, ...depthFxLook('echo') },
  { kind: 'slider', key: 'echoSpacing', label: 'Steps between echoes', min: 1, max: 8, step: 1, default: 3, ...depthFxLook('echo') },
  { kind: 'toggle', key: 'echoOnBeat', label: 'Step on the beat', default: false, ...depthFxLook('echo') },
  { kind: 'slider', key: 'echoSpread', label: 'Spread', min: 0, max: 0.3, step: 0.005, default: 0.05, ...depthFxLook('echo') },
  { kind: 'slider', key: 'echoDrift', label: 'Drift up', min: -0.3, max: 0.3, step: 0.005, default: 0, ...depthFxLook('echo') },
  { kind: 'toggle', key: 'echoOutline', label: 'Outlines only', default: false, ...depthFxLook('echo') },
  { kind: 'slider', key: 'echoPrism', label: 'Prism split', min: 0, max: 12, step: 0.1, default: 4, ...depthFxLook('echo') },
  // Contour Field
  { kind: 'select', key: 'contourPalette', label: 'Colours', default: 'survey', ...depthFxLook('contour'), options: [ { value: 'survey', label: 'Survey' }, { value: 'ember', label: 'Ember' }, { value: 'ultra', label: 'Ultra' }, { value: 'paper', label: 'Paper' } ] },
  { kind: 'slider', key: 'contourTopo', label: 'Body contours per metre', min: 2, max: 60, step: 0.5, default: 16, ...depthFxLook('contour') },
  { kind: 'slider', key: 'contourLines', label: 'Field lines', min: 8, max: 160, step: 1, default: 56, ...depthFxLook('contour') },
  { kind: 'slider', key: 'contourBend', label: 'Bend round the body', min: 0, max: 4, step: 0.01, default: 1.4, ...depthFxLook('contour') },
  { kind: 'slider', key: 'contourFlow', label: 'Flow', min: -2, max: 2, step: 0.01, default: 0.4, ...depthFxLook('contour') },
  { kind: 'slider', key: 'contourWidth', label: 'Line width', min: 0.3, max: 4, step: 0.01, default: 1, ...depthFxLook('contour') },
  { kind: 'slider', key: 'contourFill', label: 'Body fill', min: 0, max: 1, step: 0.01, default: 0.2, ...depthFxLook('contour') },
  // Lumen Fog
  { kind: 'select', key: 'fogPalette', label: 'Colours', default: 'lumen', ...depthFxLook('fog'), options: [ { value: 'lumen', label: 'Lumen' }, { value: 'amber', label: 'Amber' }, { value: 'rose', label: 'Rose' }, { value: 'cold', label: 'Cold' } ] },
  { kind: 'slider', key: 'fogDensity', label: 'Fog', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('fog') },
  { kind: 'slider', key: 'fogRays', label: 'Ray length', min: 0.2, max: 1.5, step: 0.01, default: 0.85, ...depthFxLook('fog') },
  { kind: 'slider', key: 'fogLightHeight', label: 'Light height', min: -0.5, max: 1, step: 0.01, default: 0.35, ...depthFxLook('fog') },
  { kind: 'slider', key: 'fogRim', label: 'Rim light', min: 0, max: 3, step: 0.01, default: 1.2, ...depthFxLook('fog') },
  { kind: 'slider', key: 'fogDrift', label: 'Drift', min: 0, max: 2, step: 0.01, default: 0.4, ...depthFxLook('fog') },
  { kind: 'slider', key: 'fogBodyDark', label: 'Body darkness', min: 0, max: 1, step: 0.01, default: 0.85, ...depthFxLook('fog') },
  // Ember Body
  { kind: 'select', key: 'emberPalette', label: 'Colours', default: 'fire', ...depthFxLook('ember'), options: [ { value: 'fire', label: 'Fire' }, { value: 'blue', label: 'Blue flame' }, { value: 'gold', label: 'Gold' }, { value: 'ash', label: 'Ash' } ] },
  { kind: 'slider', key: 'emberPeel', label: 'Peel on motion', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('ember') },
  { kind: 'slider', key: 'emberRise', label: 'Rise', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('ember') },
  { kind: 'slider', key: 'emberSwirl', label: 'Swirl', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('ember') },
  { kind: 'slider', key: 'emberSize', label: 'Ember size', min: 0.3, max: 3, step: 0.01, default: 1, ...depthFxLook('ember') },
  { kind: 'slider', key: 'emberLife', label: 'Lifetime', min: 0.3, max: 4, step: 0.01, default: 1.6, ...depthFxLook('ember') },
  { kind: 'slider', key: 'emberBody', label: 'Body points', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('ember') },
  // Voxel Body
  { kind: 'select', key: 'voxelsPalette', label: 'Colours', default: 'arcade', ...depthFxLook('voxels'), options: [ { value: 'arcade', label: 'Arcade' }, { value: 'lego', label: 'Bricks' }, { value: 'ice', label: 'Ice' }, { value: 'lava', label: 'Lava' } ] },
  { kind: 'slider', key: 'voxelsAcross', label: 'Voxels across', min: 24, max: 128, step: 1, default: 64, ...depthFxLook('voxels') },
  { kind: 'slider', key: 'voxelsFill', label: 'Cube size', min: 0.3, max: 1.2, step: 0.01, default: 0.92, ...depthFxLook('voxels') },
  { kind: 'slider', key: 'voxelsPop', label: 'Pop on motion', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('voxels') },
  { kind: 'slider', key: 'voxelsEdges', label: 'Edge glow', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('voxels') },
  { kind: 'toggle', key: 'voxelsRoom', label: 'Room as voxels too', default: false, ...depthFxLook('voxels') },
  { kind: 'slider', key: 'voxelsZoom', label: 'Zoom', min: 0.3, max: 4, step: 0.01, default: 1, ...depthFxLook('voxels') },
  { kind: 'slider', key: 'voxelsPitch', label: 'Camera height', min: -60, max: 60, step: 1, default: 10, ...depthFxLook('voxels') },
  { kind: 'slider', key: 'voxelsYaw', label: 'Camera angle', min: -180, max: 180, step: 1, default: 20, ...depthFxLook('voxels') },
  { kind: 'slider', key: 'voxelsSwing', label: 'Camera swing speed', min: -2, max: 2, step: 0.01, default: 0.25, ...depthFxLook('voxels') },
  // Data Dust
  { kind: 'select', key: 'cloudPalette', label: 'Colours', default: 'lidar', ...depthFxLook('cloud'), options: [ { value: 'lidar', label: 'Lidar' }, { value: 'thermal', label: 'Thermal' }, { value: 'mono', label: 'Mono' }, { value: 'aurora', label: 'Aurora' } ] },
  { kind: 'slider', key: 'cloudSpacing', label: 'Point spacing', min: 1, max: 8, step: 1, default: 2, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudSize', label: 'Point size', min: 0.3, max: 4, step: 0.01, default: 1, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudDisperse', label: 'Scatter on motion', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudSweep', label: 'Light sweep', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudRoom', label: 'Room points', min: 0, max: 1, step: 0.01, default: 0.35, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudGlow', label: 'Glow', min: 0.2, max: 3, step: 0.01, default: 1, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudZoom', label: 'Zoom', min: 0.3, max: 4, step: 0.01, default: 1, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudPitch', label: 'Camera height', min: -60, max: 60, step: 1, default: 10, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudYaw', label: 'Camera angle', min: -180, max: 180, step: 1, default: 20, ...depthFxLook('cloud') },
  { kind: 'slider', key: 'cloudSwing', label: 'Camera swing speed', min: -2, max: 2, step: 0.01, default: 0.25, ...depthFxLook('cloud') },
  // Particle Swarm
  { kind: 'select', key: 'swarmPalette', label: 'Colours', default: 'firefly', ...depthFxLook('swarm'), options: [ { value: 'firefly', label: 'Firefly' }, { value: 'star', label: 'Star' }, { value: 'ember', label: 'Ember' }, { value: 'pink', label: 'Pink' } ] },
  { kind: 'slider', key: 'swarmCling', label: 'Cling to the body', min: 0, max: 4, step: 0.01, default: 1, ...depthFxLook('swarm') },
  { kind: 'slider', key: 'swarmScatter', label: 'Spill on motion', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('swarm') },
  { kind: 'slider', key: 'swarmSpill', label: 'Spill length', min: 0.2, max: 6, step: 0.01, default: 1.8, ...depthFxLook('swarm') },
  { kind: 'slider', key: 'swarmTrip', label: 'Trippiness', min: 0, max: 1.5, step: 0.01, default: 0.8, ...depthFxLook('swarm') },
  { kind: 'slider', key: 'swarmTurbulence', label: 'Swirl', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('swarm') },
  { kind: 'slider', key: 'swarmSize', label: 'Particle size', min: 0.3, max: 3, step: 0.01, default: 1, ...depthFxLook('swarm') },
  { kind: 'slider', key: 'swarmStreak', label: 'Streaks', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('swarm') },
  { kind: 'slider', key: 'swarmCount', label: 'Particles', min: 0.1, max: 1, step: 0.01, default: 1, ...depthFxLook('swarm') },
  // Ripple Pool
  { kind: 'select', key: 'waterPalette', label: 'Colours', default: 'lagoon', ...depthFxLook('water'), options: [ { value: 'lagoon', label: 'Lagoon' }, { value: 'night', label: 'Night' }, { value: 'gold', label: 'Gold' }, { value: 'ink', label: 'Ink' } ] },
  { kind: 'slider', key: 'waterRipple', label: 'Ripples from motion', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('water') },
  { kind: 'slider', key: 'waterSpeed', label: 'Wave speed', min: 0.1, max: 1.9, step: 0.01, default: 1, ...depthFxLook('water') },
  { kind: 'slider', key: 'waterLinger', label: 'Linger', min: 0, max: 1, step: 0.01, default: 0.7, ...depthFxLook('water') },
  { kind: 'slider', key: 'waterReflect', label: 'Reflection', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('water') },
  { kind: 'slider', key: 'waterCaustics', label: 'Caustics', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('water') },
  { kind: 'slider', key: 'waterBody', label: 'Body under the water', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('water') },
  // Bloom Garden
  { kind: 'select', key: 'gardenPalette', label: 'Colours', default: 'spring', ...depthFxLook('garden'), options: [ { value: 'spring', label: 'Spring' }, { value: 'lotus', label: 'Lotus' }, { value: 'poppy', label: 'Poppy' }, { value: 'moon', label: 'Moon' } ] },
  { kind: 'slider', key: 'gardenRate', label: 'Bloom on motion', min: 0, max: 4, step: 0.01, default: 1, ...depthFxLook('garden') },
  { kind: 'slider', key: 'gardenSize', label: 'Flower size', min: 0.3, max: 3, step: 0.01, default: 1, ...depthFxLook('garden') },
  { kind: 'slider', key: 'gardenLife', label: 'Lifetime', min: 0.5, max: 8, step: 0.1, default: 3.5, ...depthFxLook('garden') },
  { kind: 'slider', key: 'gardenDrift', label: 'Drift', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('garden') },
  { kind: 'slider', key: 'gardenVariety', label: 'Weird flowers', min: 0, max: 1, step: 0.01, default: 1, ...depthFxLook('garden') },
  { kind: 'slider', key: 'gardenWarp', label: 'Warp', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('garden') },
  { kind: 'slider', key: 'gardenTrip', label: 'Trippiness', min: 0, max: 1.5, step: 0.01, default: 0.8, ...depthFxLook('garden') },
  { kind: 'slider', key: 'gardenGlow', label: 'Glow', min: 0, max: 2, step: 0.01, default: 0.6, ...depthFxLook('garden') },
  // Fur
  { kind: 'select', key: 'furPalette', label: 'Colours', default: 'fox', ...depthFxLook('fur'), options: [ { value: 'fox', label: 'Fox' }, { value: 'yeti', label: 'Yeti' }, { value: 'neon', label: 'Neon' }, { value: 'moss', label: 'Moss' } ] },
  { kind: 'slider', key: 'furLength', label: 'Length', min: 0.2, max: 4, step: 0.01, default: 1, ...depthFxLook('fur') },
  { kind: 'slider', key: 'furRuffle', label: 'Ruffle on motion', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('fur') },
  { kind: 'slider', key: 'furBreeze', label: 'Breeze', min: 0, max: 3, step: 0.01, default: 0.6, ...depthFxLook('fur') },
  { kind: 'slider', key: 'furStrands', label: 'Density', min: 60, max: 320, step: 1, default: 220, ...depthFxLook('fur') },
  { kind: 'slider', key: 'furThickness', label: 'Thickness', min: 0.3, max: 3, step: 0.01, default: 1, ...depthFxLook('fur') },
  { kind: 'slider', key: 'furSheen', label: 'Sheen', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('fur') },
  // Overgrowth
  { kind: 'select', key: 'growthPalette', label: 'Colours', default: 'ivy', ...depthFxLook('growth'), options: [ { value: 'ivy', label: 'Ivy' }, { value: 'coral', label: 'Coral' }, { value: 'glow', label: 'Glow' }, { value: 'autumn', label: 'Autumn' } ] },
  { kind: 'slider', key: 'growthSpeed', label: 'Growth speed', min: 0, max: 4, step: 0.01, default: 1, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthSprout', label: 'Sprout on motion', min: 0, max: 4, step: 0.01, default: 1, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthLeaves', label: 'Leaves', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthBlossoms', label: 'Blossoms', min: 0, max: 3.3, step: 0.01, default: 1, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthWither', label: 'Wither when you leave', min: 0, max: 4, step: 0.01, default: 1, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthOutline', label: 'Body outline', min: 0, max: 2, step: 0.01, default: 0.6, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthThickness', label: 'Stem thickness', min: 0.3, max: 3, step: 0.01, default: 1, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthCurl', label: 'Curl', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthWarp', label: 'Warp', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('growth') },
  { kind: 'slider', key: 'growthTrip', label: 'Trippiness', min: 0, max: 1.5, step: 0.01, default: 0.8, ...depthFxLook('growth') },
  // Hex Field
  { kind: 'select', key: 'hexPalette', label: 'Colours', default: 'hive', ...depthFxLook('hex'), options: [ { value: 'hive', label: 'Hive' }, { value: 'cyber', label: 'Cyber' }, { value: 'mint', label: 'Mint' }, { value: 'mono', label: 'Mono' } ] },
  { kind: 'slider', key: 'hexSize', label: 'Cell size', min: 6, max: 80, step: 1, default: 22, ...depthFxLook('hex') },
  { kind: 'slider', key: 'hexInset', label: 'Gap', min: 0, max: 1, step: 0.01, default: 0.35, ...depthFxLook('hex') },
  { kind: 'slider', key: 'hexBands', label: 'Depth bands', min: 1, max: 12, step: 1, default: 5, ...depthFxLook('hex') },
  { kind: 'slider', key: 'hexFlash', label: 'Flash on motion', min: 0, max: 2, step: 0.01, default: 1, ...depthFxLook('hex') },
  { kind: 'slider', key: 'hexGrid', label: 'Empty grid', min: 0, max: 2, step: 0.01, default: 0.6, ...depthFxLook('hex') },
  { kind: 'slider', key: 'hexFacets', label: 'Facets', min: 0, max: 1, step: 0.01, default: 0.8, ...depthFxLook('hex') },
  // Strata
  { kind: 'select', key: 'rowsPalette', label: 'Colors', default: 'violet', ...depthFxLook('rows'), options: [ { value: 'violet', label: 'Violet' }, { value: 'ice', label: 'Ice' }, { value: 'ember', label: 'Ember' }, { value: 'mono', label: 'Mono' } ] },
  { kind: 'slider', key: 'rowsSpacing', label: 'Row spacing', min: 2, max: 8, step: 1, default: 4, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsSize', label: 'Dot size', min: 0.3, max: 3, step: 0.01, default: 1, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsLag', label: 'Row delay', min: 0, max: 14, step: 1, default: 8, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsEvery', label: 'Frames per step', min: 1, max: 4, step: 1, default: 2, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsRipple', label: 'Ripple', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsDust', label: 'Dust on motion', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsDrift', label: 'Dust drift', min: 0, max: 3, step: 0.01, default: 1, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsGlow', label: 'Glow', min: 0.2, max: 3, step: 0.01, default: 1, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsLight', label: 'Light angle', min: -180, max: 180, step: 1, default: -40, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsZoom', label: 'Zoom', min: 0.3, max: 4, step: 0.01, default: 1, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsPitch', label: 'Camera height', min: -60, max: 60, step: 1, default: 10, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsYaw', label: 'Camera angle', min: -180, max: 180, step: 1, default: 20, ...depthFxLook('rows') },
  { kind: 'slider', key: 'rowsSwing', label: 'Camera swing speed', min: -2, max: 2, step: 0.01, default: 0.25, ...depthFxLook('rows') },
  // 3D view for the flat looks (Crystal Mesh and Room Scan have their own
  // camera): the look is laid over the depth surface and seen from a camera
  // that swings round the body.
  { kind: 'toggle', key: 'view3d', label: '3D view', default: false, group: 'Camera', showWhen: { look: DEPTH_FX_FLAT_LOOKS } },
  { kind: 'slider', key: 'camRelief', label: 'Depth relief', min: 0, max: 1.5, step: 0.01, default: 1, group: 'Camera', showWhen: { look: DEPTH_FX_FLAT_LOOKS, view3d: true } },
  { kind: 'slider', key: 'camZoom', label: 'Zoom', min: 0.3, max: 4, step: 0.01, default: 1, group: 'Camera', showWhen: { look: DEPTH_FX_FLAT_LOOKS, view3d: true } },
  { kind: 'slider', key: 'camPitch', label: 'Camera height', min: -60, max: 60, step: 1, default: 8, group: 'Camera', showWhen: { look: DEPTH_FX_FLAT_LOOKS, view3d: true } },
  { kind: 'slider', key: 'camYaw', label: 'Camera angle', min: -180, max: 180, step: 1, default: 0, group: 'Camera', showWhen: { look: DEPTH_FX_FLAT_LOOKS, view3d: true } },
  { kind: 'slider', key: 'camSwing', label: 'Camera swing speed', min: -2, max: 2, step: 0.01, default: 0.2, group: 'Camera', showWhen: { look: DEPTH_FX_FLAT_LOOKS, view3d: true } },
  // Volumetric light for every look: shafts from a light behind or above the
  // body stream past its edges, and the look's bright parts scatter into beams.
  { kind: 'select', key: 'volLight', label: 'Volumetric light', default: 'auto', group: 'Light', options: [ { value: 'auto', label: 'Auto (on for Ember Body and Bloom Garden)' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' } ] },
  { kind: 'color', key: 'volColor', label: 'Light colour', default: [255, 236, 210], ...VOL_ON },
  { kind: 'slider', key: 'volTint', label: 'Mix with look colours', min: 0, max: 1, step: 0.01, default: 0.5, ...VOL_ON },
  { kind: 'select', key: 'volSource', label: 'Light from', default: 'behind', ...VOL_ON, options: [ { value: 'behind', label: 'Behind the body' }, { value: 'overhead', label: 'Overhead' }, { value: 'leftHand', label: 'Left hand' }, { value: 'rightHand', label: 'Right hand' }, { value: 'fixed', label: 'Fixed point' } ] },
  { kind: 'slider', key: 'volX', label: 'Light X', min: 0, max: 1, step: 0.01, default: 0.5, ...VOL_ON, showWhen: { volSource: 'fixed' } },
  { kind: 'slider', key: 'volY', label: 'Light Y', min: -0.3, max: 1, step: 0.01, default: 0.2, ...VOL_ON, showWhen: { volSource: 'fixed' } },
  { kind: 'slider', key: 'volAmount', label: 'Beams', min: 0, max: 3, step: 0.01, default: 1, ...VOL_ON },
  { kind: 'slider', key: 'volBacklight', label: 'Backlight', min: 0, max: 3, step: 0.01, default: 1, ...VOL_ON },
  { kind: 'slider', key: 'volReach', label: 'Beam length', min: 0.1, max: 1, step: 0.01, default: 0.7, ...VOL_ON },
  { kind: 'slider', key: 'volThreshold', label: 'Glow threshold', min: 0, max: 1, step: 0.01, default: 0.35, ...VOL_ON },
  { kind: 'slider', key: 'volHaze', label: 'Haze', min: 0, max: 1, step: 0.01, default: 0.6, ...VOL_ON },
  // The Kinect: the body is what is nearer than the learned room, inside
  // the near/far window. Learn with nobody in view.
  { kind: 'toggle', key: 'learnBackground', label: 'Learn background (step out of view first)', default: false, button: true, group: 'Kinect' },
  { kind: 'toggle', key: 'clearBackground', label: 'Clear background', default: false, button: true, group: 'Kinect' },
  { kind: 'slider', key: 'nearM', label: 'Near (m)', min: 0, max: 4, step: 0.05, default: 0.4, group: 'Kinect' },
  { kind: 'slider', key: 'farM', label: 'Far (m)', min: 0.5, max: 8, step: 0.05, default: 3, group: 'Kinect' },
  // Every look
  { kind: 'slider', key: 'brightness', label: 'Brightness', min: 0, max: 4, step: 0.01, default: 1 },
  { kind: 'slider', key: 'audioResponse', label: 'Audio response', min: 0, max: 2, step: 0.01, default: 0.7 },
  { kind: 'slider', key: 'bgOpacity', label: 'Background', min: 0, max: 1, step: 0.01, default: 1 },
  { kind: 'toggle', key: 'mirror', label: 'Mirror (like a mirror, not a camera)', default: true },
];
const DEPTH_FX_DEF: GpuShaderDef = {
  id: 'depth-fx',
  label: 'Depth FX (Kinect)',
  description: 'Twenty-one visuals driven by a Kinect depth camera: smoke, ink and water that react to movement, a plexus body, glass facets, voxels and point clouds, a room scan, a kaleidoscope, shockwaves, lightning between the hands, prism echoes, contour fields, backlit fog, embers, a particle swarm, flowers, fur, vines, a hex field and rows of dots. Plug in a Kinect (Xbox 360) with its power adapter.',
  category: 'Depth camera',
  paramSchema: depthFxParamSchema,
  defaultParams: deriveDefaults(depthFxParamSchema),
  needsSource: false,
  nativeOnly: true,
  create: () => { throw new Error('Depth FX is drawn by the native render core'); },
};

// Glass & Liquid — Apparition matter presets (forgeMatter.ts): sculpted
// glass volumes and MLS-MPM liquids rendered by the core's `forge` graph
// layer. Native only, like Depth FX.
const FORGE_MATTER_DEF: GpuShaderDef = {
  id: 'forge-matter',
  label: 'Glass',
  description: 'Morphing or gyroid glass that bends the layer below it: blow it up to fill the screen, deform it, melt it and twist it. Drive Impulse from a kick to push it through its morph.',
  category: APPARITION_CATEGORY,
  paramSchema: forgeMatterParamSchema,
  defaultParams: deriveDefaults(forgeMatterParamSchema),
  needsSource: false,
  nativeOnly: true,
  create: () => { throw new Error('Glass is drawn by the native render core'); },
};

// Data Sculpture — live DataHub fields as a particle sculpture in the
// Apparition engine (forgeSculpture.ts). Native only.
const FORGE_SCULPTURE_DEF: GpuShaderDef = {
  id: 'forge-sculpture',
  label: 'Data Sculpture',
  description: 'Live data as a sculpture of light: each strand is a feed\'s recent history, carried by a flowing current. Grain, pearls or ribbons; hold the form or let it stream.',
  category: APPARITION_CATEGORY,
  paramSchema: forgeSculptureParamSchema,
  looks: SCULPTURE_LOOKS,
  defaultParams: deriveDefaults(forgeSculptureParamSchema),
  needsSource: false,
  nativeOnly: true,
  create: () => { throw new Error('Data Sculpture is drawn by the native render core'); },
};

// Data Room — live DataHub fields as a lit room of bars in the Apparition engine
// (forgeRoom.ts). Native only.
const FORGE_ROOM_DEF: GpuShaderDef = {
  id: 'forge-room',
  label: 'Data Room',
  description: 'Live data as architecture: a room of glowing bars that rise and fall with your feeds, on a reflective floor with beams through haze. City, Arena, Tunnel or Wall.',
  category: APPARITION_CATEGORY,
  paramSchema: forgeRoomParamSchema,
  looks: ROOM_LOOKS,
  defaultParams: deriveDefaults(forgeRoomParamSchema),
  needsSource: false,
  nativeOnly: true,
  create: () => { throw new Error('Data Room is drawn by the native render core'); },
};

// Warp Loom — original horizontal conduit/web instrument from the web
// release line (v1.9.9x). Runs on the in-browser WebGPU runner. Not yet
// ported to the native core's WGSL graph pipeline, so it is intentionally
// NOT listed in NATIVE_READY_GPU_SHADER_IDS below: with the native output
// core enabled the picker hides it, and the sync layer reports
// `gpu-shader:warp-loom:not-native` instead of rendering a broken layer.
// Native support needs a `warp-loom` NativeGraphInstrumentSpec (WGSL graph)
// in native-renderer/src/native_graph_manifest.rs.
const WARP_LOOM_DEF: GpuShaderDef = {
  id: 'warp-loom',
  label: 'Warp Loom',
  description: 'Original horizontal conduit and web instrument. Braided tubes stream through turbulent spatial warps while crosslinks form a luminous elastic membrane between them.',
  category: 'Generative',
  paramSchema: warpLoomParamSchema,
  defaultParams: warpLoomParamDefaults,
  needsSource: false,
  create: (device, presentFormat) => new WebGPUWarpLoom(device, presentFormat),
};


export const GPU_SHADER_CATALOG: GpuShaderDef[] = [
  PLANET_DEF,
  WARP_LOOM_DEF,
  PIXEL_PARTICLES_DEF,
  FLYTHROUGH_DEF,
  POINTCLOUD_FX_DEF,
  PARTICLE_FIELD_DEF,
  VOLUMETRIC_BALLS_DEF,
  SMOKE_RIDERS_DEF,
  FLUID_RIDERS_DEF,
  GRAVITY_WELLS_DEF,
  INK_CLOUD_DEF,
  SMOKE_3D_DEF,
  DEPTH_FX_DEF,
  orreryDef,
  opticalLensDef,
  eternalBloomDef,
  lumenFloraDef,
  floraDef,
  tectonicDef,
  loomDef,
  millDef,
  mercurialDef,
  ...reelDefs,
  ...choreographDefs,
  ...inkDefs,
  stageDef,
  FORGE_MATTER_DEF,
  FORGE_SCULPTURE_DEF,
  FORGE_ROOM_DEF,
];

// Native v2 picker surface.
export const NATIVE_READY_GPU_SHADER_IDS = new Set<string>([
  'planet',
  'depth-fx',
  'forge-matter',
  'forge-orrery',
  'forge-lens',
  'forge-eternal-bloom',
  'forge-lumen-flora',
  'forge-bloom',
  'forge-tectonic',
  'forge-loom',
  'forge-mill',
  'forge-mercurial',
  ...REEL_IDS,
  ...CHOREO_IDS,
  ...INK_IDS,
  'forge-sculpture',
  'forge-room',
  'apparition-stage',
  'particle-field',
  'gravity-wells',
  'pixel-particles',
  'flythrough',
  'point-cloud-fx',
  'smoke-riders',
  'fluid-riders',
  'ink-cloud',
  'smoke-3d',
  'volumetric-balls',
]);

/**
 * Shaders retired from the picker but still fully functional.
 *
 * Deliberately SEPARATE from NATIVE_READY_GPU_SHADER_IDS: that set does double
 * duty as "offer this in the picker" AND "allow the native render route"
 * (isNativeReadyGpuShaderId gates routing in nativeRendererSync). Dropping an
 * id from it therefore blacks out every existing project already using that
 * shader. Archiving must only hide the entry from NEW selections.
 *
 * point-cloud-fx: the advanced point-cloud work lives on the dedicated Point
 * Cloud layer. A second, weaker point-cloud entry in the GPU Shader picker
 * only confused people about which one to reach for. Nothing was deleted —
 * removing the id below restores it to the picker.
 */
export const ARCHIVED_GPU_SHADER_IDS = new Set<string>([
  'point-cloud-fx',
]);

export function isArchivedGpuShaderId(id: string | undefined | null): boolean {
  return ARCHIVED_GPU_SHADER_IDS.has(String(id ?? '').trim().toLowerCase());
}

/** Picker surface: native-ready, minus anything archived. */
export const NATIVE_READY_GPU_SHADER_CATALOG: GpuShaderDef[] = GPU_SHADER_CATALOG.filter(
  (shader) => NATIVE_READY_GPU_SHADER_IDS.has(shader.id) && !ARCHIVED_GPU_SHADER_IDS.has(shader.id),
);

/** Picker surface for the non-native path, minus anything archived. */
export const PICKER_GPU_SHADER_CATALOG: GpuShaderDef[] = GPU_SHADER_CATALOG.filter(
  (shader) => !ARCHIVED_GPU_SHADER_IDS.has(shader.id) && !shader.nativeOnly,
);

export function isNativeReadyGpuShaderId(id: string | undefined | null): boolean {
  const key = String(id ?? '').trim().toLowerCase();
  // User Apparition systems (`apparition:<id>`) are drawn by the core's Forge layer.
  return NATIVE_READY_GPU_SHADER_IDS.has(key) || isApparitionShaderId(key);
}

/** Apparition 3D content: the Forge Specters, the Stage and Studio systems.
 *  These live on Apparition 3D layers; everything else on GPU Shader layers. */
export function isApparition3DShaderId(id: string | undefined | null): boolean {
  const key = String(id ?? '').trim().toLowerCase();
  return key.startsWith('forge-') || key === 'apparition-stage' || isApparitionShaderId(key) || isUpgradedSpecterId(key);
}

/** The layer type a shader belongs on. */
export function layerTypeForShader(id: string | undefined | null): 'apparition' | 'gpu' {
  return isApparition3DShaderId(id) ? 'apparition' : 'gpu';
}

const BY_ID: Map<string, GpuShaderDef> = new Map(GPU_SHADER_CATALOG.map((s) => [s.id, s]));

export function getShaderDef(id: string): GpuShaderDef | undefined {
  return BY_ID.get(id) ?? (isApparitionShaderId(id) ? getApparitionDef(id) : undefined);
}

export function listShaderCategories(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of GPU_SHADER_CATALOG) {
    if (!seen.has(s.category)) {
      seen.add(s.category);
      out.push(s.category);
    }
  }
  return out;
}

const QUALITY_TIER_ORDER: GhostGpuQualityTier[] = ['low', 'balanced', 'high', 'ultra'];

function clampTier(tier: GhostGpuQualityTier | null | undefined): GhostGpuQualityTier {
  return tier && QUALITY_TIER_ORDER.includes(tier) ? tier : 'balanced';
}

function coerceNumericParamValue(original: any, value: number): any {
  if (typeof original === 'string') return String(Math.round(value));
  return value;
}

/** Loose equality used to decide "did the operator touch this knob?".
 *  Select-backed params round-trip as numeric strings ('48' vs 48), so a
 *  strict compare would read every one of them as authored. */
function sameParamValue(a: any, b: any): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na === nb;
  return String(a) === String(b);
}

function clampParamValue(original: any, cap: number): { value: any; changed: boolean } {
  const numeric = Number(original);
  if (!Number.isFinite(numeric)) return { value: original, changed: false };
  const capped = Math.min(numeric, cap);
  return {
    value: coerceNumericParamValue(original, capped),
    changed: capped !== numeric,
  };
}

function budgetForTier(def: GpuShaderDef, tier: GhostGpuQualityTier): GpuShaderQualityTierBudget | null {
  if (!def.qualityBudgets) return null;
  const start = QUALITY_TIER_ORDER.indexOf(tier);
  for (let i = start; i >= 0; i--) {
    const budget = def.qualityBudgets[QUALITY_TIER_ORDER[i]];
    if (budget) return budget;
  }
  return null;
}

export function applyGpuShaderQualityBudget(
  def: GpuShaderDef | undefined,
  params: Record<string, any>,
  context?: Partial<GpuShaderQualityContext> | null,
): GpuShaderQualityApplyResult {
  const capsTier = clampTier(context?.capsTier);
  const suggestedTier = clampTier(context?.suggestedTier ?? capsTier);
  const qualityScale = Math.max(0.25, Math.min(1, Number(context?.qualityScale ?? 1)));
  const fullContext: GpuShaderQualityContext = {
    capsTier,
    suggestedTier,
    qualityScale,
    adaptive: !!context?.adaptive,
    governor: context?.governor ?? null,
  };

  if (!def?.qualityBudgets) {
    return { params, applied: {}, context: fullContext };
  }

  const budget = budgetForTier(def, suggestedTier);
  if (!budget) {
    return { params, applied: {}, context: fullContext };
  }

  const out: Record<string, any> = { ...params };
  const applied: GpuShaderQualityApplyResult['applied'] = {};
  const scaleKeys = new Set(budget.scaleMaxParams ?? []);

  // Tier operating point first, caps second — so a tier target can never
  // sneak past the same tier's declared ceiling.
  for (const [key, target] of Object.entries(budget.tierParams ?? {})) {
    // Only params the operator has left alone follow the tier. Anything
    // authored away from the shader default is their call; the caps loop
    // below still clamps it. A param that is absent entirely (older saved
    // projects, or a caller passing a sparse object) IS the default.
    const untouched = out[key] === undefined || sameParamValue(out[key], def.defaultParams?.[key]);
    if (!untouched) continue;
    if (sameParamValue(out[key], target)) continue;
    applied[key] = { from: out[key], to: target };
    out[key] = target;
  }

  for (const [key, rawCap] of Object.entries(budget.maxParams ?? {})) {
    const tierProfileCap = key === 'particleCount'
      ? GHOST_GPU_QUALITY_PROFILES[suggestedTier].particleBudget
      : key === 'gridSize'
        ? GHOST_GPU_QUALITY_PROFILES[suggestedTier].volumeGrid
        : rawCap;
    const scaledCap = scaleKeys.has(key)
      ? Math.max(1, Math.floor(tierProfileCap * qualityScale))
      : tierProfileCap;
    const cap = Math.max(0, Math.min(rawCap, scaledCap));
    const previous = out[key];
    const next = clampParamValue(previous, cap);
    if (next.changed) {
      out[key] = next.value;
      // Keep the operator's original value as `from` when the tier target
      // already moved this key, so the debug readout shows the real delta.
      applied[key] = { from: applied[key]?.from ?? previous, to: next.value, cap };
    }
  }

  for (const [key, value] of Object.entries(budget.forceParams ?? {})) {
    if (out[key] !== value) {
      applied[key] = { from: applied[key]?.from ?? out[key], to: value };
      out[key] = value;
    }
  }

  return { params: out, applied, context: fullContext };
}
