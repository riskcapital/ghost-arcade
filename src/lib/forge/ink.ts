import { INK_IDS, type InkId } from './inkIds';
import { APPARITION_CATEGORY } from './apparition';
import { deriveDefaults, type GpuShaderDef, type ParamControl, type GpuShaderLook } from '../renderer/gpuShaderTypes';
import type { AudioMotion } from '../audio/audioMotion';

type Params = Record<string, unknown>;
type Edition = { label: string; description: string; settings: Params; looks: GpuShaderLook[] };
const editions: Edition[] = [
  {
    label: 'Black Rain',
    description:
      'A lateral rooftop chase. Lit windows, stepped spires, roof tanks and sweeping white searchlights in a city of black ink.',
    settings: {
      seed: 43,
      ink: [2, 2, 3],
      paper: [251, 250, 247],
      accent: [235, 31, 21],
      second: [247, 248, 246],
      bleed: 0,
      weather: 0.63,
      disc: 0.92,
      relief: 1.23,
      contrast: 1.18,
    },
    looks: [
      {
        id: 'silver',
        label: 'Silver nitrate',
        params: {
          accent: [250, 250, 250],
          second: [232, 232, 232],
          seed: 39,
          beams: 1,
          disc: 0,
          grain: 0.74,
          contrast: 1.32,
        },
      },
      {
        id: 'radio',
        label: 'Red transmitter',
        params: {
          paper: [254, 69, 38],
          second: [255, 171, 68],
          accent: [255, 250, 224],
          contrast: 1.12,
          weather: 0.06,
          seed: 133,
          travel: -0.62,
        },
      },
    ],
  },
  {
    label: 'Last Market',
    description:
      'Push through an endless alley of hanging signs, rain-streaked shops, overhead cables, hover traffic and patrolling robots.',
    settings: {
      seed: 19,
      travel: 0.56,
      ink: [6, 5, 12],
      paper: [255, 219, 138],
      accent: [251, 59, 19],
      second: [129, 192, 213],
      figures: 0,
      cars: 0.84,
      robots: 0.73,
      contrast: 1.07,
      grain: 0.5,
      bleed: 0.56,
      weather: 0.55,
      cut: 0.86,
    },
    looks: [
      {
        id: 'jade',
        label: 'Jade arcade',
        params: {
          seed: 31,
          accent: [104, 255, 161],
          paper: [250, 184, 111],
          second: [127, 126, 218],
          cameraRoll: -9,
          zoom: 1.2,
          screen: 0.67,
        },
      },
      {
        id: 'empty',
        label: 'After curfew',
        params: {
          figures: 0,
          cars: 0,
          robots: 0,
          ink: [4, 2, 12],
          paper: [250, 251, 255],
          second: [149, 150, 173],
          accent: [213, 217, 229],
          cut: 0.42,
          weather: 1,
          travel: -0.8,
          beams: 1,
        },
      },
      { id: 'umbrellas', label: 'Umbrella district', params: { figures: 0.82, cars: 0, robots: 0 } },
    ],
  },
  {
    label: 'Signal Pass',
    description: 'Ink-cut mountain faces, black pine forests and a single train light crossing a high viaduct.',
    settings: {
      seed: 42,
      ink: [3, 9, 14],
      paper: [227, 235, 233],
      accent: [251, 47, 15],
      second: [251, 171, 66],
      cut: 1,
      weather: 0.29,
      wind: -0.64,
      travel: 0.66,
      disc: 0.72,
      sunX: -0.29,
      beams: 0.91,
      bleed: 0,
      contrast: 1.05,
    },
    looks: [
      {
        id: 'snow',
        label: 'Whiteout',
        params: {
          seed: 91,
          weather: 1,
          wind: 0.89,
          fog: 0.92,
          disc: 0,
          relief: 1.45,
          ink: [13, 24, 49],
          cameraY: 0.2,
          contrast: 0.85,
        },
      },
      {
        id: 'last',
        label: 'Last crossing',
        params: {
          seed: 70,
          paper: [250, 148, 67],
          ink: [13, 4, 21],
          accent: [255, 223, 159],
          weather: 0,
          disc: 1.22,
          travel: -0.28,
          beams: 1,
        },
      },
    ],
  },
  {
    label: 'Umbra Basin',
    description: 'A rust-red eclipse above buried relay stations. Cut stone pylons sweep light through drifting dust.',
    settings: {
      seed: 69,
      travel: 0.42,
      ink: [12, 4, 10],
      paper: [255, 239, 183],
      accent: [239, 67, 29],
      second: [235, 155, 45],
      sunX: 0.21,
      disc: 1.05,
      weather: 0.14,
      wind: 0.78,
      grain: 0.66,
      screen: 0.55,
      fog: 0.68,
      beams: 1,
      contrast: 1.09,
    },
    looks: [
      {
        id: 'sulphur',
        label: 'Sulphur mine',
        params: {
          seed: 87,
          accent: [204, 215, 32],
          second: [245, 122, 70],
          paper: [250, 248, 195],
          travel: 1.1,
          sunX: -0.3,
          relief: 1.55,
        },
      },
      {
        id: 'negative',
        label: 'Negative exposure',
        params: {
          ink: [236, 223, 197],
          accent: [43, 46, 76],
          paper: [17, 9, 35],
          second: [136, 32, 54],
          disc: 0.84,
          weather: 0,
          grain: 0.71,
          screen: 0.08,
        },
      },
    ],
  },
  {
    label: 'Null Summit',
    description:
      'Moving peaks stitched from white triangulated ridges. Each face hides the lines behind it as the mountain folds.',
    settings: {
      seed: 77,
      flight: 1,
      ink: [0, 0, 0],
      paper: [255, 255, 255],
      accent: [174, 208, 244],
      second: [238, 131, 91],
      cut: 0,
      line: 1.36,
      weather: 0,
      figures: 0,
      cars: 0.84,
      robots: 0.73,
      grain: 0.035,
      screen: 0,
      bleed: 0,
      contrast: 1,
      travel: 0.7,
      detail: 0.58,
      relief: 1.1,
    },
    looks: [
      {
        id: 'seismic',
        label: 'Seismograph',
        params: {
          detail: 1,
          relief: 1.33,
          cut: 0.9,
          accent: [255, 46, 23],
          second: [255, 171, 52],
          travel: 1.5,
          cameraRoll: 6,
        },
      },
      {
        id: 'blueprint',
        label: 'Carbon copy',
        params: {
          ink: [235, 236, 227],
          paper: [13, 9, 25],
          accent: [34, 61, 168],
          second: [117, 37, 61],
          cut: 0.65,
          line: 1.58,
          detail: 0.35,
          zoom: 1.34,
        },
      },
      { id: 'summit', label: 'Original summit', params: { flight: 0, horizon: 0, warp: 0 } },
    ],
  },
  {
    label: 'Vesper Divide',
    description: 'Fly through a procession of tiered monasteries above wind-cut alpine valleys.',
    settings: {
      flight: 1,
      shrine: 1,
      seed: 137,
      travel: 0.94,
      ink: [6, 11, 17],
      paper: [235, 236, 218],
      accent: [247, 62, 31],
      second: [251, 173, 99],
      relief: 1.21,
      sunX: -0.24,
      disc: 0.78,
      weather: 0.29,
      bleed: 0.04,
      bank: 0.52,
      ruins: 1,
      altitude: 0.52,
    },
    looks: [
      {
        id: 'ivory',
        label: 'Ivory bells',
        params: { ink: [26, 20, 39], paper: [249, 226, 188], disc: 1.18, seed: 72, altitude: 0.67, weather: 0 },
      },
      {
        id: 'shroud',
        label: 'Cloud burial',
        params: { fog: 0.96, altitude: 0.22, seed: 405, weather: 0.92, wind: 0.76, spire_size: 0.9, beams: 1 },
      },
    ],
  },
  {
    label: 'Stone Choir',
    description:
      'Needle cathedrals cluster beneath revolving rose windows and tension cables in a drowned blue ravine.',
    settings: {
      flight: 1,
      shrine: 2,
      seed: 94,
      travel: 0.76,
      ink: [2, 5, 17],
      paper: [114, 184, 226],
      accent: [255, 191, 103],
      second: [229, 63, 19],
      relief: 1.39,
      sunX: 0.11,
      disc: 1.22,
      weather: 0.22,
      contrast: 1.14,
      ruins: 1,
      spire_size: 0.92,
      altitude: 0.69,
      grain: 0.55,
    },
    looks: [
      {
        id: 'choir',
        label: 'Coral organ',
        params: {
          ink: [17, 2, 15],
          paper: [255, 125, 107],
          accent: [255, 246, 161],
          disc: 0.49,
          bank: 0.81,
          seed: 416,
        },
      },
      {
        id: 'vellum',
        label: 'Illuminated manuscript',
        params: {
          ink: [237, 224, 178],
          paper: [20, 16, 30],
          accent: [181, 10, 20],
          weather: 0,
          screen: 0.73,
          seed: 114,
        },
      },
    ],
  },
  {
    label: 'Heliograph',
    description: 'An eclipse procession through a desert of basalt forks holding suspended mechanical eyes.',
    settings: {
      flight: 1,
      shrine: 3,
      seed: 76,
      ink: [15, 5, 14],
      paper: [255, 239, 186],
      accent: [248, 63, 19],
      second: [250, 136, 27],
      disc: 1.27,
      sunX: -0.17,
      weather: 0.08,
      wind: 0.87,
      ruins: 1,
      beams: 0.83,
      contrast: 1.08,
      relief: 1.08,
      altitude: 0.39,
      bank: 0.34,
    },
    looks: [
      {
        id: 'salt',
        label: 'Salt flats',
        params: {
          seed: 93,
          accent: [191, 188, 151],
          paper: [254, 252, 244],
          ink: [8, 12, 27],
          relief: 0.6,
          bank: 0.62,
          spire_size: 1,
        },
      },
      {
        id: 'burn',
        label: 'Thermal vision',
        params: {
          seed: 761,
          accent: [255, 37, 100],
          second: [255, 131, 4],
          ink: [14, 0, 42],
          cameraRoll: -12,
          zoom: 1.24,
          travel: 1.2,
        },
      },
    ],
  },
  {
    label: 'Hanging Sea',
    description: 'Suspended sanctuaries, gravity wells and enormous tilted orbits float above weathered terraces.',
    settings: {
      flight: 1,
      shrine: 4,
      seed: 87,
      travel: 0.65,
      ink: [7, 8, 19],
      paper: [240, 255, 222],
      accent: [36, 170, 159],
      second: [254, 114, 59],
      disc: 0.93,
      sunX: 0.22,
      weather: 0.17,
      ruins: 1,
      beams: 1,
      altitude: 0.51,
      bank: 0.65,
      relief: 1.07,
      spire_size: 0.88,
    },
    looks: [
      {
        id: 'honey',
        label: 'Amber tides',
        params: { accent: [249, 145, 39], ink: [17, 5, 6], second: [255, 217, 91], seed: 445, weather: 0 },
      },
      {
        id: 'magnet',
        label: 'Magnetic north',
        params: { accent: [133, 78, 220], second: [30, 255, 177], weather: 0.61, seed: 212, bank: 1, travel: -0.6 },
      },
    ],
  },
  {
    label: 'Second Skin',
    description:
      'A constellation learns to walk. Folded ivory planes approach, unfold into a suspended mask and dissolve into threads.',
    settings: {
      seed: 37,
      ink: [6, 8, 15],
      paper: [255, 249, 226],
      accent: [255, 65, 32],
      second: [93, 201, 239],
      line: 1.12,
      grain: 0.19,
      screen: 0.05,
      bleed: 0.09,
      contrast: 1.02,
      weather: 0.18,
      depth: 0.96,
      cut: 0.62,
      detail: 0.78,
      relief: 1,
      palette: 0.9,
    },
    looks: [
      {
        id: 'oracle',
        label: 'Oracle',
        params: {
          mask: 1,
          travel: 0.48,
          accent: [255, 165, 33],
          second: [243, 48, 46],
          ink: [26, 3, 9],
          fracture: 0.64,
          turn: 0.73,
        },
      },
      {
        id: 'trace',
        label: 'Afterimage',
        params: {
          skin: 0.12,
          mask: 0,
          accent: [38, 252, 221],
          second: [212, 87, 255],
          cut: 1,
          detail: 1,
          reach: 0.85,
          seed: 234,
        },
      },
      {
        id: 'witness',
        label: 'Witness',
        params: {
          mask: 0,
          ink: [29, 32, 39],
          paper: [240, 251, 254],
          cut: 0.17,
          fracture: 0.04,
          build: 0.8,
          turn: 0.65,
          seed: 59,
        },
      },
    ],
  },
];
// Landmark kinds, in the render core's order (bit 0 = 1 Abbey … bit 3 = 4 Rings).
const STRUCTURES = [
  { key: 'shrineAbbey', label: 'Monasteries' },
  { key: 'shrineSpires', label: 'Cathedrals' },
  { key: 'shrineEye', label: 'Basalt forks' },
  { key: 'shrineRings', label: 'Ring sanctuaries' },
];
/** The selected landmark kinds as a bit mask. A saved layer from before
 *  the checkboxes keeps its single kind; a flight scene keeps at least one. */
