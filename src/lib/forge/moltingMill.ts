import { forgeSmoke, smokeControls } from './forgeSmoke';
import { softLooks, surfaceControls, surfaceParams, type SurfaceDefaults } from './forgeSurface';
import type { GpuShaderDef, ParamControl } from '$lib/renderer/gpuShaderTypes';
import { deriveDefaults } from '$lib/renderer/gpuShaderTypes';
import { APPARITION_CATEGORY } from './apparition';
import { goboControls, withGobos } from './forgeGobo';
import { apparitionControlsFor, apparitionFinish, apparitionOptics } from './apparitionLook';

// Even with the glass marked reactive, TAA leaves the core and its foils
// about 14% darker (mean luma 62 -> 53), past the 2% a default may move,
// and without TAA the chrome would mirror that sparkle: both off unless asked.
const LOOK_DEFAULTS = { taa: false, reflections: 0 };

// The scene's own finish: the Surface group starts here and sends only what changes.
const SURFACE: SurfaceDefaults = { color: [208, 214, 221], metal: 1, rough: 0.085, glaze: 0.3 };
const controls: ParamControl[] = [
  { kind: 'slider', group: 'Molting', key: 'speed', label: 'Speed', min: 0, max: 2, step: 0.01, default: 1.08 },
  { kind: 'slider', group: 'Molting', key: 'pressure', label: 'Pressure', min: 0, max: 1, step: 0.01, default: 0.43 },
  { kind: 'slider', group: 'Molting', key: 'fracture', label: 'Fracture', min: 0, max: 1, step: 0.01, default: 0.65 },
  { kind: 'slider', group: 'Molting', key: 'memory', label: 'Memory', min: 0, max: 1, step: 0.01, default: 0.65 },
  { kind: 'slider', group: 'Molting', key: 'cohesion', label: 'Cohesion', min: 0, max: 1, step: 0.01, default: 0.76 },
  { kind: 'slider', group: 'Molting', key: 'regrowth', label: 'Regeneration', min: 0, max: 1, step: 0.01, default: 0.54 },
  { kind: 'slider', group: 'Molting', key: 'sweep', label: 'Sweep', min: 0, max: 2, step: 0.01, default: 0.96 },
  { kind: 'select', group: 'Core', key: 'detail', label: 'Glass detail', default: 'full', options: [
    { value: 'live', label: 'Live · 96³' }, { value: 'balanced', label: 'Balanced · 128³' },
    { value: 'full', label: 'Full · 144³' },
  ] },
  { kind: 'select', group: 'Core', key: 'core', label: 'Form', default: 'lattice', options: [
    { value: 'lattice', label: 'Gyroid' }, { value: 'blobs', label: 'Blobs' },
    { value: 'fold', label: 'Octahedral fractal' }, { value: 'still', label: 'Original glass' },
  ] },
  // Scales the Gyroid, Blobs and Fractal cores about their hub; the strands root on the new skin.
  { kind: 'slider', group: 'Core', key: 'coreSize', label: 'Core size', min: 0.5, max: 1.5, step: 0.01, default: 1,
    showWhenAny: [{ core: 'lattice' }, { core: 'blobs' }, { core: 'fold' }] },
  { kind: 'slider', group: 'Core', key: 'rotation', label: 'Rotation', min: -2, max: 2, step: 0.01, default: 0.49 },
  { kind: 'slider', group: 'Core', key: 'evolution', label: 'Evolution', min: 0, max: 1, step: 0.01, default: 0.61 },
  { kind: 'slider', group: 'Material', key: 'thickness', label: 'Tendril thickness', min: 0, max: 14, step: 0.1, default: 3.4 },
  { kind: 'slider', group: 'Material', key: 'foil', label: 'Foil width', min: 0, max: 2, step: 0.01, default: 0.94 },
  { kind: 'slider', group: 'Material', key: 'length', label: 'Strand length', min: 0.1, max: 3, step: 0.01, default: 1 },
  { kind: 'slider', group: 'Material', key: 'wire', label: 'Wire density', min: 0, max: 1, step: 0.01, default: 0.24 },
  { kind: 'slider', group: 'Material', key: 'current', label: 'Current', min: 0, max: 2, step: 0.01, default: 1.24 },
  { kind: 'color', group: 'Material', key: 'accent', label: 'Filament', default: [185, 255, 14] },
  { kind: 'toggle', group: 'Emitter', key: 'emit', label: 'Mirror spheres', default: false },
  { kind: 'slider', group: 'Emitter', key: 'beads', label: 'Sphere count', min: 1, max: 64, step: 1, default: 32 },
  { kind: 'slider', group: 'Emitter', key: 'radius', label: 'Radius', min: 0.005, max: 0.15, step: 0.005, default: 0.055 },
  { kind: 'color', group: 'Lighting', key: 'spotColor', label: 'Spot color', default: [255, 239, 214] },
  { kind: 'slider', group: 'Lighting', key: 'cone', label: 'Cone width (°)', min: 10, max: 150, step: 1, default: 108 },
  { kind: 'slider', group: 'Lighting', key: 'reach', label: 'Spot reach (m)', min: 0.25, max: 7, step: 0.05, default: 2.4 },
  { kind: 'slider', group: 'Lighting', key: 'lamp', label: 'Spot power', min: 0, max: 2, step: 0.01, default: 0.43 },
  { kind: 'slider', group: 'Lighting', key: 'lampX', label: 'Spot X', min: -2, max: 2, step: 0.01, default: 1.16 },
  { kind: 'slider', group: 'Lighting', key: 'lampY', label: 'Spot height', min: 0, max: 2.5, step: 0.01, default: 1.32 },
  { kind: 'slider', group: 'Lighting', key: 'lampZ', label: 'Spot depth', min: -6, max: 6, step: 0.01, default: 0.69 },
  { kind: 'slider', group: 'Lighting', key: 'smoke', label: 'Haze', min: 0, max: 0.15, step: 0.001, default: 0.012 },
  ...smokeControls,
  ...goboControls(['Key', 'Cool fill', 'Lamp']),
  ...surfaceControls(SURFACE),
  ...apparitionControlsFor(LOOK_DEFAULTS),
  { kind: 'slider', group: 'Camera', key: 'cameraX', label: 'Camera X', min: -2.5, max: 2.5, step: 0.01, default: 0 },
  { kind: 'slider', group: 'Camera', key: 'cameraY', label: 'Camera Y', min: -1.5, max: 1.5, step: 0.01, default: 0 },
  { kind: 'slider', group: 'Camera', key: 'cameraRoll', label: 'Camera roll (°)', min: -360, max: 360, step: 0.1, default: 0 },
  { kind: 'slider', group: 'Camera', key: 'focus', label: 'Focus (m)', min: 1, max: 5, step: 0.01, default: 2.94 },
  { kind: 'slider', group: 'Camera', key: 'aperture', label: 'Aperture (f-stop)', min: 0.7, max: 16, step: 0.1, default: 3.2 },
  { kind: 'slider', group: 'Camera', key: 'lens', label: 'Lens', min: 26, max: 100, step: 1, default: 58 },
  { kind: 'slider', group: 'Camera', key: 'angle', label: 'Orbit', min: -1.4, max: 1.4, step: 0.01, default: 0.18 },
  { kind: 'slider', group: 'Camera', key: 'bloom', label: 'Bloom', min: 0, max: 0.6, step: 0.01, default: 0.024 },
  { kind: 'slider', group: 'Camera', key: 'exposure', label: 'Exposure', min: 0.1, max: 3, step: 0.01, default: 1 },
];

