/**
 * Data Room: live data as architecture on a GPU layer (`forge-room`).
 *
 * Up to four DataHub fields become a field of bars in the Apparition engine:
 * columns of time by rows of feeds (each row a little further back in
 * time, so a few feeds fill a deep room). Dark glossy bodies, caps that
 * glow in the palette colour of their value, a reflective floor, beams
 * through haze. Layouts: City, Arena (rings round the viewer), Tunnel and
 * Wall. The core builds the bars (native-renderer ghost_forge/data_room.rs,
 * producer `room`); fields left on Demo scroll a demo signal.
 */
import type { GpuShaderLook, ParamControl } from '$lib/renderer/gpuShaderTypes';
import { SCULPTURE_PALETTES, sculptureFieldKeys } from './forgeSculpture';

export const ROOM_LAYOUTS = [
  { value: 'city', label: 'City' },
  { value: 'arena', label: 'Arena' },
  { value: 'tunnel', label: 'Tunnel' },
  { value: 'wall', label: 'Wall' },
  { value: 'lattice', label: 'Lattice' },
  { value: 'barcode', label: 'Barcode' },
];
const LAYOUT_INDEX: Record<string, number> = { city: 0, arena: 1, tunnel: 2, wall: 3, lattice: 4, barcode: 5 };

const custom = { palette: 'custom' };

