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
const SURFACE: SurfaceDefaults = { color: [222, 232, 243], metal: 1, rough: 0.1, glaze: 0.35 };
const controls: ParamControl[] = [
  slider('Strings', 'strum', 'Strum', -1, 1, -1),
  slider('Strings', 'tension', 'Tension', 0, 1, 0.23),
  slider('Strings', 'audio', 'Audio response', 0, 4, 1.6),
  slider('Strings', 'memory', 'Release', 0, 1, 0.48),
  slider('Strings', 'mode', 'Harmonic', 1, 7, 3, 1),
  slider('Strings', 'amplitude', 'Excursion', 0, 2, 0.94),
  slider('Strings', 'gauge', 'Gauge', 0.3, 4, 1.38),
  slider('Strings', 'speed', 'Speed', 0, 3, 0.84),
  {
    kind: 'select',
    group: 'Glass',
    key: 'glassForm',
    label: 'Form',
    default: 'fluted',
    options: [
      { value: 'fluted', label: 'Fluted Column' },
      { value: 'vault', label: 'Vaulted Arch' },
      { value: 'twist', label: 'Twisted Monolith' },
    ],
  },
  { kind: 'color', group: 'Pendulum', key: 'color', label: 'Light color', default: [255, 177, 81] },
  slider('Pendulum', 'swing', 'Swing', 0, 1.35, 0.81),
  slider('Pendulum', 'power', 'Lamp power', 0, 3, 0.83),
  slider('Pendulum', 'cone', 'Cone width (°)', 15, 145, 99, 1),
  slider('Pendulum', 'glow', 'Filament glow', 0, 8, 2.8),
  slider('Pendulum', 'smoke', 'Haze', 0, 1, 0.21),
  ...smokeControls,
  ...goboControls(['Lamp', 'Cool key', 'Warm key']),
  ...surfaceControls(SURFACE),
  ...apparitionControls,
  slider('Camera', 'orbit', 'Orbit', -1.15, 1.15, 0.12),
  slider('Camera', 'cameraX', 'Camera X', -2, 2, 0),
  slider('Camera', 'cameraY', 'Camera Y', -1, 1, 0),
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.1),
  slider('Camera', 'lens', 'Lens (mm)', 24, 110, 41, 1),
  slider('Camera', 'focus', 'Focus (m)', 2, 6, 4.3),
  slider('Camera', 'aperture', 'Aperture', 0.7, 16, 3.8, 0.1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.4, 0.048),
  slider('Camera', 'exposure', 'Exposure', 0.05, 2, 0.82),
];
export const loomDef: GpuShaderDef = {
  id: 'forge-loom',
  label: 'Cathedral Loom',
  category: APPARITION_CATEGORY,
  nativeOnly: true,
  exactLoop: true,
  needsSource: false,
  description:
    'Strum 230 silver strings between brass arches. Bass pulls them taut as a pendulum sweeps the fluted glass.',
  paramSchema: controls,
  defaultParams: deriveDefaults(controls),
  looks: [
    { id: 'nave', label: 'Nave', params: {} },
    {
      id: 'vespers',
      label: 'Vespers',
      params: {
        glassForm: 'vault',
        orbit: -0.62,
        lens: 55,
        swing: 0.38,
        speed: 0.36,
        tension: 0.08,
        mode: 1,
        smoke: 0.36,
        color: [255, 73, 19],
        power: 1.4,
      },
    },
    {
      id: 'ice',
      label: 'Ice Choir',
      params: {
        orbit: 0.02,
        tension: 0.89,
        amplitude: 0.36,
        mode: 7,
        gauge: 0.87,
        swing: 1.18,
        color: [68, 216, 255],
        glow: 4.5,
        smoke: 0.1,
      },
    },
    {
      id: 'hammer',
      label: 'Hammerfall',
      params: {
        speed: 1.84,
        mode: 5,
        audio: 3,
        memory: 0.13,
        amplitude: 1.74,
        lens: 49,
        orbit: 0.4,
        swing: 1.04,
        color: [255, 42, 65],
      },
    },
    {
      id: 'wire',
      label: 'Wire Study',
      params: {
        glassForm: 'twist',
        orbit: -0.84,
        lens: 92,
        cameraX: -0.42,
        focus: 3.94,
        aperture: 1.25,
        gauge: 2.45,
        mode: 2,
        speed: 0.54,
        color: [218, 241, 255],
        smoke: 0.06,
      },
    },
    {
      id: 'after',
      label: 'After Mass',
      params: {
        orbit: 0.77,
        lens: 46,
        swing: 0.12,
        tension: 0.02,
        mode: 1,
        power: 0.21,
        glow: 6.4,
        smoke: 0.49,
        speed: 0.28,
        color: [152, 255, 44],
      },
    },
    ...softLooks(),
  ],
  create: () => {
    throw new Error('Cathedral Loom requires the native Apparition engine');
  },
};

export function loomParams(values?: Record<string, unknown> | null, live?: LiveEmitterSet | null) {
  const p = values ?? {};
  const n = (key: string) => {
    const s = controls.find((c) => c.key === key);
    if (s?.kind !== 'slider') throw new Error(key);
    const v = Number(p[key] ?? s.default);
    return Number.isFinite(v) ? Math.min(s.max, Math.max(s.min, v)) : s.default;
  };
  const rgb = p.color;
  const color = [255, 177, 81].map((d, i) => {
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
    position: [e.x * 1.75, 0.5 + 0.5 * e.y, 0],
    strength: Math.min(1.7, 0.35 + e.force + 0.08 * Math.abs(e.vx)),
  }));
  return {
    forge: {
      camera: {
        roll: n('cameraRoll'),
        position: [target[0] + 4.45 * s, target[1] + 0.15, target[2] + 4.45 * c],
        target,
        focalLength: n('lens'),
        focusDistance: n('focus'),
        fStop: n('aperture'),
      },
      environment: { kind: 'studio', sun: [1.45, 0.3, 26, 5] },
      lights: withGobos(p, [
        spot([0, 0.85, 0.48], color, 110 * n('power'), (n('cone') * Math.PI) / 360),
        spot([-2.7, 3.6, 1.6], [0.62, 0.81, 1], 680, 0.56),
        spot([2.3, 2.1, -2.2], [1, 0.7, 0.44], 730, 0.55),
      ]),
      smoke: forgeSmoke(p, n),
      fog: { density: n('smoke') * 0.012, far: 8, noise: 0.92, ambient: 0.001, heightFalloff: 0.16 },
      optics: { bloom: n('bloom'), exposure: n('exposure'), streak: 0.002, maxCoc: 16, vignette: 0.36, ...apparitionOptics(p) },
      finish: apparitionFinish(p),
      producers: [
        {
          kind: 'matter',
          preset: 'gyroid-glass',
          loomColumns: true,
          loomForm: p.glassForm === 'vault' || p.glassForm === 'twist' ? p.glassForm : 'fluted',
          backdrop: 'black',
          morphSpeed: 0,
          ior: 1.52,
          dispersion: 0.009,
          frost: 0.028,
        },
        {
          kind: 'loom', surface: surfaceParams(p, SURFACE),
          speed: n('speed'),
          amplitude: n('amplitude'),
          mode: n('mode'),
          swing: n('swing'),
          strum: n('strum'),
          gauge: n('gauge'),
          tension: n('tension'),
          memory: n('memory'),
          audio: n('audio'),
          glow: n('glow'),
          color,
          forces,
          shake: live?.shake ?? 0,
        },
      ],
    },
  };
}
