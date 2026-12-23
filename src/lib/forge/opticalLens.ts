/**
 * Optical Lens (`forge-lens`): standalone crown-glass volumetric lens Specter
 * modeled after Chrono Orrery's centerpiece lens — now with 7 optical geometries,
 * real-time 4D curl warp, relief erosion, prism dispersion, tint, and full
 * multi-instance Stage support (stack several independent lenses in one Stage
 * or layer over any background).
 */
import type { LiveEmitterSet } from '$lib/control/liveEmitters';
import { deriveDefaults, type GpuShaderDef, type ParamControl } from '$lib/renderer/gpuShaderTypes';
import { APPARITION_CATEGORY } from './apparition';
import { apparitionControls, apparitionFinish, apparitionOptics } from './apparitionLook';
import { goboControls, withGobos } from './forgeGobo';
import { forgeSmoke, smokeControls } from './forgeSmoke';

export type OpticalLensStyle =
  | 'biconvex'
  | 'concave'
  | 'toric'
  | 'prism'
  | 'droplet'
  | 'pill'
  | 'eye';

export const OPTICAL_LENS_STYLES: ReadonlyArray<{ value: OpticalLensStyle; label: string }> = [
  { value: 'biconvex', label: 'Crown Biconvex' },
  { value: 'concave', label: 'Gravity Meniscus' },
  { value: 'toric', label: 'Halo Torus' },
  { value: 'prism', label: 'Twisted Prism' },
  { value: 'droplet', label: 'Droplet Cluster' },
  { value: 'pill', label: 'Anamorphic Rod' },
  { value: 'eye', label: 'Compound Eye' },
];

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

const controls: ParamControl[] = [
  {
    kind: 'select',
    group: 'Optics',
    key: 'lensStyle',
    label: 'Lens style',
    default: 'biconvex',
    options: [...OPTICAL_LENS_STYLES],
  },
  slider('Optics', 'crown', 'Lens radius', 0.25, 1.35, 0.72),
  slider('Optics', 'lensThickness', 'Thickness', 0.35, 2.0, 1.0),
  slider('Optics', 'ior', 'Refraction (IOR)', 1.04, 2.25, 1.54),
  slider('Optics', 'dispersion', 'Prism rainbow', 0, 0.12, 0.032, 0.002),
  slider('Optics', 'frost', 'Frost', 0, 0.55, 0.02),
  { kind: 'color', group: 'Optics', key: 'tint', label: 'Glass tint', default: [236, 245, 255] },
  slider('Optics', 'tintAmount', 'Tint strength', 0, 1, 0.12),
  {
    kind: 'select',
    group: 'Optics',
    key: 'backdrop',
    label: 'Behind the lens',
    default: 'black',
    options: [
      { value: 'black', label: 'Stage / Black' },
      { value: 'space', label: 'Light rings' },
      { value: 'layer', label: 'Layer below' },
    ],
  },
  slider('Warp', 'lensWarp', 'Surface warp', 0, 1, 0.12),
  slider('Warp', 'lensWarpFreq', 'Warp detail', 0.5, 6.0, 2.2, 0.05),
  slider('Warp', 'lensWarpSpeed', 'Warp speed', 0, 2.5, 0.55, 0.05),
  slider('Warp', 'lensErode', 'Hammered relief', 0, 0.45, 0),
  slider('Warp', 'twist', 'Prism twist', -4, 4, 1.2, 0.05),
  slider('Warp', 'goo', 'Droplet melt', 0.3, 2.0, 1.0, 0.05),
  slider('Warp', 'drift', 'Droplet spread', 0.2, 1.8, 1.0, 0.05),
  slider('Motion', 'lensSpin', 'Lens spin', -3, 3, 0.25, 0.05),
  slider('Motion', 'speed', 'Morph speed', 0, 3, 0.85, 0.05),
  slider('Motion', 'impulse', 'Audio ripple', 0, 1, 0.2),
  ...apparitionControls,
  { kind: 'color', group: 'Lighting', key: 'color', label: 'Key tint', default: [255, 224, 188] },
  slider('Lighting', 'power', 'Key power', 0, 3, 1.0),
  slider('Lighting', 'smoke', 'Haze', 0, 1, 0.08),
  ...smokeControls,
  ...goboControls(['Key', 'Cool rim', 'Back prism']),
  slider('Camera', 'orbit', 'Orbit', -3.14, 3.14, 0.18),
  slider('Camera', 'cameraX', 'Camera X', -2, 2, 0),
  slider('Camera', 'cameraY', 'Camera Y', -1, 1, 0),
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.1),
  slider('Camera', 'lens', 'Lens (mm)', 24, 110, 42, 1),
  slider('Camera', 'focus', 'Focus (m)', 1.5, 8, 3.6),
  slider('Camera', 'aperture', 'Aperture', 0.7, 16, 3.2, 0.1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.4, 0.07),
  slider('Camera', 'exposure', 'Exposure', 0.1, 2.5, 0.95),
];

