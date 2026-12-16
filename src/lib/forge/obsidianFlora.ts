import { forgeSmoke, smokeControls } from './forgeSmoke';
import { softLooks, surfaceControls, surfaceParams, type SurfaceDefaults } from './forgeSurface';
import type { LiveEmitterSet } from '$lib/control/liveEmitters';
import { deriveDefaults, type GpuShaderDef, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { APPARITION_CATEGORY } from './apparition';
import { goboControls, withGobos } from './forgeGobo';
import { apparitionControls, apparitionFinish, apparitionOptics } from './apparitionLook';

function slider(
  group: string,
  key: string,
  label: string,
  min: number,
  max: number,
  value: number,
  step = 0.01,
): ParamControl {
  return { kind: 'slider', group, key, label, min, max, step, default: value };
}
// The scene's own finish: the Surface group starts here and sends only what changes.
const SURFACE: SurfaceDefaults = { color: [140, 145, 149], metal: 1, rough: 0.145, glaze: 0.38 };
const controls: ParamControl[] = [
  slider('Corolla', 'open', 'Unfold', 0, 1, 0.42),
  slider('Corolla', 'breath', 'Breathing', 0, 1, 0.46),
  slider('Corolla', 'petals', 'Petals', 5, 55, 29, 1),
  slider('Corolla', 'width', 'Blade width', 0.2, 1.9, 1),
  slider('Corolla', 'curl', 'Curl', -1, 1, 0.44),
  slider('Corolla', 'teeth', 'Serration', 0, 1, 0.45),
  slider('Corolla', 'cilia', 'Cilia length', 0, 2, 0.86),
  slider('Corolla', 'pollen', 'Mirror pollen', 0, 96, 64, 1),
  slider('Corolla', 'spin', 'Spin (°/s)', -36, 36, 4, 1),
  slider('Corolla', 'speed', 'Speed', 0, 3, 0.77),
  slider('Corolla', 'audio', 'Audio response', 0, 4, 1.34),
  slider('Corolla', 'memory', 'Release', 0, 1, 0.42),
  slider('Finish', 'silver', 'Chrome', 0, 1, 0.28),
  slider('Finish', 'roughness', 'Roughness', 0.045, 0.55, 0.145, 0.005),
  { kind: 'color', group: 'Core', key: 'color', label: 'Core color', default: [255, 52, 99] },
  slider('Core', 'power', 'Core power', 0, 3, 0.85),
  slider('Core', 'glow', 'Vein light', 0, 12, 2.1),
  slider('Core', 'smoke', 'Haze', 0, 1, 0.14),
  ...smokeControls,
  ...goboControls(['Heart light', 'Cool key', 'Warm key']),
  ...surfaceControls(SURFACE),
  ...apparitionControls,
  slider('Camera', 'orbit', 'Orbit', -1.15, 1.15, 0.23),
  slider('Camera', 'cameraX', 'Camera X', -2, 2, 0),
  slider('Camera', 'cameraY', 'Camera Y', -1, 1, 0),
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.1),
  slider('Camera', 'lens', 'Lens (mm)', 24, 110, 38, 1),
  slider('Camera', 'focus', 'Focus (m)', 2, 6, 4.3),
  slider('Camera', 'aperture', 'Aperture', 0.7, 16, 2.2, 0.1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.4, 0.048),
  slider('Camera', 'exposure', 'Exposure', 0.05, 2, 0.82),
];
export const floraDef: GpuShaderDef = {
  id: 'forge-bloom',
  label: 'Obsidian Flora',
  category: APPARITION_CATEGORY,
  nativeOnly: true,
  exactLoop: true,
  needsSource: false,
  description:
    'A chrome orchid unfolds around a luminous glass heart. Bass opens the petals, transients lift the pollen, and touch bends the flower.',
  paramSchema: controls,
  defaultParams: deriveDefaults(controls),
  looks: [
    { id: 'nocturne', label: 'Nocturne', params: {} },
    {
      id: 'abyss',
      label: 'Crinoid',
      params: {
        petals: 48,
        width: 0.34,
        cilia: 1.88,
        open: 0.64,
        teeth: 0.18,
        spin: -6,
        color: [22, 225, 255],
        silver: 0.51,
        pollen: 96,
        lens: 33,
        smoke: 0.35,
      },
    },
    {
      id: 'ivory',
      label: 'Porcelain',
      params: {
        petals: 12,
        width: 1.84,
        open: 0.57,
        breath: 0.21,
        curl: -0.38,
        teeth: 0,
        cilia: 0,
        pollen: 9,
        roughness: 0.31,
        silver: 0.95,
        color: [255, 198, 112],
        speed: 0.42,
        orbit: -0.43,
      },
    },
    {
      id: 'incision',
      label: 'Incision',
      params: {
        petals: 21,
        open: 0.65,
        teeth: 1,
        width: 0.68,
        curl: 0.75,
        lens: 94,
        focus: 4.16,
        aperture: 1.4,
        orbit: 0.62,
        cameraX: 0.29,
        spin: 2,
        cilia: 0.42,
        pollen: 25,
        color: [255, 40, 14],
        smoke: 0.06,
      },
    },
    {
      id: 'bud',
      label: 'Chrysalis',
      params: {
        open: 0.08,
        breath: 0.12,
        audio: 2.85,
        memory: 0.18,
        petals: 17,
        width: 1.25,
        spin: -4,
        orbit: 1.03,
        lens: 52,
        focus: 4.05,
        pollen: 0,
        cilia: 0.28,
        color: [183, 93, 255],
        glow: 5,
      },
    },
    {
      id: 'spore',
      label: 'Spore Storm',
      params: {
        open: 0.75,
        petals: 39,
        width: 0.54,
        spin: 12,
        speed: 1.55,
        cilia: 1.35,
        pollen: 96,
        silver: 0.48,
        curl: -0.74,
        lens: 37,
        color: [201, 255, 57],
        smoke: 0.23,
      },
    },
    ...softLooks(['Porcelain']),
  ],
  create: () => {
    throw new Error('Obsidian Flora requires the native Apparition engine');
  },
};

