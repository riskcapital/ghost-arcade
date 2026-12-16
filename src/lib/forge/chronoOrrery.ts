import { forgeSmoke, smokeControls } from './forgeSmoke';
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
const controls: ParamControl[] = [
  { kind: 'color', group: 'Surface', key: 'body', label: 'Body', default: [241, 225, 199] },
  { kind: 'color', group: 'Surface', key: 'accent', label: 'Inlay', default: [91, 146, 143] },
  slider('Surface', 'metal', 'Metallic', 0, 1, 0.03),
  slider('Surface', 'rough', 'Roughness', 0.04, 0.96, 0.39),
  slider('Surface', 'glaze', 'Glaze', 0, 1, 0.52),
  slider('Surface', 'roundness', 'Roundness', 0, 1, 0.82),
  ...apparitionControls,
  slider('Gimbals', 'rings', 'Rings', 3, 12, 7, 1),
  slider('Gimbals', 'width', 'Thickness', 0.3, 1.55, 1.12),
  slider('Gimbals', 'teeth', 'Gear relief', 0, 1, 0.08),
  slider('Gimbals', 'marks', 'Vernier marks', 0, 1, 0.32),
  slider('Gimbals', 'flow', 'Liquid flow', 0, 1, 0.13),
  slider('Gimbals', 'tilt', 'Precession', 0, 1.4, 0.82),
  slider('Motion', 'speed', 'Speed', 0, 3, 0.72),
  {
    kind: 'select',
    group: 'Motion',
    key: 'drive',
    label: 'Drive',
    default: 'sweep',
    options: [
      { value: 'sweep', label: 'Continuous' },
      { value: 'tick', label: 'Deadbeat' },
      { value: 'hit', label: 'Transient only' },
    ],
  },
  slider('Motion', 'audio', 'Audio response', 0, 4, 1.4),
  slider('Motion', 'memory', 'Release', 0, 1, 0.38),
  slider('Optics', 'crown', 'Lens radius', 0.22, 0.59, 0.48),
  slider('Optics', 'ior', 'Refraction', 1.05, 1.85, 1.52),
  slider('Optics', 'frost', 'Frost', 0, 0.55, 0.035),
  { kind: 'color', group: 'Beacon', key: 'color', label: 'Light color', default: [255, 165, 95] },
  slider('Beacon', 'power', 'Beacon power', 0, 3, 0.56),
  slider('Beacon', 'glow', 'Luminous scale', 0, 5, 0.35),
  slider('Beacon', 'smoke', 'Haze', 0, 1, 0.09),
  ...smokeControls,
  ...goboControls(['Beacon', 'Cool key', 'Warm key']),
  slider('Camera', 'orbit', 'Orbit', -1.15, 1.15, 0.23),
  slider('Camera', 'cameraX', 'Camera X', -2, 2, 0),
  slider('Camera', 'cameraY', 'Camera Y', -1, 1, 0),
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.1),
  slider('Camera', 'lens', 'Lens (mm)', 24, 110, 32, 1),
  slider('Camera', 'focus', 'Focus (m)', 2, 6, 4.3),
  slider('Camera', 'aperture', 'Aperture', 0.7, 16, 3.6, 0.1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.4, 0.048),
  slider('Camera', 'exposure', 'Exposure', 0.05, 2, 0.58),
];
export const orreryDef: GpuShaderDef = {
  id: 'forge-orrery',
  label: 'Chrono Orrery',
  category: APPARITION_CATEGORY,
  nativeOnly: true,
  exactLoop: true,
  needsSource: false,
  description:
    'Counter-rotating rings around a crown-glass lens. Shape the profile from a toothed wheel to a flowing ribbon and step it with transients.',
  paramSchema: controls,
  defaultParams: deriveDefaults(controls),
  looks: [
    { id: 'kiln', label: 'Celadon', params: {} },
    {
      id: 'tide',
      label: 'Tidal Pool',
      params: {
        body: [73, 199, 187],
        accent: [184, 236, 205],
        color: [78, 205, 255],
        metal: 0,
        rough: 0.105,
        glaze: 0.94,
        roundness: 1,
        flow: 1,
        teeth: 0,
        marks: 0,
        glow: 0,
        rings: 5,
        width: 1.45,
        tilt: 0.58,
        orbit: -0.32,
        speed: 0.95,
        crown: 0.55,
        smoke: 0.18,
      },
    },
    {
      id: 'hour',
      label: 'Deadbeat',
      params: {
        body: [193, 133, 66],
        accent: [200, 212, 225],
        color: [255, 116, 28],
        metal: 1,
        rough: 0.17,
        glaze: 0.22,
        roundness: 0.08,
        teeth: 1,
        marks: 1,
        flow: 0,
        drive: 'tick',
        width: 0.83,
        rings: 9,
        glow: 1.6,
        speed: 1,
        orbit: 0.49,
      },
    },
    {
      id: 'felt',
      label: 'Chalk',
      params: {
        body: [232, 172, 160],
        accent: [150, 120, 153],
        color: [255, 205, 172],
        metal: 0,
        rough: 0.94,
        glaze: 0,
        roundness: 1,
        teeth: 0,
        flow: 0.22,
        marks: 0,
        glow: 0,
        power: 0.12,
        frost: 0.35,
        tilt: 1.12,
        rings: 4,
        width: 1.55,
        orbit: 0.72,
        speed: 0.34,
      },
    },
    {
      id: 'ink',
      label: 'Black Water',
      params: {
        body: [19, 21, 35],
        accent: [66, 63, 142],
        color: [121, 112, 255],
        rough: 0.08,
        glaze: 1,
        metal: 0.18,
        flow: 0.83,
        marks: 0.09,
        teeth: 0,
        roundness: 0.95,
        tilt: 1.28,
        rings: 8,
        width: 1.25,
        power: 1.5,
        smoke: 0.36,
        orbit: -0.68,
        lens: 48,
      },
    },
    {
      id: 'scale',
      label: 'Vernier',
      params: {
        body: [224, 211, 175],
        accent: [182, 49, 29],
        color: [255, 76, 28],
        metal: 0.42,
        rough: 0.26,
        roundness: 0.23,
        flow: 0,
        teeth: 0.68,
        marks: 1,
        rings: 11,
        lens: 89,
        aperture: 1.4,
        cameraX: 0.42,
        focus: 4.24,
        orbit: 0.21,
        tilt: 0.44,
        speed: 0.38,
      },
    },
  ],
  create: () => {
    throw new Error('Chrono Orrery requires the native Apparition engine');
  },
};