export const opticalLensDef: GpuShaderDef = {
  id: 'forge-lens',
  label: 'Optical Lens',
  category: APPARITION_CATEGORY,
  nativeOnly: true,
  exactLoop: true,
  needsSource: false,
  description:
    'Volumetric crown-glass optical lens inspired by Chrono Orrery. Stack multiple independent lenses in Stage mode, switch across 7 optical cuts, and warp refraction in real time.',
  paramSchema: controls,
  defaultParams: deriveDefaults(controls),
  looks: [
    {
      id: 'crown-classic',
      label: 'Crown Classic',
      params: {
        lensStyle: 'biconvex',
        crown: 0.76,
        lensThickness: 1.0,
        lensWarp: 0,
        ior: 1.54,
        dispersion: 0.028,
        frost: 0.015,
        tint: [242, 248, 255],
        tintAmount: 0.06,
      },
    },
    {
      id: 'gravity-warp',
      label: 'Gravity Warp',
      params: {
        lensStyle: 'concave',
        crown: 0.85,
        lensThickness: 1.2,
        lensWarp: 0.58,
        lensWarpFreq: 2.4,
        lensWarpSpeed: 0.9,
        ior: 1.82,
        dispersion: 0.068,
        frost: 0.02,
        tint: [130, 210, 255],
        tintAmount: 0.28,
      },
    },
    {
      id: 'prism-bar',
      label: 'Prism Bar',
      params: {
        lensStyle: 'prism',
        crown: 0.8,
        lensThickness: 1.05,
        lensWarp: 0.14,
        twist: 2.1,
        lensSpin: 0.45,
        ior: 1.92,
        dispersion: 0.095,
        frost: 0.01,
        tint: [255, 225, 190],
        tintAmount: 0.16,
      },
    },
    {
      id: 'halo-torus',
      label: 'Halo Torus',
      params: {
        lensStyle: 'toric',
        crown: 0.88,
        lensThickness: 1.1,
        lensWarp: 0.22,
        lensSpin: 0.5,
        ior: 1.64,
        dispersion: 0.055,
        frost: 0.025,
        tint: [255, 175, 235],
        tintAmount: 0.24,
      },
    },
    {
      id: 'mercury-droplets',
      label: 'Droplet Cluster',
      params: {
        lensStyle: 'droplet',
        crown: 0.78,
        lensThickness: 1.15,
        lensWarp: 0.32,
        goo: 1.35,
        drift: 1.15,
        lensSpin: 0.65,
        ior: 1.7,
        dispersion: 0.06,
        frost: 0.015,
        tint: [165, 255, 230],
        tintAmount: 0.22,
      },
    },
    {
      id: 'anamorphic-rod',
      label: 'Anamorphic Rod',
      params: {
        lensStyle: 'pill',
        crown: 0.9,
        lensThickness: 0.95,
        lensWarp: 0.08,
        lensSpin: 0.3,
        ior: 1.76,
        dispersion: 0.075,
        frost: 0.01,
        tint: [255, 190, 120],
        tintAmount: 0.2,
      },
    },
    {
      id: 'compound-eye',
      label: 'Compound Eye',
      params: {
        lensStyle: 'eye',
        crown: 0.84,
        lensThickness: 1.0,
        lensWarp: 0.18,
        lensErode: 0.08,
        lensSpin: 0.4,
        ior: 1.62,
        dispersion: 0.052,
        frost: 0.02,
        tint: [195, 180, 255],
        tintAmount: 0.22,
      },
    },
    {
      id: 'v3-kintsugi-crown',
      label: 'Kintsugi Crown · Caustics',
      params: {
        lensStyle: 'biconvex',
        crown: 0.86,
        lensThickness: 1.12,
        lensWarp: 0.24,
        lensWarpFreq: 2.6,
        lensSpin: 0.32,
        ior: 1.88,
        dispersion: 0.088,
        frost: 0.015,
        tint: [255, 224, 168],
        tintAmount: 0.24,
        caustics: 'full',
        causticStrength: 1.85,
        giMode: 'nrc',
        giStrength: 0.95,
        halation: 0.38,
        starburst: 0.54,
        cinematic: true,
        grain: 0.12,
      },
    },
    {
      id: 'v3-xray-prism',
      label: 'Electron X-Ray Prism',
      params: {
        lensStyle: 'prism',
        crown: 0.88,
        lensThickness: 1.08,
        lensWarp: 0.22,
        twist: 2.4,
        lensSpin: 0.42,
        ior: 1.96,
        dispersion: 0.095,
        frost: 0.01,
        tint: [152, 226, 255],
        tintAmount: 0.28,
        starburst: 0.42,
        artMedium: 'xray',
        artStrength: 0.88,
        denoise: 0.22,
      },
    },
  ],
  create: () => {
    throw new Error('Optical Lens requires the native Apparition engine');
  },
};