export const forgeRoomParamSchema: ParamControl[] = [
  { kind: 'data-field', key: 'field1', label: 'Strand 1', default: '', group: 'Data' },
  { kind: 'data-field', key: 'field2', label: 'Strand 2', default: '', group: 'Data' },
  { kind: 'data-field', key: 'field3', label: 'Strand 3', default: '', group: 'Data' },
  { kind: 'data-field', key: 'field4', label: 'Strand 4', default: 'off', group: 'Data' },

  { kind: 'select', key: 'layout', label: 'Layout', options: ROOM_LAYOUTS, default: 'arena', group: 'Room' },
  { kind: 'slider', key: 'columns', label: 'Columns', min: 4, max: 96, step: 1, default: 96, group: 'Room', resets: true },
  { kind: 'slider', key: 'rows', label: 'Rows', min: 1, max: 48, step: 1, default: 10, group: 'Room', resets: true },
  { kind: 'slider', key: 'width', label: 'Width', min: 2, max: 40, step: 0.1, default: 16, group: 'Room' },
  { kind: 'slider', key: 'depth', label: 'Depth', min: 1, max: 30, step: 0.1, default: 6, group: 'Room' },
  { kind: 'slider', key: 'maxHeight', label: 'Height', min: 0.1, max: 12, step: 0.05, default: 4, group: 'Room' },
  { kind: 'slider', key: 'minHeight', label: 'Base height', min: 0, max: 2, step: 0.01, default: 0.05, group: 'Room' },
  { kind: 'slider', key: 'fill', label: 'Bar width', min: 0.05, max: 1, step: 0.01, default: 0.72, group: 'Room' },
  { kind: 'slider', key: 'echo', label: 'Echo (samples per row)', min: 0, max: 32, step: 0.5, default: 4, group: 'Room' },
  { kind: 'slider', key: 'ease', label: 'Smoothing', min: 0, max: 1, step: 0.01, default: 0.88, group: 'Room' },

  { kind: 'slider', key: 'autoRange', label: 'Auto-range', min: 0, max: 1, step: 0.01, default: 0.8, group: 'Motion' },
  { kind: 'slider', key: 'pulse', label: 'Change ripples', min: 0, max: 2, step: 0.01, default: 0.6, group: 'Motion' },
  { kind: 'slider', key: 'wave', label: 'Breathing', min: 0, max: 1, step: 0.01, default: 0.15, group: 'Motion' },
  { kind: 'slider', key: 'scroll', label: 'Scroll', min: -20, max: 20, step: 0.1, default: 0, group: 'Motion' },

  { kind: 'slider', key: 'glow', label: 'Glow', min: 0, max: 4, step: 0.01, default: 1, group: 'Light' },
  { kind: 'slider', key: 'cap', label: 'Cap thickness', min: 0, max: 0.5, step: 0.005, default: 0.04, group: 'Light' },
  { kind: 'slider', key: 'glowAbove', label: 'Peaks glow above', min: 0, max: 1, step: 0.01, default: 1, group: 'Light' },
  { kind: 'toggle', key: 'beams', label: 'Beams', default: false, group: 'Light' },
  { kind: 'color', key: 'beamA', label: 'Beam colour 1', default: [255, 102, 26], group: 'Light', showWhen: { beams: true } },
  { kind: 'color', key: 'beamB', label: 'Beam colour 2', default: [255, 51, 128], group: 'Light', showWhen: { beams: true } },
  { kind: 'slider', key: 'haze', label: 'Haze', min: 0, max: 0.2, step: 0.001, default: 0.045, group: 'Light' },
  { kind: 'slider', key: 'gloss', label: 'Floor gloss', min: 0, max: 1, step: 0.01, default: 0.9, group: 'Light' },

  { kind: 'select', key: 'palette', label: 'Palette', options: SCULPTURE_PALETTES.map(({ value, label }) => ({ value, label })), default: 'ember', group: 'Colour' },
  { kind: 'color', key: 'c1', label: 'Low', default: [0, 64, 89], group: 'Colour', showWhen: custom },
  { kind: 'color', key: 'c2', label: 'Mid', default: [0, 204, 191], group: 'Colour', showWhen: custom },
  { kind: 'color', key: 'c3', label: 'High', default: [102, 255, 217], group: 'Colour', showWhen: custom },
  { kind: 'color', key: 'c4', label: 'Peak', default: [242, 255, 255], group: 'Colour', showWhen: custom },
  { kind: 'slider', key: 'shift', label: 'Colour shift', min: 0, max: 1, step: 0.01, default: 0, group: 'Colour' },

  { kind: 'slider', key: 'distance', label: 'Camera distance', min: 0, max: 30, step: 0.05, default: 0, group: 'Camera' },
  { kind: 'slider', key: 'height', label: 'Camera height', min: 0.2, max: 20, step: 0.05, default: 1.6, group: 'Camera' },
  { kind: 'angle', key: 'angle', label: 'Camera angle', default: 30, group: 'Camera' },
  { kind: 'slider', key: 'lens', label: 'Lens (mm)', min: 10, max: 120, step: 1, default: 18, group: 'Camera' },
  { kind: 'slider', key: 'orbit', label: 'Orbit', min: -0.5, max: 0.5, step: 0.005, default: 0, group: 'Camera' },
  { kind: 'slider', key: 'dolly', label: 'Dolly', min: 0, max: 8, step: 0.05, default: 0, group: 'Camera' },
  { kind: 'slider', key: 'dollyPeriod', label: 'Dolly period (s)', min: 4, max: 120, step: 1, default: 24, group: 'Camera' },
  { kind: 'slider', key: 'drift', label: 'Drift', min: 0, max: 2, step: 0.01, default: 0.15, group: 'Camera' },
  { kind: 'slider', key: 'bloom', label: 'Bloom', min: 0, max: 0.6, step: 0.01, default: 0.18, group: 'Camera' },
  { kind: 'slider', key: 'exposure', label: 'Exposure', min: 0.25, max: 3, step: 0.01, default: 1.1, group: 'Camera' },
];

type Rgb = [number, number, number];
const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const rgb = (v: unknown, d: Rgb): Rgb =>
  Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0] * 255, 0, 255) / 255, num(v[1], d[1] * 255, 0, 255) / 255, num(v[2], d[2] * 255, 0, 255) / 255] : d;

