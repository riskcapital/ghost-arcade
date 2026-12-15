/**
 * Data Sculpture: live data as a particle sculpture on a GPU layer
 * (`forge-sculpture`).
 *
 * Up to four DataHub fields become the strands of a form (helix, rings,
 * terrain, sphere or cloud): each strand is one field's recent history, its
 * thickness the value, the newest sample at the top. A divergence-free flow
 * carries the particles; Hold keeps the form, lowered it lets them stream
 * away and be reborn on it. Marks are fine grain, shaded pearls or ribbons
 * along the motion. A field left on Demo plays a scrolling demo signal.
 *
 * The params become the scene description the core's `forge` graph layer
 * renders (native-renderer ghost_forge/layer.rs, producer `sculpture`;
 * the simulation is ghost_forge/data_sculpture.rs). Every slider is a
 * `gpu:<key>` keyframe and signal-bus target, so any data field (or audio,
 * MIDI, a sensor) can also drive flow, glow, size or the surge.
 */
import type { GpuShaderLook, ParamControl } from '$lib/renderer/gpuShaderTypes';

export const SCULPTURE_FORMS = [
  { value: 'helix', label: 'Helix' },
  { value: 'rings', label: 'Rings' },
  { value: 'terrain', label: 'Terrain' },
  { value: 'sphere', label: 'Sphere' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'flock', label: 'Flock' },
  { value: 'unowned', label: 'Unowned' },
];
const FORM_INDEX: Record<string, number> = { rings: 0, terrain: 1, sphere: 2, helix: 3, cloud: 4, flock: 5, unowned: 6 };

export const SCULPTURE_STYLES = [
  { value: 'grain', label: 'Grain' },
  { value: 'pearls', label: 'Pearls' },
  { value: 'ribbons', label: 'Ribbons' },
];
const STYLE_INDEX: Record<string, number> = { grain: 0, pearls: 1, ribbons: 2 };

type Rgb = [number, number, number];
export const SCULPTURE_PALETTES: { value: string; label: string; stops?: [Rgb, Rgb, Rgb, Rgb] }[] = [
  { value: 'ocean', label: 'Ocean', stops: [[0.0, 0.25, 0.35], [0.0, 0.8, 0.75], [0.4, 1.0, 0.85], [0.95, 1.0, 1.0]] },
  { value: 'ember', label: 'Ember', stops: [[0.5, 0.05, 0.02], [1.0, 0.35, 0.08], [1.0, 0.72, 0.3], [1.0, 0.97, 0.85]] },
  { value: 'aurora', label: 'Aurora', stops: [[0.25, 0.05, 0.45], [0.9, 0.2, 0.55], [1.0, 0.6, 0.3], [1.0, 0.95, 0.85]] },
  { value: 'ice', label: 'Ice', stops: [[0.05, 0.1, 0.5], [0.2, 0.5, 1.0], [0.8, 0.5, 1.0], [1.0, 0.9, 1.0]] },
  { value: 'mono', label: 'Mono', stops: [[0.1, 0.1, 0.12], [0.45, 0.45, 0.5], [0.8, 0.8, 0.85], [1.0, 1.0, 1.0]] },
  { value: 'custom', label: 'Custom' },
];

const COUNTS = [
  { value: '150000', label: '150k' },
  { value: '400000', label: '400k' },
  { value: '800000', label: '800k' },
  { value: '1500000', label: '1.5M' },
  { value: '3000000', label: '3M' },
];

const custom = { palette: 'custom' };