export function orreryParams(values?: Record<string, unknown> | null, live?: LiveEmitterSet | null) {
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
  const color = linear('color', [255, 165, 95]);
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
        { ...spot([1, 0.94, 0], color, 12 * n('power'), 1.16), target: [0, 0.94, 0] },
        spot([-2.7, 3.6, 1.6], [0.62, 0.81, 1], 104, 0.56),
        spot([2.3, 2.1, -2.2], [1, 0.7, 0.44], 155, 0.55),
      ]),
      smoke: forgeSmoke(p, n),
      fog: { density: n('smoke') * 0.012, far: 8, noise: 0.92, ambient: 0.001, heightFalloff: 0.16 },
      optics: { bloom: n('bloom'), exposure: n('exposure'), streak: 0.002, maxCoc: 16, vignette: 0.36, ...apparitionOptics(p) },
      finish: apparitionFinish(p),
      producers: [
        {
          kind: 'matter',
          preset: 'gyroid-glass',
          crownRadius: n('crown'),
          backdrop: 'black',
          morphSpeed: 0,
          ior: n('ior'),
          dispersion: 0.009,
          frost: n('frost'),
        },
        {
          kind: 'orrery',
          body: linear('body', [241, 225, 199]),
          accent: linear('accent', [91, 146, 143]),
          metal: n('metal'),
          rough: n('rough'),
          glaze: n('glaze'),
          roundness: n('roundness'),
          rings: Math.round(n('rings')),
          width: n('width'),
          teeth: n('teeth'),
          marks: n('marks'),
          flow: n('flow'),
          tilt: n('tilt'),
          speed: n('speed'),
          drive: p.drive === 'tick' ? 1 : p.drive === 'hit' ? 2 : 0,
          audio: n('audio'),
          memory: n('memory'),
          glow: n('glow'),
          forces,
          shake: live?.shake ?? 0,
        },
      ],
    },
  };
}