export function opticalLensParams(
  values?: Record<string, unknown> | null,
  _live?: LiveEmitterSet | null,
  backdropSource?: string,
  options?: { inStage?: boolean },
) {
  const p = values ?? {};
  const n = (key: string) => {
    const s = controls.find((c) => c.key === key);
    if (s?.kind !== 'slider') throw new Error(key);
    const v = Number(p[key] ?? s.default);
    return Number.isFinite(v) ? Math.min(s.max, Math.max(s.min, v)) : s.default;
  };
  const linear = (key: string, defaults: number[]) =>
    defaults.map((d, i) => {
      const rgb = p[key];
      const v = Array.isArray(rgb) ? Number(rgb[i]) : d;
      return (Math.min(255, Math.max(0, Number.isFinite(v) ? v : d)) / 255) ** 2.2;
    });

  const lensStyle = typeof p.lensStyle === 'string' ? p.lensStyle : 'biconvex';
  const backdrop =
    p.backdrop === 'layer' || p.backdrop === 'space' || p.backdrop === 'black' ? p.backdrop : 'black';
  const keyColor = linear('color', [255, 224, 188]);
  const a = n('orbit');
  const s = Math.sin(a);
  const c = Math.cos(a);
  const target = [n('cameraX') * c, 0.94 + n('cameraY'), -n('cameraX') * s];
  const spot = (position: number[], color: number[], intensity: number, angle: number) => ({
    position,
    target: [0, 0.94, 0],
    color,
    intensity,
    angle,
    innerAngle: angle * 0.55,
    softness: 0.85,
    shadow: true,
  });

  // Subtle luminous studio bars behind the lens when run standalone on black,
  // giving the refractive glass rich specular edges to bend (omitted inside a Stage
  // so the lens refracts the real Stage Specters cleanly).
  const standaloneBars =
    backdrop === 'black' && !options?.inStage
      ? [
          {
            kind: 'primitive',
            shape: 'cube',
            position: [-0.85, 1.05, -2.0],
            scale: [0.032, 2.2, 0.032],
            material: { albedo: [0, 0, 0], roughness: 0.4, emissive: [7.5, 2.2, 4.8] },
            shadow: false,
          },
          {
            kind: 'primitive',
            shape: 'cube',
            position: [0.0, 1.05, -2.4],
            scale: [0.036, 2.4, 0.036],
            material: { albedo: [0, 0, 0], roughness: 0.4, emissive: [1.4, 5.8, 9.2] },
            shadow: false,
          },
          {
            kind: 'primitive',
            shape: 'cube',
            position: [0.85, 1.05, -2.0],
            scale: [0.032, 2.2, 0.032],
            material: { albedo: [0, 0, 0], roughness: 0.4, emissive: [9.0, 5.0, 1.4] },
            shadow: false,
          },
        ]
      : [];

  return {
    ...(backdrop === 'layer' && backdropSource ? { backdropSource } : {}),
    forge: {
      camera: {
        roll: n('cameraRoll'),
        position: [target[0] + 3.6 * s, target[1] + 0.35, target[2] + 3.6 * c],
        target,
        focalLength: n('lens'),
        focusDistance: n('focus'),
        fStop: n('aperture'),
      },
      environment: { kind: 'studio', sun: [1.35, 0.3, 42, 6] },
      lights: withGobos(p, [
        spot([-2.2, 3.4, 2.0], keyColor, 180 * n('power'), 0.65),
        spot([2.4, 2.8, -1.8], [0.58, 0.82, 1.0], 210 * n('power'), 0.6),
        spot([0.0, 1.4, -3.2], [1.0, 0.68, 0.45], 240 * n('power'), 0.72),
      ]),
      smoke: forgeSmoke(p, n),
      fog: { density: n('smoke') * 0.012, far: 10, noise: 0.85, ambient: 0.002, heightFalloff: 0.16 },
      optics: {
        bloom: n('bloom'),
        exposure: n('exposure'),
        streak: 0.018,
        maxCoc: 16,
        vignette: 0.28,
        ...apparitionOptics(p),
      },
      finish: apparitionFinish(p),
      producers: [
        {
          kind: 'matter',
          preset: 'gyroid-glass',
          crownRadius: n('crown'),
          lensStyle,
          lensThickness: n('lensThickness'),
          lensWarp: n('lensWarp'),
          lensWarpFreq: n('lensWarpFreq'),
          lensWarpSpeed: n('lensWarpSpeed'),
          lensErode: n('lensErode'),
          lensSpin: n('lensSpin'),
          twist: n('twist'),
          goo: n('goo'),
          drift: n('drift'),
          backdrop,
          morphSpeed: n('speed'),
          impulse: n('impulse'),
          ior: n('ior'),
          dispersion: n('dispersion'),
          frost: n('frost'),
          tint: linear('tint', [236, 245, 255]),
          tintAmount: n('tintAmount'),
        },
        ...standaloneBars,
      ],
    },
  };
}