export const forgeSculptureParamSchema: ParamControl[] = [
  { kind: 'data-field', key: 'field1', label: 'Strand 1', default: '', group: 'Data' },
  { kind: 'data-field', key: 'field2', label: 'Strand 2', default: '', group: 'Data' },
  { kind: 'data-field', key: 'field3', label: 'Strand 3', default: '', group: 'Data' },
  { kind: 'data-field', key: 'field4', label: 'Strand 4', default: 'off', group: 'Data' },

  { kind: 'select', key: 'form', label: 'Form', options: SCULPTURE_FORMS, default: 'helix', group: 'Form' },
  { kind: 'select', key: 'silhouette', label: 'Negative space', options: [{ value: 'white', label: 'White' }, { value: 'black', label: 'Black' }], default: 'white', group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'select', key: 'movement', label: 'Movement', options: [{ value: 'idle', label: 'Idle' }, { value: 'walk', label: 'Walk' }, { value: 'run', label: 'Run' }], default: 'idle', group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'slider', key: 'figureSize', label: 'Figure size', min: 0.2, max: 1.2, step: 0.01, default: 0.78, group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'slider', key: 'figureX', label: 'Horizontal position', min: -0.6, max: 0.6, step: 0.01, default: 0, group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'slider', key: 'build', label: 'Body build', min: 0.65, max: 1.5, step: 0.01, default: 1, group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'slider', key: 'shoulders', label: 'Shoulders', min: 0.7, max: 1.4, step: 0.01, default: 1, group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'slider', key: 'hips', label: 'Hips', min: 0.7, max: 1.4, step: 0.01, default: 1, group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'slider', key: 'pace', label: 'Pace', min: 0, max: 2, step: 0.01, default: 1, group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'slider', key: 'wake', label: 'Particle wake', min: 0, max: 2, step: 0.01, default: 1, group: 'Figure', showWhen: { form: 'unowned' } },
  { kind: 'slider', key: 'scale', label: 'Size', min: 0.3, max: 3, step: 0.01, default: 1.3, group: 'Form' },
  { kind: 'slider', key: 'thickness', label: 'Thickness', min: 0, max: 0.6, step: 0.005, default: 0.14, group: 'Form' },
  { kind: 'slider', key: 'turns', label: 'Turns', min: 0.5, max: 8, step: 0.05, default: 2.5, group: 'Form', showWhen: { form: 'helix' } },
  { kind: 'slider', key: 'orbit', label: 'Turn the form', min: -1, max: 1, step: 0.01, default: 0.08, group: 'Form' },

  { kind: 'slider', key: 'hold', label: 'Hold', min: 0, max: 1, step: 0.01, default: 1, group: 'Motion' },
  { kind: 'slider', key: 'flow', label: 'Flow', min: 0, max: 4, step: 0.01, default: 0.7, group: 'Motion' },
  { kind: 'slider', key: 'turbulence', label: 'Turbulence size', min: 0.2, max: 5, step: 0.01, default: 1.6, group: 'Motion' },
  { kind: 'slider', key: 'pull', label: 'Pull', min: 0, max: 8, step: 0.05, default: 2.2, group: 'Motion' },
  { kind: 'slider', key: 'life', label: 'Life (s)', min: 0.5, max: 30, step: 0.1, default: 6, group: 'Motion' },
  { kind: 'slider', key: 'surge', label: 'Surge', min: 0, max: 1, step: 0.01, default: 0, group: 'Motion' },
  { kind: 'slider', key: 'swirl', label: 'Swirl', min: 0, max: 1, step: 0.01, default: 0, group: 'Motion' },

  { kind: 'select', key: 'style', label: 'Marks', options: SCULPTURE_STYLES, default: 'grain', group: 'Marks' },
  { kind: 'select', key: 'count', label: 'Particles', options: COUNTS, default: '800000', group: 'Marks', resets: true },
  { kind: 'slider', key: 'size', label: 'Mark size', min: 0.1, max: 8, step: 0.01, default: 1, group: 'Marks' },
  { kind: 'slider', key: 'ribbon', label: 'Ribbon length', min: 0.05, max: 2, step: 0.01, default: 0.5, group: 'Marks', showWhen: { style: 'ribbons' } },
  { kind: 'slider', key: 'glow', label: 'Glow', min: 0, max: 4, step: 0.01, default: 1, group: 'Marks' },

  { kind: 'slider', key: 'flockSpeed', label: 'Flock speed', min: 0, max: 2, step: 0.01, default: 0.35, group: 'Machine vision', showWhen: { form: 'flock' } },
  { kind: 'slider', key: 'flockRange', label: 'Flock range', min: 0, max: 4, step: 0.01, default: 1.6, group: 'Machine vision', showWhen: { form: 'flock' } },
  { kind: 'slider', key: 'predator', label: 'Predator', min: 0, max: 4, step: 0.01, default: 1.6, group: 'Machine vision', showWhen: { form: 'flock' } },
  { kind: 'slider', key: 'predatorSize', label: 'Predator reach', min: 0.05, max: 1.5, step: 0.01, default: 0.45, group: 'Machine vision', showWhen: { form: 'flock' } },
  { kind: 'toggle', key: 'crosshair', label: 'Track the predator', default: true, group: 'Machine vision', showWhen: { form: 'flock' } },
  { kind: 'slider', key: 'vectors', label: 'Vectors', min: 0, max: 1, step: 0.01, default: 0, group: 'Machine vision' },
  { kind: 'slider', key: 'vectorLength', label: 'Vector length', min: 0.05, max: 2, step: 0.01, default: 0.5, group: 'Machine vision' },
  { kind: 'slider', key: 'boxes', label: 'Tracking boxes', min: 0, max: 1, step: 0.01, default: 0, group: 'Machine vision' },
  { kind: 'slider', key: 'boxSize', label: 'Box size', min: 0.03, max: 0.8, step: 0.01, default: 0.2, group: 'Machine vision' },
  { kind: 'color', key: 'diagram', label: 'Diagram colour', default: [255, 56, 46], group: 'Machine vision' },

  { kind: 'slider', key: 'filaments', label: 'Filaments', min: 0, max: 1, step: 0.01, default: 0, group: 'Details' },
  { kind: 'slider', key: 'filamentLength', label: 'Filament reach', min: 0.05, max: 1.5, step: 0.01, default: 0.6, group: 'Details' },
  { kind: 'slider', key: 'filamentGlow', label: 'Filament glow', min: 0, max: 3, step: 0.01, default: 0.5, group: 'Details' },
  { kind: 'select', key: 'accent', label: 'Peaks become', options: [{ value: 'off', label: 'Off' }, ...SCULPTURE_STYLES], default: 'off', group: 'Details' },
  { kind: 'slider', key: 'accentAbove', label: 'Peak above', min: 0, max: 1, step: 0.01, default: 0.72, group: 'Details', showWhen: { accent: ['grain', 'pearls', 'ribbons'] } },
  { kind: 'slider', key: 'accentShare', label: 'Peak share', min: 0, max: 1, step: 0.01, default: 0.08, group: 'Details', showWhen: { accent: ['grain', 'pearls', 'ribbons'] } },
  { kind: 'slider', key: 'accentSize', label: 'Peak size', min: 0.2, max: 10, step: 0.05, default: 3.5, group: 'Details', showWhen: { accent: ['grain', 'pearls', 'ribbons'] } },
  { kind: 'slider', key: 'accentGlow', label: 'Peak glow', min: 0, max: 6, step: 0.05, default: 1.8, group: 'Details', showWhen: { accent: ['grain', 'pearls', 'ribbons'] } },
  { kind: 'slider', key: 'scan', label: 'Scan', min: 0, max: 3, step: 0.01, default: 0, group: 'Details' },
  { kind: 'slider', key: 'scanSpeed', label: 'Scan speed', min: 0, max: 1, step: 0.005, default: 0.1, group: 'Details' },
  { kind: 'slider', key: 'scanWidth', label: 'Scan width', min: 0.01, max: 0.6, step: 0.005, default: 0.06, group: 'Details' },
  { kind: 'toggle', key: 'labels', label: 'Show values', default: false, group: 'Details' },
  { kind: 'slider', key: 'labelSize', label: 'Value size', min: 0.03, max: 0.5, step: 0.005, default: 0.12, group: 'Details', showWhen: { labels: true } },
  { kind: 'select', key: 'decimals', label: 'Decimals', options: [{ value: '0', label: '0' }, { value: '1', label: '1' }, { value: '2', label: '2' }], default: '1', group: 'Details', showWhen: { labels: true } },

  { kind: 'select', key: 'palette', label: 'Palette', options: SCULPTURE_PALETTES.map(({ value, label }) => ({ value, label })), default: 'ocean', group: 'Colour' },
  { kind: 'color', key: 'c1', label: 'Low', default: [0, 64, 89], group: 'Colour', showWhen: custom },
  { kind: 'color', key: 'c2', label: 'Mid', default: [0, 204, 191], group: 'Colour', showWhen: custom },
  { kind: 'color', key: 'c3', label: 'High', default: [102, 255, 217], group: 'Colour', showWhen: custom },
  { kind: 'color', key: 'c4', label: 'Peak', default: [242, 255, 255], group: 'Colour', showWhen: custom },
  { kind: 'slider', key: 'shift', label: 'Colour shift', min: 0, max: 1, step: 0.01, default: 0, group: 'Colour' },
  { kind: 'slider', key: 'speedTint', label: 'Speed flare', min: 0, max: 2, step: 0.01, default: 0.25, group: 'Colour' },

  { kind: 'slider', key: 'distance', label: 'Camera distance', min: 2, max: 16, step: 0.05, default: 8, group: 'Camera' },
  { kind: 'slider', key: 'height', label: 'Camera height', min: -3, max: 6, step: 0.05, default: 1.9, group: 'Camera' },
  { kind: 'angle', key: 'angle', label: 'Camera angle', default: 20, group: 'Camera' },
  { kind: 'slider', key: 'lens', label: 'Lens (mm)', min: 14, max: 120, step: 1, default: 30, group: 'Camera' },
  { kind: 'slider', key: 'dolly', label: 'Dolly', min: 0, max: 8, step: 0.05, default: 0, group: 'Camera' },
  { kind: 'slider', key: 'dollyPeriod', label: 'Dolly period (s)', min: 4, max: 120, step: 1, default: 24, group: 'Camera' },
  { kind: 'slider', key: 'drift', label: 'Drift', min: 0, max: 2, step: 0.01, default: 0, group: 'Camera' },
  { kind: 'slider', key: 'haze', label: 'Haze', min: 0, max: 0.2, step: 0.001, default: 0.02, group: 'Camera' },
  { kind: 'slider', key: 'bloom', label: 'Bloom', min: 0, max: 0.6, step: 0.01, default: 0.16, group: 'Camera' },
  { kind: 'slider', key: 'exposure', label: 'Exposure', min: 0.25, max: 3, step: 0.01, default: 1.15, group: 'Camera' },
];