export function floraParams(values?: Record<string, unknown> | null, live?: LiveEmitterSet | null) {
  const p = values ?? {};
  const n = (key: string) => {
    const s = controls.find((c) => c.key === key);
    if (s?.kind !== 'slider') throw new Error(key);
    const v = Number(p[key] ?? s.default);
    return Number.isFinite(v) ? Math.min(s.max, Math.max(s.min, v)) : s.default;
  };
  const rgb = p.color;
  const color = [255, 52, 99].map((d, i) => {
    const v = Array.isArray(rgb) ? Number(rgb[i]) : d;
    return (Math.min(255, Math.max(0, Number.isFinite(v) ? v : d)) / 255) ** 2.2;
  });
  const a = n('orbit'),
    s = Math.sin(a),
    c = Math.cos(a);
  const target = [n('cameraX') * c, 0.94 + n('cameraY'), -n('cameraX') * s];
  const spot = (position: number[], color: number[], intensity: number, angle: number) => ({
    position,
    target: [0, 0.94, -0.5],
    color,
    intensity,
    angle,
    innerAngle: angle * 0.57,
    softness: 0.75,
    shadow: true,
  });
  const forces = (live?.emitters ?? []).slice(0, 4).map((e) => ({
    position: [e.x * 1.75, e.y * 1.25, 0],
    strength: Math.min(1.7, 0.35 + e.force + 0.08 * Math.abs(e.vx)),
  }));
  return {
    forge: {
      camera: {
        roll: n('cameraRoll'),
        position: [target[0] + 4.45 * s, target[1] + 0.52, target[2] + 4.45 * c],
        target,
        focalLength: n('lens'),
        focusDistance: n('focus'),
        fStop: n('aperture'),
      },
      environment: { kind: 'studio', sun: [1.45, 0.3, 26, 5] },
      lights: withGobos(p, [
        { ...spot([0, 0.94, 0], color, 12 * n('power'), 1.16), target: [0.12, 1.04, 1] },
        spot([-2.7, 3.6, 1.6], [0.62, 0.81, 1], 350, 0.56),
        spot([2.3, 2.1, -2.2], [1, 0.7, 0.44], 580, 0.55),
      ]),
      smoke: forgeSmoke(p, n),
      fog: { density: n('smoke') * 0.012, far: 8, noise: 0.92, ambient: 0.001, heightFalloff: 0.16 },
      optics: { bloom: n('bloom'), exposure: n('exposure'), streak: 0.002, maxCoc: 16, vignette: 0.36, ...apparitionOptics(p) },
      finish: apparitionFinish(p),
      producers: [
        {
          kind: 'matter',
          preset: 'gyroid-glass',
          floraHeart: true,
          backdrop: 'black',
          morphSpeed: 0,
          ior: 1.52,
          dispersion: 0.009,
          frost: 0.028,
        },
        {
          kind: 'flora', surface: surfaceParams(p, SURFACE),
          open: n('open'),
          breath: n('breath'),
          petals: Math.round(n('petals')),
          width: n('width'),
          curl: n('curl'),
          teeth: n('teeth'),
          cilia: n('cilia'),
          pollen: Math.round(n('pollen')),
          spin: n('spin'),
          speed: n('speed'),
          audio: n('audio'),
          memory: n('memory'),
          silver: n('silver'),
          roughness: n('roughness'),
          glow: n('glow'),
          forces,
          shake: live?.shake ?? 0,
        },
      ],
    },
  };
}