export const millDef: GpuShaderDef = {
  id: 'forge-mill', label: 'Molting Mill', category: APPARITION_CATEGORY,
  description: 'Glass sheds its skin in waves of twisted metal. Drive Pressure from audio and pull Fracture back to let the strands return.',
  paramSchema: controls, defaultParams: deriveDefaults(controls), nativeOnly: true, needsSource: false, exactLoop: true,
  looks: [
    { id: 'wake', label: 'Undertow', params: { core: 'lattice', sweep: 0.96, emit: false } },
    { id: 'mercury', label: 'Mercury', params: { core: 'blobs', evolution: 0.96, emit: true, thickness: 5.5, foil: 0.3, focus: 2.72, aperture: 2.4, wire: 0.17, sweep: 1.16 } },
    { id: 'cleave', label: 'Cleavage', params: { core: 'fold', lens: 48, rotation: 0.38, thickness: 2.6, foil: 0.27, smoke: 0.023, lamp: 0.62, wire: 0.12, accent: [255, 92, 16] } },
    { id: 'ecdysis', label: 'Ecdysis', params: { core: 'still', speed: 0.72, sweep: 0, wire: 0.39, thickness: 1, lamp: 0, smoke: 0, aperture: 7, focus: 3.07, emit: false } },
    { id: 'razor', label: 'Razor Choir', params: { angle: -0.62, lens: 73, current: 0.16, wire: 0.23, foil: 1.73, speed: 0.36, pressure: 0.78 } },
    { id: 'rust', label: 'Blood Orange', params: { angle: 0.5, lens: 42, accent: [255, 38, 5], current: 1.64, wire: 1, fracture: 0.94, cohesion: 0.32, foil: 0.38 } },
    { id: 'frost', label: 'Cold Start', params: { angle: -0.24, lens: 59, accent: [80, 226, 255], current: 1, wire: 0.94, pressure: 0.12, fracture: 0.28, speed: 0.45 } },
    ...softLooks(),
    {
      id: 'v3-velvet-loom',
      label: 'Velvet Kiln · Ray-Wave',
      params: {
        core: 'blobs',
        evolution: 0.82,
        thickness: 4.8,
        foil: 1.25,
        wire: 0.32,
        accent: [255, 168, 92],
        spotColor: [255, 214, 176],
        lamp: 0.78,
        smoke: 0.022,
        finish: 'cloth-velvet',
        finishAmount: 0.85,
        taa: true,
        reflections: 0.85,
        giMode: 'nrc',
        giStrength: 0.95,
        halation: 0.32,
        denoise: 0.25,
        cinematic: true,
        grain: 0.14,
        tone: 'punchy',
      },
    },
    {
      id: 'v3-kintsugi-kiln',
      label: 'Kintsugi Gold · Caustics',
      params: {
        core: 'fold',
        lens: 52,
        angle: -0.34,
        thickness: 3.8,
        foil: 1.05,
        wire: 0.42,
        accent: [255, 206, 86],
        spotColor: [255, 234, 186],
        lamp: 0.95,
        smoke: 0.018,
        finish: 'kintsugi-gold',
        finishAmount: 0.88,
        taa: true,
        reflections: 1,
        caustics: 'full',
        causticStrength: 1.65,
        giMode: 'nrc',
        giStrength: 0.85,
        halation: 0.28,
        starburst: 0.32,
        cinematic: true,
        grain: 0.12,
      },
    },
    {
      id: 'v3-bismuth-prism',
      label: 'Bismuth Diffraction',
      params: {
        core: 'lattice',
        emit: true,
        beads: 36,
        radius: 0.06,
        thickness: 3.2,
        foil: 1.45,
        wire: 0.28,
        accent: [98, 236, 255],
        lamp: 0.82,
        smoke: 0.014,
        finish: 'bismuth',
        finishAmount: 0.92,
        taa: true,
        reflections: 1,
        caustics: 'auto',
        causticStrength: 1.35,
        giMode: 'hrc',
        giStrength: 0.9,
        starburst: 0.45,
        halation: 0.22,
        cinematic: true,
        grain: 0.1,
      },
    },
    {
      id: 'v3-marschner-silk',
      label: 'Spun Silk · Fiber',
      params: {
        core: 'blobs',
        angle: 0.36,
        lens: 66,
        thickness: 2.2,
        foil: 0.55,
        wire: 0.86,
        length: 1.55,
        accent: [255, 198, 235],
        spotColor: [242, 226, 255],
        lamp: 0.72,
        finish: 'marschner-hair',
        finishAmount: 0.86,
        taa: true,
        reflections: 0.8,
        giMode: 'nrc',
        giStrength: 0.8,
        halation: 0.36,
        denoise: 0.3,
        cinematic: true,
        grain: 0.16,
      },
    },
    {
      id: 'v3-signal-ink',
      label: 'Signal Pass · Ink Print',
      params: {
        core: 'fold',
        angle: -0.46,
        lens: 54,
        thickness: 4.2,
        foil: 1.35,
        wire: 0.55,
        accent: [255, 76, 54],
        lamp: 0.68,
        smoke: 0.01,
        taa: true,
        reflections: 0.65,
        artMedium: 'signal-ink',
        artStrength: 0.92,
        denoise: 0.2,
      },
    },
  ],
  create: () => { throw new Error('Molting Mill requires the native Apparition engine'); },
};