/** The Forge scene for a Data Room layer (see forgeSculptureParams for `rowOf`). */
export function forgeRoomParams(
  params: Record<string, unknown> | null | undefined,
  rowOf: (signal: string) => number = () => -1,
): { forge: Record<string, unknown> } {
  const p = params ?? {};
  const layout = typeof p.layout === 'string' && p.layout in LAYOUT_INDEX ? (p.layout as string) : 'arena';
  const palette = SCULPTURE_PALETTES.find((x) => x.value === p.palette) ?? SCULPTURE_PALETTES[1];
  const stops = palette.stops ?? [rgb(p.c1, [0, 0.25, 0.35]), rgb(p.c2, [0, 0.8, 0.75]), rgb(p.c3, [0.4, 1, 0.85]), rgb(p.c4, [0.95, 1, 1])];
  const rows = sculptureFieldKeys(p).map((name) => (name ? rowOf(name) : -1));
  const width = num(p.width, 16, 2, 40);
  const depth = num(p.depth, 6, 1, 30);
  const tall = num(p.maxHeight, 4, 0.1, 12);
  const ang = (num(p.angle, 30, -360, 360) * Math.PI) / 180;
  const dist = num(p.distance, 0, 0, 30);
  const camH = num(p.height, 1.6, 0.2, 20);
  // Each layout's own view: inside the arena and the tunnel, outside the city and the wall.
  const tunnelRadius = width * 0.5;
  let camera: Record<string, unknown>;
  if (layout === 'tunnel') {
    camera = { position: [0, tunnelRadius, 1], target: [Math.sin(ang) * 2, tunnelRadius, -10], focalLength: num(p.lens, 18, 10, 120), fStop: 8, focusDistance: 6 };
  } else if (layout === 'arena') {
    const r = dist;
    camera = { position: [Math.sin(ang) * r, camH, Math.cos(ang) * r], target: [Math.sin(ang + Math.PI) * 5, camH * 0.85, Math.cos(ang + Math.PI) * 5], focalLength: num(p.lens, 18, 10, 120), fStop: 8, focusDistance: 6 };
  } else {
    const r = dist > 0 ? dist : Math.max(width, depth) * 1.05;
    const target = layout === 'wall' ? [0, depth * 0.5, -1] : layout === 'barcode' ? [0, tall * 0.5, -depth * 0.4] : [0, tall * 0.3, 0];
    const y = layout === 'wall' ? depth * 0.5 : layout === 'barcode' ? tall : Math.max(camH, tall * 0.9);
    camera = { position: [Math.sin(ang) * r * 0.5, y, Math.cos(ang) * r * (layout === 'barcode' ? 0.5 : 1)], target, focalLength: num(p.lens, 18, 10, 120), fStop: 8, focusDistance: r };
  }
  camera.motion = { orbit: num(p.orbit, 0, -0.5, 0.5), dolly: num(p.dolly, 0, 0, 8), period: num(p.dollyPeriod, 24, 4, 120), drift: num(p.drift, 0.15, 0, 2) };
  const beamA = rgb(p.beamA, [1, 0.4, 0.1]);
  const beamB = rgb(p.beamB, [1, 0.2, 0.5]);
  const lights = p.beams !== true
    ? []
    : [
        { position: [-4, 7.5, -4], target: [-1, 0, 1], color: beamA, intensity: 2200, angle: 0.09, innerAngle: 0.03, softness: 1.4, shadow: true },
        { position: [4, 7.5, -4], target: [1, 0, 1], color: beamB, intensity: 2200, angle: 0.09, innerAngle: 0.03, softness: 1.4, shadow: true },
      ];
  const gloss = num(p.gloss, 0.9, 0, 1);
  const producers: Record<string, unknown>[] = [];
  if (layout !== 'tunnel') {
    producers.push({
      kind: 'primitive', shape: 'plane', position: [0, 0, 0], scale: [80, 1, 80],
      material: { albedo: [0.015, 0.015, 0.018], roughness: 0.6 - 0.5 * gloss, metallic: 0, clearcoat: gloss },
    });
  }
  producers.push({
    kind: 'room',
    layout: LAYOUT_INDEX[layout],
    rows,
    columns: Math.round(num(p.columns, 96, 4, 96)),
    rowCount: Math.round(num(p.rows, 10, 1, 48)),
    span: [width, depth],
    center: layout === 'wall' ? [0, 0, -1] : [0, 0, 0],
    maxHeight: tall,
    minHeight: num(p.minHeight, 0.05, 0, 2),
    fill: num(p.fill, 0.72, 0.05, 1),
    echo: num(p.echo, 4, 0, 32),
    // The panel's Smoothing: 0 snaps, 1 glides.
    ease: 1 - 0.97 * num(p.ease, 0.88, 0, 1),
    cap: num(p.cap, 0.04, 0, 0.5),
    glow: 30 * num(p.glow, 1, 0, 4) * (layout === 'tunnel' ? 0.17 : layout === 'barcode' ? 0.13 : 1),
    glowAbove: num(p.glowAbove, 1, 0, 1),
    autoRange: num(p.autoRange, 0.8, 0, 1),
    pulse: num(p.pulse, 0.6, 0, 2),
    wave: num(p.wave, 0.15, 0, 1),
    scroll: num(p.scroll, 0, -20, 20),
    palette: stops,
    shift: num(p.shift, 0, 0, 1),
  });
  return {
    forge: {
      camera,
      lights,
      fog: { density: num(p.haze, 0.045, 0, 0.2), heightFalloff: layout === 'tunnel' ? 0 : 0.12, anisotropy: 0.5, noise: 0.7 },
      optics: { bloom: num(p.bloom, 0.18, 0, 0.6), streak: 0, exposure: num(p.exposure, 1.1, 0.25, 3), vignette: 0.45 },
      ambient: { sky: [0.0006, 0.0006, 0.0009], ground: [0.0002, 0.0002, 0.0002], strips: 0.02 },
      producers,
    },
  };
}

