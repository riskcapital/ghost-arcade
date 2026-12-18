/**
 * Plugin Registry — Ghost Arcade Plugin System
 *
 * Plugins are self-contained visual generators that run natively inside the app.
 * Each plugin registers metadata, parameter definitions, and maps to an
 * IntegratedEffectType for rendering via the existing Canvas pipeline.
 *
 * To add a new plugin:
 *   1. Create a renderer class (like FluidSimulation or ParticleSystem)
 *   2. Register it here with registerPlugin()
 *   3. Wire the renderer into Canvas.svelte's updateIntegratedEffectTextures()
 *   4. Add the effectType to IntegratedEffectType in types.ts (if new)
 *
 * Plugins can be gated by license tier for monetization.
 */

import type { IntegratedEffectType } from '../types';
import { DANCER_LIBRARY, DEFAULT_DANCER } from '$lib/dancer/catalog';
import { BODY_OPTIONS } from '$lib/dancer/bodies';
import { STUDIO_PLUGIN_ID, defaultStudioSource } from '../music/studioPlugin';
import type { AddonProductId } from '../addons/addonAccess';
import { VIDEOSYNTH_DEFAULTS, VIDEOSYNTH_PARAMS } from '../videosynth/patch';
import { GHOSTFX_DEFAULT_BG_ALPHA } from '../effects/ghostfx/defaults';

// ─── Plugin Param Definitions ───────────────────────────────────────────────

export interface PluginParamDef {
  name: string;              // Display label
  param: string;             // Key in the effectSource (e.g., 'fluidViscosity')
  type: 'slider' | 'select' | 'color' | 'toggle';
  min?: number;
  max?: number;
  step?: number;
  default: any;
  options?: { value: any; label: string; disabled?: boolean; unavailableReason?: string; engine?: 'apparition' }[];
  /** Optional conditional visibility. When set, the param only shows in
   *  the panel if the current value of `showWhen.param` is in
   *  `showWhen.values`. Used by GhostFX to show scene-specific knobs
   *  (e.g. Vortex Strength only for Drift; Light Direction only for
   *  Ribbons). Generic — any plugin can use it. */
  showWhen?: { param: string; values: any[] };
}

// ─── Plugin Manifest ────────────────────────────────────────────────────────

/** Optional attribution for plugins that wrap third-party engines.
 *  Surfaced as a "powered by …" badge at the top of the plugin's control
 *  panel. Originals (FluidGen, Particles3D) leave this undefined — they
 *  use only the `author` field. The rule: if any meaningful rendering
 *  work is done by external code, it MUST be credited here. */
export interface PluginCredit {
  engine: string;        // e.g. "@foobar404/wave"
  authors?: string;      // e.g. "Curtis Hutten · Austin Michaud"
  url?: string;          // upstream project page
  license?: string;      // e.g. "MIT", "AGPL-3.0"
}

export interface PluginManifest {
  id: string;                          // Unique ID: 'fluidgen', 'particles3d'
  name: string;                        // Display name: 'FluidGen'
  description: string;                 // Short description for the card
  category: string;                    // 'Generators', 'Image Processing', etc.
  version: string;                     // Semver
  author: string;                      // Creator / maintainer of the plugin integration
  tier: 'free' | 'starter' | 'pro';   // License tier required
  icon: string;                        // Emoji for quick display
  previewCSS: string;                  // CSS gradient for thumbnail
  effectType: IntegratedEffectType;    // Maps to rendering pipeline
  paramDefs: PluginParamDef[];         // UI parameter definitions (flat, no groups)
  defaultSourceParams: Record<string, any>;  // Default effectSource params
  poweredBy?: PluginCredit;            // Third-party engine credit (omit for originals)
  /** A paid add-on: its card is locked until this computer has a licence or trial for it. */
  addon?: AddonProductId;
}

// ─── Registry ───────────────────────────────────────────────────────────────

const _plugins = new Map<string, PluginManifest>();

export function registerPlugin(manifest: PluginManifest): void {
  if (_plugins.has(manifest.id)) {
    console.warn(`[PluginRegistry] Overwriting plugin '${manifest.id}'`);
  }
  _plugins.set(manifest.id, manifest);
}

export function getPlugin(id: string): PluginManifest | undefined {
  return _plugins.get(id);
}

export function getAllPlugins(): PluginManifest[] {
  return [..._plugins.values()];
}

export function getPluginsByCategory(): Map<string, PluginManifest[]> {
  const byCategory = new Map<string, PluginManifest[]>();
  for (const plugin of _plugins.values()) {
    const list = byCategory.get(plugin.category) || [];
    list.push(plugin);
    byCategory.set(plugin.category, list);
  }
  return byCategory;
}

export function getPluginByEffectType(effectType: IntegratedEffectType): PluginManifest | undefined {
  for (const plugin of _plugins.values()) {
    if (plugin.effectType === effectType) return plugin;
  }
  return undefined;
}

// ─── Built-in Plugins ───────────────────────────────────────────────────────

registerPlugin({
  id: 'fluidgen',
  name: 'FluidGen',
  description: 'GPU fluid dynamics with audio reactivity',
  category: 'Generators',
  version: '1.0.0',
  author: 'Ghost Arcade',
  tier: 'pro',
  icon: '🌊',
  previewCSS: 'linear-gradient(135deg, #0c0c1d, #0ea5e9 40%, #06b6d4 60%, #0c0c1d)',
  effectType: 'fluid',
  paramDefs: [
    { name: 'Mode', param: 'fluidMode', type: 'select', default: 0,
      options: [
        { value: 0, label: 'Smoke' },
        { value: 1, label: 'Fire' },
        { value: 2, label: 'Ink' },
        { value: 3, label: 'Neon' },
        { value: 4, label: 'Thermal' },
      ]},
    { name: 'Camera feed', param: 'cameraEnabled', type: 'toggle', default: false },
    { name: 'Camera strength', param: 'fluidCameraStrength', type: 'slider', min: 0.5, max: 10, step: 0.5, default: 3.0 },
    { name: 'Viscosity', param: 'fluidViscosity', type: 'slider', min: 0.00001, max: 0.01, step: 0.00001, default: 0.0001 },
    { name: 'Vorticity', param: 'fluidVorticity', type: 'slider', min: 0, max: 50, step: 0.5, default: 30 },
    { name: 'Dissipation', param: 'fluidDissipation', type: 'slider', min: 0, max: 5, step: 0.05, default: 1.0 },
    { name: 'Vel. dissipation', param: 'fluidVelDissipation', type: 'slider', min: 0, max: 5, step: 0.05, default: 0.5 },
    { name: 'Force scale', param: 'fluidForceScale', type: 'slider', min: 50, max: 2000, step: 50, default: 500 },
    { name: 'Pressure iters', param: 'fluidPressureIters', type: 'slider', min: 2, max: 40, step: 1, default: 12 },
    { name: 'Intensity', param: 'fluidIntensity', type: 'slider', min: 0.1, max: 3, step: 0.05, default: 1.0 },
    { name: 'Contrast', param: 'fluidContrast', type: 'slider', min: 0.5, max: 2, step: 0.05, default: 1.0 },
    { name: 'Saturation', param: 'fluidSaturation', type: 'slider', min: 0, max: 2, step: 0.05, default: 1.0 },
    { name: 'Hue shift', param: 'fluidHueShift', type: 'slider', min: 0, max: 1, step: 0.01, default: 0 },
    { name: 'Glow', param: 'fluidGlow', type: 'slider', min: 0, max: 1, step: 0.01, default: 0.5 },
    { name: 'Fluid color', param: 'fluidColor', type: 'color', default: [0.2, 0.5, 1.0] },
    { name: 'Background', param: 'fluidBgColor', type: 'color', default: [0.0, 0.0, 0.0] },
  ],
  defaultSourceParams: {
    cameraEnabled: false,
    fluidCameraStrength: 3.0,
    fluidMode: 0,
    fluidViscosity: 0.0001,
    fluidVorticity: 30,
    fluidDissipation: 1.0,
    fluidVelDissipation: 0.5,
    fluidForceScale: 500,
    fluidPressureIters: 12,
    fluidIntensity: 1.0,
    fluidContrast: 1.0,
    fluidSaturation: 1.0,
    fluidHueShift: 0,
    fluidGlow: 0.5,
    fluidColor: [0.2, 0.5, 1.0],
    fluidBgColor: [0.0, 0.0, 0.0],
  },
});