const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
/** A panel colour ([r, g, b] 0-255) as linear-ish 0-1. */
const rgb = (v: unknown, d: Rgb): Rgb =>
  Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0] * 255, 0, 255) / 255, num(v[1], d[1] * 255, 0, 255) / 255, num(v[2], d[2] * 255, 0, 255) / 255] : d;

/** A field param: '' = demo, 'off' = no strand, else a DataHub signal name. */
export function sculptureFieldKeys(params: Record<string, unknown>): string[] {
  // An unset fourth strand is off, like its panel default.
  return ['field1', 'field2', 'field3', 'field4']
    .map((k) => (typeof params[k] === 'string' ? (params[k] as string) : k === 'field4' ? 'off' : ''))
    .filter((v, i) => v !== 'off' || i === 0)
    .map((v) => (v === 'off' ? '' : v));
}

/**
 * The Forge scene for a Data Sculpture layer. `rowOf` maps a DataHub
 * signal name to its history row (dataTex1), or -1 if it is not live.
 */
export function forgeSculptureParams(
  params: Record<string, unknown> | null | undefined,
  rowOf: (signal: string) => number = () => -1,
): { forge: Record<string, unknown> } {
  const p = params ?? {};
  const form = typeof p.form === 'string' && p.form in FORM_INDEX ? (p.form as string) : 'helix';
  const style = typeof p.style === 'string' && p.style in STYLE_INDEX ? (p.style as string) : 'grain';
  const palette = SCULPTURE_PALETTES.find((x) => x.value === p.palette) ?? SCULPTURE_PALETTES[0];
  const stops = palette.stops ?? [rgb(p.c1, [0, 0.25, 0.35]), rgb(p.c2, [0, 0.8, 0.75]), rgb(p.c3, [0.4, 1, 0.85]), rgb(p.c4, [0.95, 1, 1])];
  const count = num(Number(p.count), 800_000, 50_000, 3_000_000);
  const rows = sculptureFieldKeys(p).map((name) => (name ? rowOf(name) : -1));
  const scale = num(p.scale, 1.3, 0.3, 3);
  const center: Rgb = [0, 1.6, 0];
  // Fewer particles each glow more, so the whole reads the same.
  const density = Math.sqrt(800_000 / count);
  const baseSize = style === 'pearls' ? 0.022 : style === 'ribbons' ? 0.006 : 0.006;
  const baseGlow = style === 'pearls' ? 0.12 : style === 'ribbons' ? 0.06 : 0.05;
  const dist = num(p.distance, 8, 2, 16);
  const ang = (num(p.angle, 20, -360, 360) * Math.PI) / 180;
  const height = num(p.height, 1.9, -3, 6);
  return {
    forge: {
      camera: {
        position: [Math.sin(ang) * dist, height, Math.cos(ang) * dist],
        target: center,
        focalLength: num(p.lens, 30, 14, 120),
        fStop: 5.6,
        focusDistance: dist,
        motion: { dolly: num(p.dolly, 0, 0, 8), period: num(p.dollyPeriod, 24, 4, 120), drift: num(p.drift, 0, 0, 2) },
      },
      lights: [],
      fog: { density: num(p.haze, 0.02, 0, 0.2), heightFalloff: 0.2, anisotropy: 0.3, noise: 0.6, ambient: 0.02 },
      optics: { bloom: num(p.bloom, 0.16, 0, 0.6), exposure: num(p.exposure, 1.15, 0.25, 3), vignette: 0.45 },
      ambient: { sky: [0.0005, 0.0005, 0.0008], ground: [0.0002, 0.0002, 0.0002], strips: 0 },
      producers: [
        {
          kind: 'sculpture',
          count,
          rows,
          form: FORM_INDEX[form],
          ...(form === 'unowned' ? {
            paper: p.silhouette !== 'black',
            gait: p.movement === 'run' ? 2 : p.movement === 'walk' ? 1 : 0,
            figureSize: num(p.figureSize, 0.78, 0.2, 1.2),
            figureX: num(p.figureX, 0, -0.6, 0.6),
            build: num(p.build, 1, 0.65, 1.5),
            shoulders: num(p.shoulders, 1, 0.7, 1.4),
            hips: num(p.hips, 1, 0.7, 1.4),
            pace: num(p.pace, 1, 0, 2),
            wake: num(p.wake, 1, 0, 2),
          } : {}),
          scale,
          thickness: num(p.thickness, 0.14, 0, 0.6),
          turns: num(p.turns, 2.5, 0.5, 8),
          center,
          orbit: num(p.orbit, 0.08, -1, 1),
          hold: num(p.hold, 1, 0, 1),
          flow: num(p.flow, 0.7, 0, 4),
          flowScale: num(p.turbulence, 1.6, 0.2, 5),
          spring: num(p.pull, 2.2, 0, 8),
          life: num(p.life, 6, 0.5, 30),
          surge: num(p.surge, 0, 0, 1),
          swirl: num(p.swirl, 0, 0, 1),
          style: STYLE_INDEX[style],
          size: baseSize * num(p.size, 1, 0.1, 8),
          ribbon: num(p.ribbon, 0.5, 0.05, 2),
          brightness: baseGlow * num(p.glow, 1, 0, 4) * density,
          speedTint: num(p.speedTint, 0.25, 0, 2),
          drive: [0.5, 0.5, 0.5, num(p.shift, 0, 0, 1)],
          palette: stops,
          filaments: num(p.filaments, 0, 0, 1),
          filamentLength: num(p.filamentLength, 0.6, 0.05, 1.5),
          filamentGlow: num(p.filamentGlow, 0.5, 0, 3),
          accent: typeof p.accent === 'string' && p.accent in STYLE_INDEX ? STYLE_INDEX[p.accent as string] : -1,
          accentAbove: num(p.accentAbove, 0.72, 0, 1),
          accentShare: num(p.accentShare, 0.08, 0, 1),
          accentSize: num(p.accentSize, 3.5, 0.2, 10),
          accentGlow: num(p.accentGlow, 1.8, 0, 6),
          scan: num(p.scan, 0, 0, 3),
          scanSpeed: num(p.scanSpeed, 0.1, 0, 1),
          scanWidth: num(p.scanWidth, 0.06, 0.01, 0.6),
          labels: p.labels === true,
          labelSize: num(p.labelSize, 0.12, 0.03, 0.5),
          decimals: num(Number(p.decimals), 1, 0, 2),
          flockSpeed: num(p.flockSpeed, 0.35, 0, 2),
          flockRange: num(p.flockRange, 1.6, 0, 4),
          predator: num(p.predator, 1.6, 0, 4),
          predatorSize: num(p.predatorSize, 0.45, 0.05, 1.5),
          crosshair: p.crosshair !== false,
          vectors: num(p.vectors, 0, 0, 1),
          vectorLength: num(p.vectorLength, 0.5, 0.05, 2),
          boxes: num(p.boxes, 0, 0, 1),
          boxSize: num(p.boxSize, 0.2, 0.03, 0.8),
          diagram: rgb(p.diagram, [1, 0.22, 0.18]),
        },
      ],
    },
  };
}

