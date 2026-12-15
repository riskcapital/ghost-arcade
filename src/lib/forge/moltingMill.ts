import type { GpuShaderDef, ParamControl } from '$lib/renderer/gpuShaderTypes';
import { deriveDefaults } from '$lib/renderer/gpuShaderTypes';

const controls: ParamControl[] = [
  { kind: 'slider', group: 'Molting', key: 'speed', label: 'Speed', min: 0, max: 2, step: 0.01, default: 0.72 },
  { kind: 'slider', group: 'Molting', key: 'pressure', label: 'Pressure', min: 0, max: 1, step: 0.01, default: 0.43 },
  { kind: 'slider', group: 'Molting', key: 'fracture', label: 'Fracture', min: 0, max: 1, step: 0.01, default: 0.65 },
  { kind: 'slider', group: 'Molting', key: 'memory', label: 'Memory', min: 0, max: 1, step: 0.01, default: 0.65 },
  { kind: 'slider', group: 'Molting', key: 'cohesion', label: 'Cohesion', min: 0, max: 1, step: 0.01, default: 0.76 },
  { kind: 'slider', group: 'Molting', key: 'regrowth', label: 'Regeneration', min: 0, max: 1, step: 0.01, default: 0.54 },
  { kind: 'slider', group: 'Material', key: 'foil', label: 'Foil width', min: 0.1, max: 2, step: 0.01, default: 0.94 },
  { kind: 'slider', group: 'Material', key: 'wire', label: 'Wire density', min: 0, max: 1, step: 0.01, default: 0.39 },
  { kind: 'slider', group: 'Material', key: 'current', label: 'Current', min: 0, max: 2, step: 0.01, default: 1.24 },
  { kind: 'color', group: 'Material', key: 'accent', label: 'Filament', default: [185, 255, 14] },
  { kind: 'slider', group: 'Camera', key: 'lens', label: 'Lens', min: 26, max: 100, step: 1, default: 58 },
  { kind: 'slider', group: 'Camera', key: 'angle', label: 'Orbit', min: -1.4, max: 1.4, step: 0.01, default: 0.18 },
  { kind: 'slider', group: 'Camera', key: 'bloom', label: 'Bloom', min: 0, max: 0.6, step: 0.01, default: 0.024 },
  { kind: 'slider', group: 'Camera', key: 'exposure', label: 'Exposure', min: 0.1, max: 3, step: 0.01, default: 1 },
];

export const millDef: GpuShaderDef = {
  id: 'forge-mill', label: 'Molting Mill', category: 'Generative',
  description: 'Glass sheds its skin in waves of twisted metal. Drive Pressure from audio and pull Fracture back to let the strands return.',
  paramSchema: controls, defaultParams: deriveDefaults(controls), nativeOnly: true, needsSource: false,
  looks: [
    { id: 'ecdysis', label: 'Ecdysis', params: {} },
    { id: 'razor', label: 'Razor Choir', params: { angle: -0.62, lens: 73, current: 0.16, wire: 0.23, foil: 1.73, speed: 0.36, pressure: 0.78 } },
    { id: 'rust', label: 'Blood Orange', params: { angle: 0.5, lens: 42, accent: [255, 38, 5], current: 1.64, wire: 1, fracture: 0.94, cohesion: 0.32, foil: 0.38 } },
    { id: 'frost', label: 'Cold Start', params: { angle: -0.24, lens: 59, accent: [80, 226, 255], current: 1, wire: 0.94, pressure: 0.12, fracture: 0.28, speed: 0.45 } },
  ],
  create: () => { throw new Error('Molting Mill requires the native Forge renderer'); },
};

export function millParams(values?: Record<string, unknown> | null) {
  const p = values ?? {};
  const n = (key: string) => {
    const slider = controls.find(c => c.key === key && c.kind === 'slider');
    if (!slider || slider.kind !== 'slider') throw new Error(key);
    const value = Number(p[key] ?? slider.default);
    return Number.isFinite(value) ? Math.max(slider.min, Math.min(slider.max, value)) : slider.default;
  };
  const accent = [185, 255, 14].map((d,i) => {
    const v = Array.isArray(p.accent) ? Number(p.accent[i]) : d;
    return Math.pow(Math.min(255, Math.max(0, Number.isFinite(v) ? v : d)) / 255, 2.2);
  });
  const a = n('angle');
  const target = [0.48, 0.93, 0];
  const spot = (position: number[], color: number[], intensity: number) =>
    ({ position, target, color, intensity, angle: 0.47, innerAngle: 0.22, softness: 1.4, shadow: true });
  return { forge: {
    camera: { position: [target[0]+3.25*Math.sin(a), 1.21, 3.25*Math.cos(a)], target, focalLength: n('lens'), focusDistance: 3.07, fStop: 7 },
    environment: { kind: 'studio', sun: [1.12, 0.35, 40, 6] },
    lights: [spot([-2,3.9,1.4],[1,0.94,0.83],1100), spot([1.8,2.6,-2.3],[0.64,0.81,1],1500)],
    fog: { density: 0.0, ambient: 0.001, heightFalloff: 0.1 },
    optics: { bloom: n('bloom'), exposure: n('exposure'), streak: 0.002, dispersion: 0.001, vignette: 0.32 },
    producers: [
      { kind: 'matter', preset: 'gyroid-glass', backdrop: 'black', morphSpeed: 0, ior: 1.49, dispersion: 0.016, frost: 0.035 },
      { kind: 'mill', speed: n('speed'), pressure: n('pressure'), fracture: n('fracture'), memory: n('memory'), cohesion: n('cohesion'), regrowth: n('regrowth'), foil: n('foil'), wire: n('wire'), current: n('current'), accent },
    ],
  } };
}