function structureMask(scene: number, values: Params | null | undefined) {
  const own = Number(editions[scene].settings.shrine ?? 0);
  const ticked = STRUCTURES.some((k) => typeof values?.[k.key] === 'boolean');
  let mask = 0;
  if (ticked) STRUCTURES.forEach((k, i) => values?.[k.key] === true && (mask |= 1 << i));
  else {
    const old = Number(values?.shrine);
    const kind = Number.isFinite(old) && values?.shrine !== undefined ? Math.round(old) : own;
    if (kind >= 1 && kind <= 4) mask = 1 << (kind - 1);
  }
  if (!mask && own > 0) mask = 1 << (own - 1);
  return mask;
}
function schema(scene: number, settings: Params) {
  const controls: ParamControl[] = [];
  const dial = (group: string, key: string, label: string, value: number, min = 0, max = 1, step = 0.01) => {
    controls.push({
      kind: 'slider',
      key,
      label,
      group,
      min,
      max,
      step,
      resets: key === 'seed',
      default: Number(settings[key] ?? value),
    });
  };
  const city = scene < 2,
    mesh = scene === 4,
    figure = scene === 9;
  dial('Perform', 'speed', 'Speed', 1, 0, 4);
  dial('Perform', 'travel', 'Travel rate', 1, -3, 3);
  dial('Perform', 'relief', figure ? 'Figure size' : city ? 'Building height' : 'Peak height', 1, 0.25, 1.7);
  dial(
    'Perform',
    'cut',
    figure
      ? 'Threads'
      : (['Sign intensity', 'Sign scale', 'Rock etching', 'Rock etching', 'Colored wire'][scene] ?? 'Rock etching'),
    0.8,
  );
  dial('Perform', 'line', 'Line weight', 1, 0.25, 3);
  if (figure) {
    dial('Figure', 'build', 'Body width', 0.48);
    dial('Figure', 'reach', 'Arm gesture', 0.48);
    dial('Figure', 'turn', 'Turn', 0.45);
    dial('Figure', 'stride', 'Stride', 0.68);
    dial('Figure', 'mask', 'Mask · 0 Body / ½ Morph / 1 Face', 0.5);
    dial('Figure', 'echo', 'Split profiles', 0.64);
    dial('Figure', 'skin', 'Facet fill', 0.95);
    dial('Figure', 'fracture', 'Separation', 0.26);
    dial('Lighting', 'keyLight', 'Light angle', 0.25, -1, 1);
    dial('Lighting', 'shadows', 'Ground shadows', 0.9);
  }
  if (!mesh && !figure) dial('Perform', 'beams', 'Search beams', 0.84);
  dial('Perform', 'weather', city ? 'Rain' : scene === 2 ? 'Snow' : 'Dust', 0.48);
  if (city) dial('Music', 'windows', 'Window chase', 0.86);
  if (scene === 1) {
    dial('Traffic', 'cars', 'Flying cars', 0.84);
    dial('Traffic', 'robots', 'Droids', 0.73);
    dial('Traffic', 'glide', 'Traffic speed', 0.58);
    dial('Traffic', 'altitude', 'Hover height', 0.45);
    dial('Traffic', 'shadows', 'Ground shadows', 0.9);
  }
  if (!city && !figure) {
    dial('Terrain', 'warp', 'Ground warp', 0.49);
    dial('Terrain', 'quake', 'Audio displacement', 0.83);
    dial('Terrain', 'horizon', 'Distant peaks', 0.87);
    dial('Flight', 'bank', 'Path curvature', 0.48);
    dial('Flight', 'altitude', 'Flight altitude', 0.49);
    dial('Flight', 'flight', 'Forward flight', 0, 0, 1, 1);
    if (!mesh) {
      // One checkbox per landmark kind; several mix in the same flight.
      const own = Number(settings.shrine ?? 0);
      const keepOne = own > 0 ? STRUCTURES.map((k) => k.key) : undefined;
      for (const [i, k] of STRUCTURES.entries())
        controls.push({ ...k, kind: 'toggle', group: 'Shrines', default: own === i + 1, keepOne });
      dial('Shrines', 'ruins', 'Landmark density', 1);
      dial('Shrines', 'spire_size', 'Monument scale', 0.69);
      dial('Music', 'windows', 'Window chase', 0.86);
    }
    if (scene === 2) dial('Shrines', 'crossing', 'Railway', 1, 0, 1, 1);
  }
  if (mesh || scene === 1) dial('World', 'figures', mesh ? 'Rising points' : 'Umbrellas', 0.7);
  dial('World', 'seed', 'World seed', 27, 1, 9999, 1);
  if (!mesh) dial('World', 'depth', 'Parallax', 1, 0.2, 2);
  else dial('World', 'depth', 'Perspective', 1, 0.2, 1.32);
  if (scene !== 1) dial('World', 'detail', 'Detail', 0.8);
  else dial('World', 'detail', 'Pavement streaks', 0.8);
  if (!mesh && !figure) {
    dial('World', 'sweep', 'Beam sweep speed', 1, 0, 3);
    dial('World', 'fog', 'Atmospheric wash', 0.5);
    if (scene !== 1) {
      dial('World', 'disc', scene === 0 ? 'Moon size' : 'Sun size', 0.65, 0, 1.5);
      dial('World', 'sunX', 'Disc position', 0.18, -1, 1);
    }
  }
  dial('World', 'wind', 'Wind', 0.2, -1, 1);
  for (const [key, label] of Object.entries({
    ink: 'Black plate',
    paper: 'Paper',
    accent: 'Spot color',
    second: 'Second ink',
  })) {
    controls.push({ kind: 'color', key, label, group: 'Print', default: settings[key] as [number, number, number] });
  }
  dial('Print', 'contrast', 'Contrast', 1.1, 0.5, 2);
  dial('Print', 'grain', 'Paper grain', 0.4);
  dial('Print', 'screen', 'Halftone', 0.26);
  dial('Print', 'bleed', 'Registration shift', 0.32);
  dial('Camera', 'zoom', 'Zoom', 1, 0.65, 2.8);
  dial('Camera', 'cameraX', 'Camera X', 0, -1, 1);
  dial('Camera', 'cameraY', 'Camera Y', 0, -1, 1);
  dial('Camera', 'cameraRoll', 'Camera roll (°)', 0, -360, 360, 0.5);
  dial('Music', 'swell', 'Swell', 0.9);
  dial('Music', 'hitForce', 'Hit emphasis', 0.84);
  dial('Music', 'palette', 'Glide to color', 0.68);
  dial('Music', 'storm', 'Swell to weather', mesh ? 0 : 0.35);
  dial('Music', 'pace', 'Music to speed', 0.42);
  return controls;
}
export const inkDefs: GpuShaderDef[] = editions.map(({ label, description, looks, settings }, scene) => {
  const paramSchema = schema(scene, settings);
  return {
    id: INK_IDS[scene],
    category: APPARITION_CATEGORY,
    label,
    description,
    looks,
    paramSchema,
    defaultParams: deriveDefaults(paramSchema),
    nativeOnly: true,
    needsSource: false,
    create: () => {
      throw new Error(label + ' requires native Apparition');
    },
  };
});
export function inkParams(id: InkId, values: Params | null | undefined, motion: AudioMotion | null) {
  const scene = INK_IDS.indexOf(id);
  const sliders: Record<string, number> = {},
    colors: Record<string, number[]> = {};
  for (const c of inkDefs[scene].paramSchema) {
    const v = values?.[c.key];
    if (c.kind === 'slider')
      sliders[c.key] = typeof v === 'number' && Number.isFinite(v) ? Math.max(c.min, Math.min(c.max, v)) : c.default;
    if (c.kind === 'color')
      colors[c.key] = c.default.map((d, i) =>
        Array.isArray(v) && Number.isFinite(v[i]) ? Math.round(Math.min(255, Math.max(0, v[i]))) : d,
      );
  }
  const { pace, speed, swell, hitForce, palette, storm, weather, ...rest } = sliders;
  const shrines = structureMask(scene, values);
  return {
    forge: {
      producers: [],
      inkPlate: {
        scene,
        ...rest,
        ...colors,
        shrines,
        shrine: shrines ? Math.log2(shrines & -shrines) + 1 : 0,
        speed: Math.min(4, speed * (1 + pace * ((motion?.rate ?? 1) - 1))),
        // The existing rain streaks retain their seeded paths. A swell
        // adds new streaks only at the end of the set.
        weather: Math.min(1, weather * (1 + (motion?.swell ?? 0) * storm)),
        energy: (motion?.swell ?? 0) * swell,
        hit: (motion?.pulse ?? 0) * hitForce,
        tint: (motion?.glide ?? 0) * palette,
      },
    },
  };
}