export function millParams(values?: Record<string, unknown> | null) {
  const p = values ?? {};
  const n = (key: string) => {
    const slider = controls.find(c => c.key === key && c.kind === 'slider');
    if (!slider || slider.kind !== 'slider') throw new Error(key);
    const value = Number(p[key] ?? slider.default);
    return Number.isFinite(value) ? Math.max(slider.min, Math.min(slider.max, value)) : slider.default;
  };
  const linearColor = (input: unknown, fallback: number[]) => fallback.map((d,i) => {
    const v = Array.isArray(input) ? Number(input[i]) : d;
    return Math.pow(Math.min(255, Math.max(0, Number.isFinite(v) ? v : d)) / 255, 2.2);
  });
  const accent = linearColor(p.accent, [185, 255, 14]);
  const lightColor = linearColor(p.spotColor, [255, 239, 214]);
  const cone = n('cone') * Math.PI / 360;
  // Inverse square falloff. Reach is the distance at which power equals the reference level.
  const intensity = n('lamp') * 95 * (n('reach') / 1.5) ** 2;
  const grid = p.detail === 'live' ? 96 : p.detail === 'balanced' ? 128 : 144;
  const a = n('angle');
  const millCore = p.core === 'still' ? 0 : p.core === 'blobs' ? 2 : p.core === 'fold' ? 3 : 1;
  const lamp = n('lamp');
  const position = [n('lampX'), n('lampY'), n('lampZ')];
  const target = [0.48, 0.93, 0];
  // Truck in the camera's horizontal plane and pedestal vertically without re-aiming lights.
  const aim = [target[0] + n('cameraX') * Math.cos(a), target[1] + n('cameraY'), -n('cameraX') * Math.sin(a)];
  const spot = (position: number[], color: number[], intensity: number) =>
    ({ position, target, color, intensity, angle: 0.47, innerAngle: 0.22, softness: 1.4, shadow: true });
  return { forge: {
    camera: { roll: n('cameraRoll'), position: [aim[0]+3.25*Math.sin(a), aim[1]+0.28, aim[2]+3.25*Math.cos(a)], target: aim, focalLength: n('lens'), focusDistance: n('focus'), fStop: n('aperture') },
    environment: { kind: 'studio', sun: [1.12, 0.35, 40, 6] },
    lights: withGobos(p, [spot([-2,3.9,1.4],[1,0.94,0.83],1100), spot([1.8,2.6,-2.3],[0.64,0.81,1],1500),
      ...(lamp ? [{ ...spot(position, lightColor, intensity), target: [0, 0.8, 0], angle: cone, innerAngle: cone * 0.58, softness: 0.65 }] : [])]),
    smoke: forgeSmoke(p, n),
    fog: { density: n('smoke') * 0.022, noise: 1, far: 7, ambient: 0.001, heightFalloff: 0.1 },
    optics: { maxCoc: 13, bloom: n('bloom'), exposure: n('exposure'), streak: 0.002, dispersion: 0.001, vignette: 0.32, ...apparitionOptics(p, LOOK_DEFAULTS), reactiveGlass: true },
    finish: apparitionFinish(p),
    producers: [
      { kind: 'matter', preset: 'gyroid-glass', backdrop: 'black', millGrid: grid, millCore, rotation: n('rotation'), evolution: n('evolution'), coreScale: n('coreSize'), morphSpeed: n('speed'), ior: 1.49, dispersion: 0.016, frost: 0.035 },
      { kind: 'mill', surface: surfaceParams(p, SURFACE), thickness: n('thickness'), sweep: n('sweep'), beads: p.emit === true ? n('beads') : 0, radius: n('radius'), speed: n('speed'), pressure: n('pressure'), fracture: n('fracture'), memory: n('memory'), cohesion: n('cohesion'), regrowth: n('regrowth'), foil: n('foil'), wire: n('wire'), length: n('length'), current: n('current'), accent, coreScale: p.core === 'still' ? 1 : n('coreSize') },
      ...(lamp ? [{ kind: 'primitive', shape: 'sphere', position, scale: [0.035, 0.035, 0.035], shadow: false,
        material: { emissive: lightColor.map(c => c * 18 * lamp) } }] : []),
    ],
  } };
}
