import type { ParamControl } from '$lib/renderer/gpuShaderTypes';

// "smoke" stays the original haze amount so saved automation keeps working.
const visible = { smokeEnabled: true };
const slider = (key: string, label: string, min: number, max: number, value: number): ParamControl =>
  ({ kind: 'slider', group: 'Smoke', key, label, min, max, default: value, step: 0.01, showWhen: visible });

export const smokeControls: ParamControl[] = [
  { kind: 'toggle', group: 'Smoke', key: 'smokeEnabled', label: 'Volumetric smoke', default: false },
  slider('smokeDensity', 'Density', 0, 3, 0.75),
  slider('smokeSpeed', 'Flow speed', 0, 3, 1),
  slider('smokeSwirl', 'Swirl', -3, 3, 1.15),
  slider('smokeLift', 'Lift', -1.5, 1.5, 0.48),
  slider('smokeWind', 'Crosswind', -1.5, 1.5, 0.08),
  slider('smokeTurbulence', 'Turbulence', 0, 2, 0.67),
  slider('smokeWrap', 'Surface deflection', 0, 1, 0.88),
  slider('smokeLife', 'Persistence (s)', 0.2, 8, 2.8),
  slider('smokeWidth', 'Source width', 0.08, 1.4, 0.58),
  slider('smokeX', 'Source X', -1.4, 1.4, 0),
  slider('smokeY', 'Source height', -0.4, 2.3, 0.19),
  slider('smokeZ', 'Source depth', -1.4, 1.4, 0.08),
  { kind: 'color', group: 'Smoke', key: 'smokeTint', label: 'Smoke tint', default: [189, 211, 244], showWhen: visible },
];

export function forgeSmoke(p: Record<string, unknown>, n: (key: string) => number) {
  if (p.smokeEnabled !== true) return undefined;
  const input = p.smokeTint;
  const tint = [189, 211, 244].map((fallback, i) => {
    const channel = Array.isArray(input) ? Number(input[i]) : fallback;
    return (Math.min(255, Math.max(0, Number.isFinite(channel) ? channel : fallback)) / 255) ** 2.2;
  });
  return {
    density: n('smokeDensity'), speed: n('smokeSpeed'), swirl: n('smokeSwirl'),
    lift: n('smokeLift'), wind: n('smokeWind'), turbulence: n('smokeTurbulence'),
    wrap: n('smokeWrap'), life: n('smokeLife'), width: n('smokeWidth'),
    source: [n('smokeX'), n('smokeY'), n('smokeZ')], tint,
  };
}
