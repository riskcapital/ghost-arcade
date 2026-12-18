import { inkDefs } from '../../forge/ink';
import type { NodeDef, ParamDef, PortDef } from './nodes';
import type { PortType } from './graph';

// Reuse the native Specters' units, steps and limits. Custom graphs can route
// exposed colors and faders into the same settings as the built-in editions.
const controls = inkDefs.flatMap((d) => d.paramSchema);
function settings(keys: string): ParamDef[] {
  return keys.split(' ').map((key): ParamDef => {
    // The layer panel picks landmark kinds with checkboxes now; a Studio graph
    // still routes one kind (0 off, 1–4), which ink.ts's structureMask reads.
    if (key === 'shrine') return { key, kind: 'int', label: '0 Off · 1 Abbey · 2 Spires · 3 Eye · 4 Rings', min: 0, max: 4, step: 1, default: 0 };
    const p = controls.find((c) => c.key === key);
    if (p?.kind === 'color') return { key, kind: 'color', label: p.label, default: p.default };
    if (p?.kind !== 'slider') throw new Error('Unknown Ink setting ' + key);
    const names: Record<string, string> = {
      relief: 'World scale',
      cut: 'Signs / etching / threads',
      detail: 'Detail',
      weather: 'Rain / snow / dust',
      disc: 'Disc radius',
      depth: 'Parallax',
      altitude: 'Flight / hover height',
      shrine: '0 Off · 1 Abbey · 2 Spires · 3 Eye · 4 Rings',
    };
    return {
      key,
      label: names[key] ?? p.label,
      kind: p.step === 1 ? 'int' : 'number',
      min: p.min,
      max: p.max,
      step: p.step,
      default: p.default,
    };
  });
}

function branch(type: PortType, label: string, keys: string, description: string): NodeDef {
  return {
    type,
    label,
    description,
    family: 'ink',
    inputs: [],
    outputs: [{ key: 'out', label, type }],
    params: settings(keys),
  };
}

export const INK_BRANCHES = [
  branch(
    'inkFigure',
    'Paper Anatomy',
    'build reach turn stride mask echo skin fracture',
    'Change proportions, gait and gesture, or keep the figure suspended between a mask and a body.',
  ),
  branch(
    'inkLighting',
    'Sculpture Light',
    'keyLight',
    'Sweep the key across the facets to shift illumination and shadow direction.',
  ),
  branch(
    'inkCamera',
    'Ink Camera',
    'speed travel zoom cameraX cameraY cameraRoll depth altitude',
    'Track, reverse, zoom or roll the printed world. Negative travel reverses the path.',
  ),
  branch(
    'inkTerrain',
    'Mountain Flight',
    'flight bank warp quake horizon',
    'Fly down the valley or return to the side view. Bass bends the ground. Use Ink Camera to set altitude.',
  ),
  branch(
    'inkArchitecture',
    'Alien Shrines',
    'shrine ruins spire_size',
    'Place abbeys, spires, eyes or suspended rings on the mountain walls in forward flight.',
  ),
  branch(
    'inkTraffic',
    'Market Traffic',
    'cars robots glide',
    'Send hover traffic and walking droids down Last Market with moving ground shadows.',
  ),
  branch('inkShadow', 'Ground Shadows', 'shadows', 'Control contact shadows for the figure or street traffic.'),
  branch(
    'inkSky',
    'Ink Sky',
    'beams sweep fog disc sunX',
    'Print shafts of light and atmospheric depth. The street canyon hides the solar disc.',
  ),
  branch('inkWeather', 'Ink Weather', 'weather wind', 'Bend the rain, snow or drifting dust in the scene.'),
  branch(
    'inkPrint',
    'Print Process',
    'ink paper accent second line grain screen bleed contrast',
    'Re-ink all four plates, shift registration and adjust halftone, grain and line weight.',
  ),
  branch(
    'inkMusic',
    'Ink Music',
    'swell hitForce palette storm pace windows',
    'Map Music Motion to window chases, impacts, ink color, weather and travel.',
  ),
];

// Scene-specific extras stay on the root, avoiding a traffic cable on the wire landscape.
const inputs: PortDef[] = INK_BRANCHES.map((b) => ({ ...b.outputs[0], key: b.type }));
export const INK_NODES: NodeDef[] = [
  {
    type: 'inkPlate',
    label: 'Ink World',
    description: 'A full-frame figure, city or landscape. Connect directly to Ink on Output.',
    family: 'ink',
    inputs,
    outputs: [{ key: 'out', type: 'ink', label: 'Ink' }],
    params: [
      {
        key: 'sceneId',
        kind: 'select',
        label: 'Edition',
        default: inkDefs[0].id,
        options: inkDefs.map(({ id, label }) => ({ value: id, label })),
      },
      ...settings('seed relief detail cut figures crossing').map((p) =>
        p.key === 'figures' ? { ...p, label: 'Umbrellas / rising points', default: 0 } : p,
      ),
    ],
  },
  ...INK_BRANCHES,
];
