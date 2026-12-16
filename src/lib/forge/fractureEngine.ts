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
const panelControls: ParamControl[] = [
  {
    kind: 'select',
    group: 'Structure',
    key: 'silhouette',
    label: 'Shape',
    default: 'monolith',
    options: [
      { value: 'monolith', label: 'Monolith' },
      { value: 'diamond', label: 'Diamond' },
      { value: 'obelisk', label: 'Obelisk' },
      { value: 'drum', label: 'Barrel' },
      { value: 'hourglass', label: 'Hourglass' },
    ],
  },
  {
    kind: 'select',
    group: 'Structure',
    key: 'cut',
    label: 'Grid',
    default: 'fault',
    options: [
      { value: 'fault', label: 'Fault lines' },
      { value: 'regular', label: 'Straight' },
      { value: 'brick', label: 'Running bond' },
      { value: 'zigzag', label: 'Zigzag' },
    ],
  },
  slider('Structure', 'columns', 'Columns', 1, 10, 4, 1),
  slider('Structure', 'rows', 'Rows', 1, 12, 6, 1),
  slider('Structure', 'banks', 'Depth layers', 1, 2, 2, 1),
  slider('Structure', 'width', 'Width', 0.35, 2.4, 1),
  slider('Structure', 'height', 'Height', 0.35, 1.6, 1),
  slider('Structure', 'depth', 'Thickness', 0.2, 2, 1),
];
// The scene's own finish: the Surface group starts here and sends only what changes.
const SURFACE: SurfaceDefaults = { color: [75, 81, 89], metal: 0.82, rough: 0.26, glaze: 0.24 };
const controls: ParamControl[] = [
  {
    kind: 'select',
    group: 'Structure',
    key: 'shell',
    label: 'Enclosure',
    default: 'panels',
    options: [
      { value: 'panels', label: 'Panels' },
      { value: 'cube', label: 'Cube shell' },
      { value: 'sphere', label: 'Sphere shell' },
    ],
  },
  {
    ...slider('Structure', 'tiles', 'Tiles per edge', 2, 10, 4, 1),
    showWhenAny: [{ shell: 'cube' }, { shell: 'sphere' }],
  },
  ...panelControls.map((c) => ({ ...c, showWhen: { shell: 'panels' } })),
  {
    kind: 'select',
    group: 'Structure',
    key: 'coreForm',
    label: 'Core shape',
    default: 'crystal',
    options: [
      { value: 'crystal', label: 'Twisted crystal' },
      { value: 'blob', label: 'Molten blob' },
      { value: 'sphere', label: 'Sphere' },
      { value: 'cube', label: 'Beveled cube' },
    ],
  },
  slider('Structure', 'coreSize', 'Core size', 0.45, 1.15, 1),
  { ...slider('Structure', 'morph', 'Morph speed', 0, 4, 1.25), showWhen: { coreForm: 'blob' } },
  slider('Structure', 'gap', 'Gap', 0, 0.65, 0),
  slider('Structure', 'bevel', 'Corner cut', 0.01, 0.99, 0.11),
  slider('Structure', 'spin', 'Spin (°/s)', -45, 45, 5, 0.5),
  slider('Structure', 'yaw', 'Angle (°)', -180, 180, 0, 1),
  slider('Fault', 'pressure', 'Pressure', 0, 1, 0),
  slider('Fault', 'cleavage', 'Cleavage', 0, 0.86, 0.48),
  slider('Fault', 'cycle', 'Auto rupture', 0, 1, 1),
  slider('Fault', 'audio', 'Audio response', 0, 4, 1.65),
  slider('Fault', 'memory', 'Release', 0, 1, 0.52),
  slider('Fault', 'speed', 'Speed', 0, 3, 0.83),
  slider('Fault', 'spread', 'Separation', 0, 1.6, 0.94),
  slider('Fault', 'torque', 'Torque', 0, 2, 0.94),
  slider('Fault', 'spines', 'Ferrofluid', 0, 2, 1),
  { kind: 'color', group: 'Core', key: 'color', label: 'Core color', default: [255, 78, 19] },
  slider('Core', 'power', 'Core power', 0, 3, 0.85),
  slider('Core', 'glow', 'Hot edges', 0, 12, 5),
  slider('Core', 'smoke', 'Haze', 0, 1, 0.32),
  ...smokeControls,
  ...goboControls(['Core light', 'Cool key', 'Warm key']),
  ...surfaceControls(SURFACE),
  ...apparitionControls,
  slider('Camera', 'orbit', 'Orbit', -1.15, 1.15, 0.34),
  slider('Camera', 'cameraX', 'Camera X', -2, 2, 0),
  slider('Camera', 'cameraY', 'Camera Y', -1, 1, 0),
  slider('Camera', 'cameraRoll', 'Camera roll (°)', -360, 360, 0, 0.1),
  slider('Camera', 'lens', 'Lens (mm)', 24, 110, 41, 1),
  slider('Camera', 'focus', 'Focus (m)', 2, 6, 4.3),
  slider('Camera', 'aperture', 'Aperture', 0.7, 16, 3.8, 0.1),
  slider('Camera', 'bloom', 'Bloom', 0, 0.4, 0.048),
  slider('Camera', 'exposure', 'Exposure', 0.05, 2, 0.82),
];
export const tectonicDef: GpuShaderDef = {
  id: 'forge-tectonic',
  label: 'Fracture Engine',
  category: APPARITION_CATEGORY,
  nativeOnly: true,
  exactLoop: true,
  needsSource: false,
  description:
    'Panels or a sealed shell with six tiled faces. Set Auto rupture to zero for manual or audio-only performance.',
  paramSchema: controls,
  defaultParams: deriveDefaults(controls),
  looks: [
    { id: 'rift', label: 'Rift', params: {} },
    {
      id: 'mantle',
      label: 'Mantle',
      params: {
        shell: 'sphere',
        tiles: 6,
        coreForm: 'blob',
        spin: 8,
        spread: 1.38,
        torque: 1.45,
        spines: 0.35,
        glow: 2.9,
        color: [255, 86, 24],
        lens: 34,
      },
    },
    {
      id: 'vault',
      label: 'Vault',
      params: {
        shell: 'cube',
        tiles: 4,
        coreForm: 'sphere',
        spin: -6,
        spread: 1.4,
        torque: 1.25,
        spines: 0,
        color: [71, 201, 255],
        lens: 31,
      },
    },
    {
      id: 'relic',
      label: 'Relic',
      params: {
        shell: 'sphere',
        tiles: 3,
        coreForm: 'cube',
        spin: 4,
        spread: 1.5,
        torque: 1.75,
        spines: 0.6,
        color: [207, 110, 255],
        lens: 35,
      },
    },
    {
      id: 'prism',
      label: 'Prism',
      params: {
        silhouette: 'diamond',
        cut: 'regular',
        columns: 3,
        rows: 8,
        bevel: 0.42,
        spin: -8,
        color: [102, 175, 255],
        spines: 0,
        spread: 0.63,
      },
    },
    {
      id: 'masonry',
      label: 'Masonry',
      params: {
        cut: 'brick',
        columns: 6,
        rows: 10,
        banks: 1,
        width: 1.86,
        height: 0.77,
        gap: 0.07,
        spin: 0,
        orbit: 0,
        color: [255, 194, 97],
        spines: 0,
        torque: 0.33,
      },
    },
    {
      id: 'hourglass',
      label: 'Hourglass',
      params: {
        silhouette: 'hourglass',
        cut: 'zigzag',
        columns: 2,
        rows: 10,
        spin: 9,
        width: 1.42,
        bevel: 0.28,
        color: [195, 82, 255],
        spines: 0.5,
        speed: 0.46,
      },
    },
    {
      id: 'permafrost',
      label: 'Permafrost',
      params: {
        color: [68, 197, 255],
        orbit: -0.59,
        speed: 0.42,
        torque: 0.22,
        spread: 0.76,
        memory: 0.92,
        smoke: 0.52,
        spines: 1.7,
      },
    },
    {
      id: 'subduction',
      label: 'Subduction',
      params: {
        cycle: 0,
        pressure: 0.38,
        cleavage: 0.53,
        audio: 2.3,
        color: [255, 27, 46],
        glow: 8,
        orbit: 0.58,
        spread: 1.3,
        memory: 0.18,
        torque: 1.6,
      },
    },
    {
      id: 'comb',
      label: 'Iron Filings',
      params: {
        pressure: 0.73,
        cycle: 0,
        spines: 2,
        lens: 87,
        focus: 3.68,
        aperture: 1.3,
        cameraY: 0.34,
        orbit: -0.42,
        color: [210, 249, 255],
        spread: 0.58,
        torque: 0.36,
        smoke: 0.1,
      },
    },
    {
      id: 'eclipse',
      label: 'Eclipse',
      params: {
        orbit: 1.08,
        lens: 53,
        spines: 0,
        color: [182, 88, 255],
        smoke: 0.72,
        power: 1.85,
        speed: 0.32,
        spread: 1.28,
        torque: 0.18,
        glow: 1.3,
      },
    },
    {
      id: 'aftershock',
      label: 'Aftershock',
      params: {
        speed: 2.1,
        memory: 0.08,
        spread: 1.38,
        torque: 1.93,
        spines: 1.4,
        lens: 32,
        color: [217, 255, 56],
        glow: 9,
        orbit: -0.24,
      },
    },
    ...softLooks(),
  ],
  create: () => {
    throw new Error('Fracture Engine requires the native Apparition engine');
  },
};