registerPlugin({
  id: 'wavejs',
  name: 'Wave.js',
  description: '10 canvas animations — Wave, Arcs, Circles, Cubes, Flower, Glob, Lines, Shine, Square, Turntable',
  category: 'Generators',
  version: '1.0.0',
  // Wrapper around @foobar404/wave; all visualization work is the
  // upstream library's.
  author: 'Ghost Arcade (integration)',
  poweredBy: {
    engine: '@foobar404/wave',
    authors: 'Curtis Hutten · Austin Michaud',
    url: 'https://github.com/foobar404/Wave',
    license: 'MIT',
  },
  tier: 'free',
  icon: '🌐',
  previewCSS: 'linear-gradient(135deg, #050508, #FF6B6B 45%, #FF8585 80%, #050508)',
  effectType: 'wavejs',
  paramDefs: [
    { name: 'Animation', param: 'wavejsAnimation', type: 'select', default: 'Wave',
      options: [
        { value: 'Wave',      label: 'Wave' },
        { value: 'Arcs',      label: 'Arcs' },
        { value: 'Circles',   label: 'Circles' },
        { value: 'Cubes',     label: 'Cubes' },
        { value: 'Flower',    label: 'Flower' },
        { value: 'Glob',      label: 'Glob' },
        { value: 'Lines',     label: 'Lines' },
        { value: 'Shine',     label: 'Shine' },
        { value: 'Square',    label: 'Square' },
        { value: 'Turntable', label: 'Turntable' },
      ]},
    { name: 'Flip vertical', param: 'wavejsFlipY', type: 'toggle', default: false },
    { name: 'Sensitivity', param: 'wavejsSensitivity', type: 'slider', min: 0.25, max: 6, step: 0.05, default: 1.5 },
    { name: 'Line width', param: 'wavejsLineWidth', type: 'slider', min: 1, max: 30, step: 0.5, default: 4 },
    { name: 'Gradient', param: 'wavejsUseGradient', type: 'toggle', default: true },
    { name: 'Gradient angle', param: 'wavejsGradientRotate', type: 'slider', min: 0, max: 360, step: 1, default: 0 },
    { name: 'Color A', param: 'wavejsColorA', type: 'color', default: [1.0, 0.42, 0.42] },
    { name: 'Color B', param: 'wavejsColorB', type: 'color', default: [1.0, 0.55, 0.30] },
    { name: 'Glow strength', param: 'wavejsGlowStrength', type: 'slider', min: 0, max: 50, step: 0.5, default: 15 },
    { name: 'Glow color', param: 'wavejsGlowColor', type: 'color', default: [1.0, 0.42, 0.42] },
    { name: 'Background opacity', param: 'wavejsBgAlpha', type: 'slider', min: 0, max: 1, step: 0.01, default: 1.0 },
  ],
  defaultSourceParams: {
    wavejsAnimation: 'Wave',
    wavejsFlipY: false,
    wavejsSensitivity: 1.5,
    wavejsLineWidth: 4,
    wavejsUseGradient: true,
    wavejsGradientRotate: 0,
    wavejsColorA: [1.0, 0.42, 0.42],
    wavejsColorB: [1.0, 0.55, 0.30],
    wavejsGlowStrength: 15,
    wavejsGlowColor: [1.0, 0.42, 0.42],
    wavejsBgAlpha: 1.0,
  },
});