/** One-click starting points (GPULayerPanel's Looks row). */
export const SCULPTURE_LOOKS: GpuShaderLook[] = [
  { id: 'helix', label: 'Data helix', params: {} },
  {
    id: 'unowned', label: 'Unowned',
    params: { form: 'unowned', silhouette: 'white', movement: 'idle', count: '400000', style: 'ribbons', palette: 'mono', angle: 0, orbit: 0, height: 1.6, distance: 8, lens: 30, scale: 1.35, flow: 1.15, pull: 2.4, ribbon: 0.19, size: 0.65, glow: 1.25, bloom: 0.04 },
  },
  {
    id: 'woven',
    label: 'Woven strands',
    params: { filaments: 0.55, filamentLength: 0.6, accent: 'pearls', accentAbove: 0.74, scan: 0.8, labels: true, palette: 'aurora' },
  },
  {
    id: 'ribbons',
    label: 'Ember stream',
    params: { style: 'ribbons', hold: 0.15, life: 5, flow: 1.4, ribbon: 0.5, count: '400000', palette: 'ember', glow: 1.4 },
  },
  {
    id: 'pearls',
    label: 'Pearl drift',
    params: { style: 'pearls', size: 1.6, hold: 0.35, life: 8, flow: 1.2, count: '150000', palette: 'ice', glow: 1.2 },
  },
  {
    id: 'murmuration',
    label: 'Murmuration',
    params: { form: 'flock', count: '800000', palette: 'mono', flow: 1.3, turbulence: 1.3, pull: 1.4, glow: 1.2, speedTint: 0, orbit: 0, distance: 9, height: 2.2, lens: 26 },
  },
  {
    id: 'field-notes',
    label: 'Field notes',
    params: { form: 'flock', count: '800000', palette: 'mono', flow: 1.3, turbulence: 1.3, pull: 1.4, glow: 1.4, speedTint: 0, orbit: 0, vectors: 0.18, vectorLength: 0.7, boxes: 0.2, boxSize: 0.26, distance: 9, height: 2.2, lens: 26 },
    effects: [
      { type: 'motionTrails', params: { amount: 0.25 } },
      { type: 'rgbShift', params: { rgbShiftAmount: 0.006 } },
      { type: 'scanlines', params: { scanlinesIntensity: 0.25 } },
      { type: 'filmGrain', params: { amount: 0.3 } },
      { type: 'invert' },
    ],
  },
];