/** One-click starting points (GPULayerPanel's Looks row). */
export const ROOM_LOOKS: GpuShaderLook[] = [
  { id: 'arena', label: 'Arena', params: { drift: 0.15 } },
  { id: 'skyline', label: 'Skyline', params: { layout: 'city', columns: 64, rows: 24, width: 10, depth: 7, maxHeight: 2.6, echo: 5, palette: 'ocean', angle: 40, orbit: 0.03, scroll: 3, wave: 0.2, glowAbove: 1 } },
  { id: 'lattice', label: 'Lattice', params: { layout: 'lattice', columns: 96, rows: 32, width: 11, depth: 7, maxHeight: 2.8, echo: 3, fill: 0.55, palette: 'aurora', haze: 0.02, orbit: 0.05, drift: 0.3, scroll: 4, wave: 0.25 } },
  {
    id: 'barcode',
    label: 'Barcode corridor',
    params: { layout: 'barcode', columns: 96, rows: 14, width: 8, depth: 16, maxHeight: 2.2, echo: 2, glowAbove: 0.6, palette: 'mono', haze: 0.035, dolly: 1, dollyPeriod: 20, drift: 0.2, lens: 28, scroll: 6, wave: 0.3 },
    effects: [{ type: 'scanlines', params: { scanlinesIntensity: 0.2 } }, { type: 'filmGrain', params: { amount: 0.25 } }],
  },
  { id: 'wall', label: 'Signal wall', params: { layout: 'wall', columns: 80, rows: 36, width: 9, depth: 4.6, maxHeight: 1.2, minHeight: 0.02, echo: 4, palette: 'ocean', angle: 30, scroll: 5, wave: 0.2 } },
  { id: 'tunnel', label: 'Tunnel', params: { layout: 'tunnel', columns: 72, rows: 40, width: 5, depth: 6, maxHeight: 1.1, minHeight: 0.02, echo: 3, palette: 'ocean', haze: 0.03, glow: 0.18, glowAbove: 0.7, scroll: 8, wave: 0.2 } },
];