registerPlugin({
  id: 'ghostfx',
  name: 'GhostFX',
  description: 'Eight native GPU movements: particle vortices, aurora ribbons, fluids, glossy orbs, space gates, wave terrain, harmonic chambers and solar filaments.',
  category: 'Generators',
  version: '0.2.0',
  // Honestly ours — original WebGPU pipeline + original WGSL scenes.
  // No poweredBy: there's no third-party engine to credit.
  author: 'Ghost Arcade',
  tier: 'free',
  icon: '◈',
  previewCSS: 'linear-gradient(135deg, #050010, #FF6B6B 35%, #ff80c0 60%, #5a2acc 85%, #050010)',
  effectType: 'ghostfx',
  paramDefs: [
    { name: 'Scene', param: 'ghostfxScenePreset', type: 'select', default: 'drift',
      options: [
        { value: 'drift',   label: 'Drift — Particle Vortex' },
        { value: 'ribbons', label: 'Ribbons — Aurora Trails' },
        { value: 'liquid',  label: 'Liquid — Fluid Simulation' },
        { value: 'spheres', label: 'Spheres — Orb Flow' },
        { value: 'hyperdrive', label: 'Hyperdrive — Deep Space Gates' },
        { value: 'tidal', label: 'Tidal — Luminous Wave Terrain' },
        { value: 'mandala', label: 'Mandala — Harmonic Chambers' },
        { value: 'corona', label: 'Corona — Solar Filaments' },
        // Drawn by Apparition (forge/apparitionFx.ts).
        { value: 'nebula', label: 'Nebula — Particle Galaxy', engine: 'apparition' },
        { value: 'aurora3d', label: 'Aurora — Light Curtains', engine: 'apparition' },
        { value: 'orbs3d', label: 'Glass Orbs — Refracting Flow', engine: 'apparition' },
        { value: 'quicksilver', label: 'Quicksilver — Mirror Droplets', engine: 'apparition' },
        { value: 'prism', label: 'Prism — Laser Vault', engine: 'apparition' },
        { value: 'sun', label: 'Sun — Solar Core', engine: 'apparition' },
      ]},
    { name: 'Motion', param: 'ghostfxVoyageMotion', type: 'slider', min: 0, max: 2, step: 0.01, default: 0.6,
      showWhen: { param: 'ghostfxScenePreset', values: ['hyperdrive', 'tidal', 'mandala', 'corona', 'prism'] } },
    { name: 'Structure', param: 'ghostfxVoyageDetail', type: 'slider', min: 3, max: 16, step: 1, default: 6,
      showWhen: { param: 'ghostfxScenePreset', values: ['hyperdrive', 'tidal', 'mandala', 'corona'] } },
    { name: 'Depth / scale', param: 'ghostfxVoyageDepth', type: 'slider', min: 0.4, max: 2, step: 0.01, default: 1,
      showWhen: { param: 'ghostfxScenePreset', values: ['hyperdrive', 'tidal', 'mandala', 'corona'] } },
    { name: 'Color story', param: 'ghostfxVoyagePalette', type: 'select', default: 0, options: [
      { value: 0, label: 'Deep Ocean' }, { value: 1, label: 'Ember Gold' },
      { value: 2, label: 'Ultraviolet' }, { value: 3, label: 'Jade' },
      { value: 4, label: 'Silver Ice' }, { value: 5, label: 'Spectrum' },
    ], showWhen: { param: 'ghostfxScenePreset', values: ['hyperdrive', 'tidal', 'mandala', 'corona', 'nebula', 'aurora3d', 'orbs3d', 'quicksilver', 'prism', 'sun'] } },
    // ── Global (all scenes) ──
    { name: 'Sensitivity', param: 'ghostfxSensitivity', type: 'slider', min: 0.25, max: 4, step: 0.05, default: 1.4 },
    { name: 'Hue drift', param: 'ghostfxHueDriftSpeed', type: 'slider', min: 0, max: 2, step: 0.05, default: 0.15 },
    { name: 'Response · slow → flowing', param: 'ghostfxReactivity', type: 'slider', min: 0, max: 1, step: 0.02, default: 0.4 },

    // ── Drift-only ──
    { name: 'Vortex strength', param: 'ghostfxVortexStrength', type: 'slider', min: 0, max: 6, step: 0.05, default: 2.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['drift', 'nebula'] } },
    { name: 'Trail intensity', param: 'ghostfxTrailIntensity', type: 'slider', min: 0, max: 2, step: 0.05, default: 1.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['drift'] } },
    { name: 'Lattice range', param: 'ghostfxLatticeThreshold', type: 'slider', min: 0, max: 6, step: 0.05, default: 2.5,
      showWhen: { param: 'ghostfxScenePreset', values: ['drift'] } },

    // ── Ribbons-only ──
    { name: 'Ribbon width', param: 'ghostfxRibbonWidth', type: 'slider', min: 0.02, max: 0.30, step: 0.005, default: 0.10,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons', 'aurora3d'] } },
    { name: 'Spawn density', param: 'ghostfxRibbonSpawn', type: 'slider', min: 0.2, max: 3.0, step: 0.05, default: 1.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons'] } },
    { name: 'Translucency', param: 'ghostfxRibbonTranslucency', type: 'slider', min: 0, max: 1, step: 0.02, default: 0.35,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons'] } },
    { name: 'Blend mode', param: 'ghostfxRibbonBlend', type: 'select', default: 'additive',
      options: [
        { value: 'additive', label: 'Additive' },
        { value: 'lighten',  label: 'Lighten' },
        { value: 'glass',    label: 'Glass (alpha)' },
      ],
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons'] } },
    { name: 'Light azimuth', param: 'ghostfxLightAzimuth', type: 'slider', min: 0, max: 360, step: 1, default: 35,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons', 'liquid'] } },
    { name: 'Light elevation', param: 'ghostfxLightElevation', type: 'slider', min: -90, max: 90, step: 1, default: 55,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons', 'liquid'] } },
    { name: 'Light strength', param: 'ghostfxLightStrength', type: 'slider', min: 0, max: 2, step: 0.05, default: 0.9,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons', 'liquid'] } },
    { name: 'Ambient', param: 'ghostfxAmbient', type: 'slider', min: 0, max: 1, step: 0.02, default: 0.30,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons', 'liquid', 'spheres'] } },
    { name: 'Color amount', param: 'ghostfxRibbonColorAmount', type: 'slider', min: 0, max: 1, step: 0.02, default: 0.25,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons'] } },
    { name: 'Depth blur', param: 'ghostfxRibbonDof', type: 'slider', min: 0, max: 1, step: 0.02, default: 0.55,
      showWhen: { param: 'ghostfxScenePreset', values: ['ribbons'] } },

    // ── Spheres-only ──
    { name: 'Flow speed', param: 'ghostfxSpheresFlow', type: 'slider', min: 0.2, max: 3, step: 0.05, default: 1.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['spheres', 'orbs3d'] } },
    { name: 'Sphere size', param: 'ghostfxSpheresSize', type: 'slider', min: 0.4, max: 2.2, step: 0.05, default: 1.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['spheres', 'orbs3d'] } },
    { name: 'Fluid mass', param: 'ghostfxSpheresPuffs', type: 'slider', min: 0, max: 2, step: 0.05, default: 1.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['spheres'] } },
    { name: 'Palette', param: 'ghostfxSpheresPalette', type: 'select', default: 0,
      options: [
        { value: 0, label: 'Pastel (milk + aqua)' },
        { value: 1, label: 'Candy' },
        { value: 2, label: 'Ember' },
      ],
      showWhen: { param: 'ghostfxScenePreset', values: ['spheres'] } },

    // ── Liquid-only ──
    { name: 'Splat force', param: 'ghostfxLiquidSplatForce', type: 'slider', min: 0.2, max: 3.0, step: 0.05, default: 1.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid'] } },
    { name: 'Splat size', param: 'ghostfxLiquidSplatRadius', type: 'slider', min: 0.01, max: 0.20, step: 0.005, default: 0.08,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid'] } },
    { name: 'Dye fade', param: 'ghostfxLiquidDyeDecay', type: 'slider', min: 0.985, max: 1.0, step: 0.001, default: 0.995,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid'] } },
    { name: 'Fluid damping', param: 'ghostfxLiquidVelDecay', type: 'slider', min: 0.95, max: 1.0, step: 0.002, default: 0.992,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid'] } },
    { name: 'Bass drop rate', param: 'ghostfxLiquidBassRate', type: 'slider', min: 0, max: 2, step: 0.05, default: 1.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid'] } },
    { name: 'Swirl', param: 'ghostfxLiquidVorticity', type: 'slider', min: 0, max: 3, step: 0.05, default: 1.3,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid', 'quicksilver'] } },
    { name: 'Gloss', param: 'ghostfxLiquidGloss', type: 'slider', min: 0, max: 1, step: 0.02, default: 0.7,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid'] } },
    { name: 'Depth', param: 'ghostfxLiquidDepth', type: 'slider', min: 0.05, max: 1, step: 0.01, default: 0.35,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid'] } },
    { name: 'Bubbles', param: 'ghostfxLiquidBubbles', type: 'slider', min: 0, max: 2, step: 0.05, default: 1.0,
      showWhen: { param: 'ghostfxScenePreset', values: ['liquid'] } },

    // ── Global post-stack (all scenes) ──
    { name: 'Bloom intensity', param: 'ghostfxBloomIntensity', type: 'slider', min: 0, max: 3, step: 0.05, default: 1.4 },
    { name: 'Bloom threshold', param: 'ghostfxBloomThreshold', type: 'slider', min: 0, max: 2, step: 0.02, default: 0.45 },
    { name: 'Vignette', param: 'ghostfxVignette', type: 'slider', min: 0, max: 1, step: 0.02, default: 0.7 },
    { name: 'Exposure', param: 'ghostfxExposure', type: 'slider', min: -1, max: 1, step: 0.02, default: 0.1 },
    { name: 'Background opacity', param: 'ghostfxBgAlpha', type: 'slider', min: 0, max: 1, step: 0.01, default: GHOSTFX_DEFAULT_BG_ALPHA },
  ],
  defaultSourceParams: {
    ghostfxScenePreset: 'drift',
    ghostfxSensitivity: 1.4,
    ghostfxHueDriftSpeed: 0.15,
    ghostfxReactivity: 0.4,
    // Drift
    ghostfxVortexStrength: 2.0,
    ghostfxTrailIntensity: 1.0,
    ghostfxLatticeThreshold: 2.5,
    // Ribbons
    ghostfxRibbonWidth: 0.10,
    ghostfxRibbonSpawn: 1.0,
    ghostfxRibbonTranslucency: 0.35,
    ghostfxRibbonBlend: 'additive',
    ghostfxRibbonColorAmount: 0.25,
    ghostfxRibbonDof: 0.55,
    ghostfxSpheresFlow: 1.0,
    ghostfxSpheresSize: 1.0,
    ghostfxSpheresPuffs: 1.0,
    ghostfxSpheresPalette: 0,
    ghostfxLightAzimuth: 35,
    ghostfxLightElevation: 55,
    ghostfxLightStrength: 0.9,
    ghostfxAmbient: 0.30,
    // Liquid
    ghostfxLiquidSplatForce: 1.0,
    ghostfxLiquidSplatRadius: 0.08,
    ghostfxLiquidDyeDecay: 0.995,
    ghostfxLiquidVelDecay: 0.996,
    ghostfxLiquidBassRate: 1.0,
    ghostfxLiquidVorticity: 1.3,
    ghostfxLiquidGloss: 0.7,
    ghostfxLiquidDepth: 0.35,
    ghostfxLiquidBubbles: 1.0,
    // Post
    ghostfxBloomIntensity: 1.4,
    ghostfxBloomThreshold: 0.45,
    ghostfxVignette: 0.7,
    ghostfxExposure: 0.1,
    ghostfxBgAlpha: GHOSTFX_DEFAULT_BG_ALPHA,
    ghostfxFeedbackAmount: 0.35,
    ghostfxFeedbackZoom: 1.003,
  },
});

registerPlugin({
  id: 'ghostpilot',
  name: 'Ghost Pilot',
  description: 'Playable audio-built world — fly a neon canyon with a gamepad. Bass builds the terrain; beat-quantized verbs (pulse / flip / bloom / dive) land on the drop; let go and autopilot takes the wheel.',
  category: 'Generators',
  version: '0.1.0',
  author: 'Ghost Arcade',
  tier: 'free',
  icon: '🎮',
  previewCSS: 'linear-gradient(160deg, #03030a 0%, #0a1a3a 35%, #FF2bd0 70%, #18f0ff 100%)',
  effectType: 'ghostpilot',
  paramDefs: [
    { name: 'Audio drive', param: 'ghostpilotSensitivity', type: 'slider', min: 0.25, max: 4, step: 0.05, default: 1.4 },
    { name: 'Speed', param: 'ghostpilotSpeedScale', type: 'slider', min: 0.5, max: 2.5, step: 0.05, default: 1.0 },
    { name: 'Palette', param: 'ghostpilotHueBase', type: 'slider', min: 0, max: 1, step: 0.01, default: 0.0 },
    { name: 'Steer assist', param: 'ghostpilotSteerAssist', type: 'slider', min: 0, max: 1, step: 0.05, default: 1.0 },
    { name: 'Idle autopilot', param: 'ghostpilotAutopilot', type: 'toggle', default: true },
  ],
  defaultSourceParams: {
    ghostpilotSensitivity: 1.4,
    ghostpilotSpeedScale: 1.0,
    ghostpilotHueBase: 0.0,
    ghostpilotSteerAssist: 1.0,
    ghostpilotAutopilot: true,
  },
});

registerPlugin({
  id: 'hydra',
  name: 'Hydra',
  description: 'Live-codeable video synth — warping, feedback, audio-reactive sketches',
  category: 'Generators',
  version: '1.0.0',
  // Wrapper around hydra-synth; Ghost Arcade adds the layer integration,
  // panel UI, and the curated starter sketch library. All rendering and
  // the sketch DSL is hydra's.
  author: 'Ghost Arcade (integration)',
  poweredBy: {
    engine: 'hydra-synth',
    authors: 'Olivia Jack',
    url: 'https://github.com/ojack/hydra',
    license: 'AGPL-3.0',
  },
  tier: 'free',
  icon: '🌊',
  previewCSS: 'linear-gradient(135deg, #050508, #FF6B6B 35%, #FF8585 70%, #050508)',
  effectType: 'hydra',
  paramDefs: [
    // Sketch picker + transport live in the custom HydraPanel (preset
    // browser, next/prev/random, favorites). Only the global knobs that
    // make sense as flat sliders live here.
    { name: 'Sensitivity', param: 'hydraSensitivity', type: 'slider', min: 0.25, max: 6, step: 0.05, default: 1.5 },
    { name: 'Background opacity', param: 'hydraBgAlpha', type: 'slider', min: 0, max: 1, step: 0.01, default: 1.0 },
  ],
  defaultSourceParams: {
    hydraSketchName: 'Welcome',
    hydraSketchCode: 'osc(20, 0.1, 1.4).rotate(0.1).out()',
    hydraSensitivity: 1.5,
    hydraBgAlpha: 1.0,
  },
});

registerPlugin({
  id: 'audiomotion',
  name: 'AudioMotion',
  description: 'High-resolution spectrum analyzer — octave bands, radial, LED meters, line / area modes',
  category: 'Generators',
  version: '1.0.0',
  // Wrapper around audiomotion-analyzer; all rendering work is the
  // upstream library's. Ghost Arcade only adds the layer integration.
  author: 'Ghost Arcade (integration)',
  poweredBy: {
    engine: 'audioMotion-analyzer',
    authors: 'Henrique Vianna',
    url: 'https://github.com/hvianna/audioMotion-analyzer',
    license: 'AGPL-3.0',
  },
  tier: 'free',
  icon: '📊',
  previewCSS: 'linear-gradient(135deg, #050508, #FF6B6B 40%, #FF8585 75%, #050508)',
  effectType: 'audiomotion',
  paramDefs: [
    { name: 'Mode', param: 'audiomotionMode', type: 'select', default: 4,
      options: [
        { value: 0, label: 'Discrete' },
        { value: 1, label: '1/24 Oct' },
        { value: 2, label: '1/12 Oct' },
        { value: 3, label: '1/8 Oct' },
        { value: 4, label: '1/6 Oct' },
        { value: 5, label: '1/4 Oct' },
        { value: 6, label: '1/3 Oct' },
        { value: 7, label: '1/2 Oct' },
        { value: 8, label: 'Full Oct' },
        { value: 10, label: 'Line' },
        { value: 11, label: 'Area' },
      ]},
    { name: 'Gradient', param: 'audiomotionGradient', type: 'select', default: 'orangered',
      options: [
        { value: 'classic',   label: 'Classic' },
        { value: 'prism',     label: 'Prism' },
        { value: 'rainbow',   label: 'Rainbow' },
        { value: 'orangered', label: 'Orange-Red' },
        { value: 'steelblue', label: 'Steel Blue' },
      ]},
    { name: 'Radial', param: 'audiomotionRadial', type: 'toggle', default: false },
    { name: 'Flip vertical', param: 'audiomotionFlipY', type: 'toggle', default: false },
    { name: 'Bar style', param: 'audiomotionBarStyle', type: 'select', default: 'normal',
      options: [
        { value: 'normal',  label: 'Normal' },
        { value: 'led',     label: 'LED' },
        { value: 'lumi',    label: 'Lumi' },
        { value: 'alpha',   label: 'Alpha' },
        { value: 'outline', label: 'Outline' },
      ]},
    { name: 'Show peaks (bars)', param: 'audiomotionShowPeaks', type: 'toggle', default: true },
    { name: 'Peak line (line/area)', param: 'audiomotionPeakLine', type: 'toggle', default: false },
    { name: 'Mirror', param: 'audiomotionMirror', type: 'select', default: 0,
      options: [
        { value: -1, label: 'Left' },
        { value: 0,  label: 'Off' },
        { value: 1,  label: 'Right' },
      ]},
    { name: 'Reflex', param: 'audiomotionReflexRatio', type: 'slider', min: 0, max: 0.9, step: 0.05, default: 0 },
    { name: 'Bar spacing', param: 'audiomotionBarSpace', type: 'slider', min: 0, max: 1, step: 0.02, default: 0.1 },
    { name: 'Min freq (Hz)', param: 'audiomotionMinFreq', type: 'slider', min: 20, max: 500, step: 5, default: 30 },
    { name: 'Max freq (Hz)', param: 'audiomotionMaxFreq', type: 'slider', min: 2000, max: 22000, step: 100, default: 16000 },
    { name: 'Sensitivity', param: 'audiomotionSensitivity', type: 'select', default: 1,
      options: [
        { value: 0, label: 'Low' },
        { value: 1, label: 'Normal' },
        { value: 2, label: 'High' },
      ]},
    { name: 'Smoothing', param: 'audiomotionSmoothing', type: 'slider', min: 0, max: 0.99, step: 0.01, default: 0.5 },
    { name: 'Background opacity', param: 'audiomotionBgAlpha', type: 'slider', min: 0, max: 1, step: 0.01, default: 1.0 },
  ],
  defaultSourceParams: {
    audiomotionMode: 4,
    audiomotionGradient: 'orangered',
    audiomotionRadial: false,
    audiomotionBarStyle: 'normal',
    audiomotionPeakLine: false,
    audiomotionShowPeaks: true,
    audiomotionMirror: 0,
    audiomotionFlipY: false,
    audiomotionReflexRatio: 0,
    audiomotionBarSpace: 0.1,
    audiomotionMinFreq: 30,
    audiomotionMaxFreq: 16000,
    audiomotionSensitivity: 1,
    audiomotionSmoothing: 0.5,
    audiomotionBgAlpha: 1.0,
  },
});

registerPlugin({
  id: 'particles3d',
  name: 'Particles3D',
  description: '3D particle system with PBR lighting and bloom',
  category: 'Generators',
  version: '1.0.0',
  author: 'Ghost Arcade',
  tier: 'pro',
  icon: '✨',
  previewCSS: 'linear-gradient(135deg, #0a0a2e, #6366f1 30%, #ec4899 60%, #0a0a2e)',
  effectType: 'particles',
  paramDefs: [
    { name: 'Mode', param: 'particleMode', type: 'select', default: 0,
      options: [
        { value: 0, label: 'Spheres' },
        { value: 1, label: 'Tendrils' },
        { value: 2, label: 'Voxels' },
        { value: 3, label: 'Point Cloud' },
      ]},
    { name: 'Material', param: 'particleMaterial', type: 'select', default: 0,
      options: [
        { value: 0, label: 'Chrome' },
        { value: 1, label: 'Glass' },
        { value: 2, label: 'Neon' },
        { value: 3, label: 'Wire' },
        { value: 4, label: 'Soft' },
      ]},
    { name: 'Count', param: 'particleCount', type: 'slider', min: 100, max: 10000, step: 100, default: 3000 },
    { name: 'Size', param: 'particleSize', type: 'slider', min: 0.1, max: 3.0, step: 0.05, default: 0.8 },
    { name: 'Speed', param: 'particleSpeed', type: 'slider', min: 0, max: 10, step: 0.1, default: 2.0 },
    { name: 'Gravity', param: 'particleGravity', type: 'slider', min: -5, max: 5, step: 0.1, default: -0.5 },
    { name: 'Turbulence', param: 'particleTurbulence', type: 'slider', min: 0, max: 10, step: 0.1, default: 2.0 },
    { name: 'Vortex', param: 'particleVortex', type: 'slider', min: 0, max: 10, step: 0.1, default: 1.0 },
    { name: 'Drag', param: 'particleDrag', type: 'slider', min: 0.9, max: 1.0, step: 0.005, default: 0.98 },
    { name: 'Mouse force', param: 'particleMouseForce', type: 'slider', min: 0, max: 200, step: 1, default: 50 },
    { name: 'Mouse radius', param: 'particleMouseRadius', type: 'slider', min: 1, max: 50, step: 0.5, default: 15 },
    { name: 'Emission', param: 'particleEmission', type: 'slider', min: 0, max: 10, step: 0.1, default: 2.0 },
    { name: 'Bloom', param: 'particleBloom', type: 'slider', min: 0, max: 2, step: 0.05, default: 0.6 },
    { name: 'Bloom threshold', param: 'particleBloomThreshold', type: 'slider', min: 0, max: 1, step: 0.05, default: 0.35 },
    { name: 'Color A', param: 'particleColorA', type: 'color', default: [0.2, 0.5, 1.0] },
    { name: 'Color B', param: 'particleColorB', type: 'color', default: [1.0, 0.3, 0.8] },
    { name: 'Color C', param: 'particleColorC', type: 'color', default: [0.3, 1.0, 0.5] },
    { name: 'Color mode', param: 'particleColorMode', type: 'select', default: 0,
      options: [
        { value: 0, label: 'Tri-color' },
        { value: 1, label: 'Rainbow' },
        { value: 2, label: 'Monochrome' },
        { value: 3, label: 'Temperature' },
        { value: 4, label: 'Pulse' },
      ]},
    { name: 'Connectors', param: 'particleConnectors', type: 'toggle', default: false },
    { name: 'Connector distance', param: 'particleConnectorDist', type: 'slider', min: 1, max: 20, step: 0.5, default: 5 },
    { name: 'Connector opacity', param: 'particleConnectorOpacity', type: 'slider', min: 0, max: 1, step: 0.05, default: 0.4 },
    { name: 'Spotlights', param: 'particleLightCount', type: 'slider', min: 0, max: 3, step: 1, default: 3 },
    { name: 'Spot intensity', param: 'particleLightIntensity', type: 'slider', min: 0, max: 20, step: 0.5, default: 4.0 },
    { name: 'Spot orbit speed', param: 'particleLightOrbitSpeed', type: 'slider', min: 0, max: 3, step: 0.05, default: 0.5 },
    { name: 'Spot cone width', param: 'particleLightConeAngle', type: 'slider', min: 0.1, max: 1.2, step: 0.05, default: 0.6 },
    { name: 'Spot color A', param: 'particleLightColorA', type: 'color', default: [0.3, 0.5, 1.0] },
    { name: 'Spot color B', param: 'particleLightColorB', type: 'color', default: [1.0, 0.3, 0.6] },
    { name: 'Ambient', param: 'particleAmbient', type: 'slider', min: 0, max: 1, step: 0.05, default: 0.35 },
    { name: 'Auto rotate', param: 'particleAutoRotate', type: 'toggle', default: true },
    { name: 'Rotation speed', param: 'particleRotationSpeed', type: 'slider', min: 0, max: 2, step: 0.01, default: 0.15 },
  ],
  defaultSourceParams: {
    particleMode: 0,
    particleCount: 3000,
    particleSize: 0.8,
    particleSpeed: 2.0,
    particleGravity: -0.5,
    particleTurbulence: 2.0,
    particleVortex: 1.0,
    particleDrag: 0.98,
    particleMouseForce: 50,
    particleMouseRadius: 15,
    particleEmission: 2.0,
    particleBloom: 0.6,
    particleBloomThreshold: 0.35,
    particleMaterial: 0,
    particleColorA: [0.2, 0.5, 1.0],
    particleColorB: [1.0, 0.3, 0.8],
    particleColorC: [0.3, 1.0, 0.5],
    particleColorMode: 0,
    particleTextureUrl: '',
    particleConnectors: false,
    particleConnectorDist: 5,
    particleConnectorOpacity: 0.4,
    particleLightCount: 3,
    particleLightIntensity: 4.0,
    particleLightOrbitSpeed: 0.5,
    particleLightConeAngle: 0.6,
    particleLightColorA: [0.3, 0.5, 1.0],
    particleLightColorB: [1.0, 0.3, 0.6],
    particleAmbient: 0.35,
    particleAutoRotate: true,
    particleRotationSpeed: 0.15,
  },
});

// ─── Audio Lab — its visual voices as one picture ───────────────────────
// Its controls are the studio itself (open it from the clip or the layer);
// the instance holds the voices, their sounds, looks and levels.
registerPlugin({
  id: STUDIO_PLUGIN_ID,
  addon: 'addon.audio-lab',
  name: 'Audio Lab',
  description: 'Visuals that follow the music: a stack of voices, each following one sound (the kick, the bass, the chords), mixed into one picture. Load a scene and change voices in Audio Lab.',
  category: 'Generators',
  version: '1.0.0',
  author: 'Ghost Arcade',
  tier: 'free',
  icon: '♫',
  previewCSS: 'linear-gradient(135deg, #070707, #1a2340 45%, #ff2a1a 70%, #070707)',
  effectType: 'music-studio',
  paramDefs: [],
  // A fresh voice list for every instance: clips and layers never share one.
  get defaultSourceParams() { return defaultStudioSource(); },
});

// ─── Analog Synth — a video synthesizer, stock (free) ─────────────────
// Three raster oscillators, a mixer, feedback and a tube finish, drawn by
// the native core. Every control is a plain parameter, so MIDI learn,
// presets and Timeline lines reach all of them.
registerPlugin({
  id: 'analog-synth',
  name: 'Analog Synth',
  description: 'A video synthesizer. Three oscillators draw across the picture like a beam, locked into bands or drifting free, bent by each other, the music and their own feedback, and finished like a tube.',
  category: 'Generators',
  version: '1.0.0',
  author: 'Ghost Arcade',
  tier: 'pro',
  icon: '◉',
  previewCSS: 'repeating-linear-gradient(0deg, rgba(0,0,0,.35) 0 1px, transparent 1px 3px), linear-gradient(120deg, #ff2d6f, #3a5bff 40%, #2dffb0 70%, #ffe14a)',
  effectType: 'videosynth',
  paramDefs: VIDEOSYNTH_PARAMS.map((p) => ({
    name: `${p.group} · ${p.label}`,
    param: p.key,
    type: p.options ? 'select' : 'slider',
    ...(p.options ? { options: p.options.map((label, value) => ({ value, label })) } : { min: p.min, max: p.max, step: p.step }),
    default: p.default,
  })),
  defaultSourceParams: { ...VIDEOSYNTH_DEFAULTS },
});

// ─── HandFX — GPU hand, body and face performance instrument ──────────
registerPlugin({
  id: 'handfx',
  name: 'HandFX',
  description: 'Perform with your hands, your whole body or your face. Half a million particles follow every move: a body made of sparks, a fluid you stir, a face that shatters. Rehearse without a camera.',
  category: 'Generators',
  version: '0.5.0',
  author: 'Ghost Arcade (original) · MediaPipe by Google (Apache-2.0) · Dancer loops: AIST++ (CC BY 4.0), CMU Graphics Lab Motion Capture Database',
  tier: 'free',
  icon: '✋',
  previewCSS: 'radial-gradient(circle at 30% 50%, #FF6B6B 0%, transparent 30%), radial-gradient(circle at 70% 50%, #ff80c0 0%, transparent 30%), #0a0a10',
  effectType: 'handfx',
  paramDefs: [
    { name: 'Mode', param: 'handfxMode', type: 'select', default: 'bridge',
      options: [
        { value: 'bridge', label: 'Energy Bridge' },
        { value: 'orbit', label: 'Orbital Field' },
        { value: 'lasers', label: 'Laser Fan' },
        { value: 'portal', label: 'Star Portal' },
        { value: 'web', label: 'Electric Web' },
        { value: 'silk', label: 'Silk Flow' },
        { value: 'trails',   label: 'Paint (velocity brushstrokes + sparks)' },
        { value: 'aurora',   label: 'Ink (drifting smoke blobs)' },
        { value: 'bursts',   label: 'Pinch Spray (continuous from pinch)' },
        { value: 'skeleton', label: 'Neon Skeleton' },
        { value: 'panel',    label: 'Panel (set blend → Difference to invert)' },
        { value: 'bodyswarm', label: 'Body: Particle Body' },
        { value: 'bodyflow', label: 'Body: Force Field' },
        { value: 'bodyaura', label: 'Body: Aura' },
        { value: 'facemask', label: 'Face: Mask' },
        { value: 'facestream', label: 'Face: Breath' },
        // Drawn by Apparition (forge/apparitionFx.ts).
        { value: 'phantom', label: 'Phantom hands', engine: 'apparition' },
        { value: 'arcs', label: 'Arc conduit', engine: 'apparition' },
        { value: 'comet', label: 'Comet silk', engine: 'apparition' },
        { value: 'searchlights', label: 'Searchlights', engine: 'apparition' },
        { value: 'singularity', label: 'Singularity', engine: 'apparition' },
        { value: 'smoke', label: 'Ink smoke', engine: 'apparition' },
        { value: 'phantombody', label: 'Body: Phantom', engine: 'apparition' },
        { value: 'bodywaves', label: 'Body: Wave shedding', engine: 'apparition' },
        { value: 'bodyribbons', label: 'Body: Light ribbons', engine: 'apparition' },
        { value: 'bodyecho', label: 'Body: Time echo', engine: 'apparition' },
        { value: 'bodydust', label: 'Body: Dust dancer', engine: 'apparition' },
      ]},
    { name: 'Input', param: 'handfxInput', type: 'select', default: 'live', options: [
      { value: 'live', label: 'Live camera' }, { value: 'demo', label: 'Rehearsal · no camera' },
      { value: 'dancer', label: 'Dancer loop' },
    ]},
    // ── Dancer loop (dancer/dancerSource.ts) ──
    { name: 'Dancer', param: 'handfxDancer', type: 'select', default: DEFAULT_DANCER, options: [
      ...DANCER_LIBRARY.map((d) => ({ value: d.id, label: d.name })),
      { value: 'imported', label: 'Imported motion' },
    ], showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Tempo', param: 'handfxDancerTempo', type: 'select', default: 'beat', options: [
      { value: 'beat', label: 'Lock to the beat' }, { value: 'free', label: 'Own speed' },
    ], showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Bars', param: 'handfxDancerBars', type: 'select', default: 'auto', options: [
      { value: 'auto', label: 'Nearest' }, { value: '1', label: '1 bar' }, { value: '2', label: '2 bars' },
      { value: '4', label: '4 bars' }, { value: '8', label: '8 bars' },
    ], showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Speed', param: 'handfxDancerSpeed', type: 'slider', min: 0.25, max: 2, step: 0.01, default: 1,
      showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Position X', param: 'handfxDancerX', type: 'slider', min: -1, max: 1, step: 0.01, default: 0,
      showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Position Y', param: 'handfxDancerY', type: 'slider', min: -1, max: 1, step: 0.01, default: 0,
      showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Size', param: 'handfxDancerSize', type: 'slider', min: 0.2, max: 1.6, step: 0.01, default: 0.75,
      showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Facing', param: 'handfxDancerFacing', type: 'slider', min: -180, max: 180, step: 1, default: 0,
      showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Mirror', param: 'handfxDancerMirror', type: 'toggle', default: false,
      showWhen: { param: 'handfxInput', values: ['dancer'] } },
    { name: 'Body', param: 'handfxBody', type: 'select', default: 'auto',
      options: BODY_OPTIONS.map(([value, label]) => ({ value, label })),
      showWhen: { param: 'handfxMode', values: ['phantombody', 'bodywaves', 'bodyribbons', 'bodyecho', 'bodydust'] } },
    { name: 'Palette', param: 'handfxPalette', type: 'select', default: 'ocean', options: [
      { value: 'ocean', label: 'Deep Ocean' }, { value: 'ember', label: 'Ember Gold' },
      { value: 'orchid', label: 'Ultraviolet' }, { value: 'acid', label: 'Acid Green' },
      { value: 'white', label: 'Pure Light' }, { value: 'coral', label: 'Coral' },
      { value: 'cyan', label: 'Ice' }, { value: 'rainbow', label: 'Spectrum' },
      { value: 'legacy', label: 'Original mode colors' },
    ]},
    { name: 'Brightness', param: 'handfxBrightness', type: 'slider', min: 0, max: 2, step: 0.01, default: 1 },
    { name: 'Audio response', param: 'handfxAudioResponse', type: 'slider', min: 0, max: 2, step: 0.01, default: 0.65 },
    { name: 'Field size', param: 'handfxScale', type: 'slider', min: 0.3, max: 3, step: 0.01, default: 1,
      showWhen: { param: 'handfxMode', values: ['bridge','orbit','lasers','portal','web','silk','bodyswarm','bodyflow','bodyaura', 'phantom', 'phantombody', 'searchlights', 'singularity', 'smoke', 'bodywaves', 'bodyecho', 'bodydust'] } },
    // ── Body and face modes ──
    { name: 'Particles', param: 'handfxQuality', type: 'select', default: 'high', options: [
      { value: 'low', label: '130 thousand' }, { value: 'medium', label: '260 thousand' },
      { value: 'high', label: '520 thousand' }, { value: 'ultra', label: '1 million' }, { value: 'max', label: '2 million' },
    ], showWhen: { param: 'handfxMode', values: ['bodyswarm', 'bodyflow', 'bodyaura', 'facemask', 'facestream', 'phantom', 'phantombody', 'singularity', 'bodywaves', 'bodyecho', 'bodydust'] } },
    { name: 'Trails', param: 'handfxTrails', type: 'slider', min: 0, max: 1, step: 0.01, default: 0.5,
      showWhen: { param: 'handfxMode', values: ['bodyswarm', 'bodyflow', 'bodyaura', 'facemask', 'facestream', 'phantom', 'phantombody', 'smoke', 'bodywaves', 'bodyecho', 'bodydust'] } },
    { name: 'Swirl', param: 'handfxSwirl', type: 'slider', min: 0, max: 1, step: 0.01, default: 0.5,
      showWhen: { param: 'handfxMode', values: ['bodyswarm', 'bodyflow', 'bodyaura', 'facemask', 'facestream', 'phantom', 'phantombody', 'singularity', 'smoke', 'bodywaves', 'bodyecho', 'bodydust'] } },
    { name: 'Strands / rings', param: 'handfxDetail', type: 'slider', min: 1, max: 8, step: 1, default: 5,
      showWhen: { param: 'handfxMode', values: ['bridge','orbit','portal','silk'] } },
    { name: 'Show camera', param: 'handfxCameraOn', type: 'toggle', default: true },
    { name: 'Camera opacity', param: 'handfxCameraOpacity', type: 'slider', min: 0, max: 1, step: 0.01, default: 1 },
    { name: 'Smoothing', param: 'handfxSmoothing', type: 'slider', min: 0, max: 1, step: 0.01, default: 0.15 },
    { name: 'Predict ahead (ms)', param: 'handfxPredictMs', type: 'slider', min: 0, max: 40, step: 1, default: 18 },
    { name: 'Background opacity', param: 'handfxBgAlpha', type: 'slider', min: 0, max: 1, step: 0.01, default: 0.0 },
    // ── Panel ──
    { name: 'Panel opacity', param: 'handfxPanelOpacity', type: 'slider', min: 0, max: 1, step: 0.01, default: 1.0,
      showWhen: { param: 'handfxMode', values: ['panel'] } },
    { name: 'Panel padding', param: 'handfxPanelPadding', type: 'slider', min: 0, max: 0.2, step: 0.005, default: 0.04,
      showWhen: { param: 'handfxMode', values: ['panel'] } },
    { name: 'Panel corner radius', param: 'handfxPanelCornerRadius', type: 'slider', min: 0, max: 0.1, step: 0.005, default: 0.02,
      showWhen: { param: 'handfxMode', values: ['panel'] } },

    // ── Paint (mode: 'trails') ──
    { name: 'Paint color', param: 'handfxTrailColorMode', type: 'select', default: 'rainbow',
      options: [
        { value: 'rainbow', label: 'Rainbow (per finger)' },
        { value: 'coral',   label: 'Coral' },
        { value: 'cyan',    label: 'Cyan' },
        { value: 'white',   label: 'White' },
      ],
      showWhen: { param: 'handfxMode', values: ['trails'] } },
    { name: 'Linger', param: 'handfxTrailFade', type: 'slider', min: 0.9, max: 0.999, step: 0.001, default: 0.985,
      showWhen: { param: 'handfxMode', values: ['trails', 'comet', 'bodyribbons'] } },
    { name: 'Stroke width', param: 'handfxTrailThickness', type: 'slider', min: 1, max: 8, step: 0.5, default: 3,
      showWhen: { param: 'handfxMode', values: ['trails', 'bridge', 'orbit', 'lasers', 'web', 'silk', 'arcs', 'comet', 'bodyribbons'] } },
    { name: 'Velocity → width', param: 'handfxTrailVelocityScale', type: 'slider', min: 0, max: 3, step: 0.05, default: 1.5,
      showWhen: { param: 'handfxMode', values: ['trails'] } },
    { name: 'Spark density', param: 'handfxTrailSparkDensity', type: 'slider', min: 0, max: 2, step: 0.05, default: 0.5,
      showWhen: { param: 'handfxMode', values: ['trails'] } },
    { name: 'Flow strength', param: 'handfxTrailFlowStrength', type: 'slider', min: 0, max: 2, step: 0.05, default: 0.7,
      showWhen: { param: 'handfxMode', values: ['trails'] } },

    // ── Ink (mode: 'aurora') ──
    { name: 'Ink color', param: 'handfxInkColorMode', type: 'select', default: 'coral',
      options: [
        { value: 'rainbow', label: 'Rainbow (per finger)' },
        { value: 'coral',   label: 'Coral' },
        { value: 'cyan',    label: 'Cyan' },
        { value: 'white',   label: 'White' },
      ],
      showWhen: { param: 'handfxMode', values: ['aurora'] } },
    { name: 'Blob size', param: 'handfxInkSize', type: 'slider', min: 10, max: 120, step: 2, default: 55,
      showWhen: { param: 'handfxMode', values: ['aurora'] } },
    { name: 'Blob opacity', param: 'handfxInkOpacity', type: 'slider', min: 0, max: 1, step: 0.01, default: 0.28,
      showWhen: { param: 'handfxMode', values: ['aurora'] } },
    { name: 'Drift speed', param: 'handfxInkDrift', type: 'slider', min: 0, max: 3, step: 0.05, default: 1.0,
      showWhen: { param: 'handfxMode', values: ['aurora'] } },

    // ── Skeleton ──
    { name: 'Skeleton glow', param: 'handfxSkeletonGlow', type: 'slider', min: 0, max: 3, step: 0.1, default: 1.5,
      showWhen: { param: 'handfxMode', values: ['skeleton'] } },

    // ── Pinch Spray (mode: 'bursts') ──
    { name: 'Spray color', param: 'handfxSprayColorMode', type: 'select', default: 'rainbow',
      options: [
        { value: 'rainbow', label: 'Rainbow' },
        { value: 'coral',   label: 'Coral' },
        { value: 'cyan',    label: 'Cyan' },
        { value: 'white',   label: 'White' },
      ],
      showWhen: { param: 'handfxMode', values: ['bursts'] } },
    { name: 'Spray intensity', param: 'handfxSprayIntensity', type: 'slider', min: 0.1, max: 3, step: 0.05, default: 1.5,
      showWhen: { param: 'handfxMode', values: ['bursts'] } },
    { name: 'Pinch threshold', param: 'handfxSprayThreshold', type: 'slider', min: 0.05, max: 0.5, step: 0.01, default: 0.25,
      showWhen: { param: 'handfxMode', values: ['bursts'] } },
  ],
  defaultSourceParams: {
    handfxMode: 'bridge',
    handfxInput: 'live',
    handfxDancer: DEFAULT_DANCER,
    handfxDancerTempo: 'beat',
    handfxDancerBars: 'auto',
    handfxDancerSpeed: 1,
    handfxDancerX: 0,
    handfxDancerY: 0,
    handfxDancerSize: 0.75,
    handfxDancerFacing: 0,
    handfxDancerMirror: false,
    handfxBody: 'auto',
    handfxPalette: 'ocean',
    handfxBrightness: 1,
    handfxScale: 1,
    handfxDetail: 5,
    handfxAudioResponse: 0.65,
    handfxQuality: 'high',
    handfxTrails: 0.5,
    handfxSwirl: 0.5,
    handfxCameraOn: true,
    handfxSmoothing: 0.15,
    handfxPredictMs: 18,
    handfxShowHelp: true,
    handfxBgAlpha: 0.0,
    handfxShowCamera: false,
    handfxCameraOpacity: 1,
    handfxPanelColor: '#FFFFFF',
    handfxPanelOpacity: 1.0,
    handfxPanelPadding: 0.04,
    handfxPanelCornerRadius: 0.02,
    handfxTrailFade: 0.985,
    handfxTrailColorMode: 'rainbow',
    handfxTrailThickness: 3,
    handfxTrailVelocityScale: 1.5,
    handfxTrailSparkDensity: 0.5,
    handfxTrailFlowStrength: 0.7,
    handfxInkColorMode: 'coral',
    handfxInkSize: 55,
    handfxInkOpacity: 0.28,
    handfxInkDrift: 1.0,
    handfxSkeletonColor: '#FF6B6B',
    handfxSkeletonGlow: 1.5,
    handfxSprayColorMode: 'rainbow',
    handfxSprayIntensity: 1.5,
    handfxSprayThreshold: 0.25,
  },
});