export function tectonicParams(values?: Record<string, unknown> | null, live?: LiveEmitterSet | null) {
  const p = values ?? {};
  const n = (key: string) => {
    const s = controls.find((c) => c.key === key);
    if (s?.kind !== 'slider') throw new Error(key);
    const v = Number(p[key] ?? s.default);
    return Number.isFinite(v) ? Math.min(s.max, Math.max(s.min, v)) : s.default;
  };
  const shell = p.shell === 'cube' ? 1 : p.shell === 'sphere' ? 2 : 0;
  const coreForm = ['blob', 'sphere', 'cube'].includes(String(p.coreForm)) ? String(p.coreForm) : 'crystal';
  const rgb = p.color;
  const color = [255, 78, 19].map((d, i) => {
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
        position: [target[0] + 4.45 * s, target[1] + 0.52, target[2] + 4.45 * c],
        target,
        focalLength: n('lens'),
        focusDistance: n('focus'),
        fStop: n('aperture'),
      },
      environment: { kind: 'studio', sun: [1.45, 0.3, 26, 5] },
      lights: withGobos(p, [
        { ...spot([0, 0.94, 0], color, 42 * n('power'), 1.16), target: [0.12, 1.04, 1] },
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
          tectonicCore: true,
          backdrop: 'black',
          coreForm,
          coreSize: n('coreSize'),
          wrapped: shell !== 0,
          morphSpeed: coreForm === 'blob' ? n('morph') : 0,
          ior: 1.52,
          dispersion: 0.009,
          frost: 0.028,
        },
        {
          kind: 'tectonic', surface: surfaceParams(p, SURFACE),
          shell,
          tiles: Math.round(n('tiles')),
          silhouette: ['diamond', 'obelisk', 'drum', 'hourglass'].indexOf(String(p.silhouette)) + 1,
          cut: ['regular', 'brick', 'zigzag'].indexOf(String(p.cut)) + 1,
          columns: Math.round(n('columns')),
          rows: Math.round(n('rows')),
          banks: Math.round(n('banks')),
          gap: n('gap'),
          bevel: n('bevel'),
          width: n('width'),
          height: n('height'),
          depth: n('depth'),
          spin: n('spin'),
          yaw: n('yaw'),
          speed: n('speed'),
          pressure: n('pressure'),
          cleavage: n('cleavage'),
          cycle: n('cycle'),
          spread: n('spread'),
          torque: n('torque'),
          spines: n('spines'),
          memory: n('memory'),
          audio: n('audio'),
          glow: n('glow'),
          forces,
          shake: live?.shake ?? 0,
        },
      ],
    },
  };
}
