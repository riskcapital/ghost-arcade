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
      'Push through an endless alley of hanging signs, rain-streaked shops, overhead cables and moving umbrellas.',
    settings: {
      seed: 19,
      travel: 0.56,
      ink: [6, 5, 12],
      paper: [255, 219, 138],
      accent: [251, 59, 19],
      second: [129, 192, 213],
      figures: 0.82,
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
      ink: [0, 0, 0],
      paper: [255, 255, 255],
      accent: [174, 208, 244],
      second: [238, 131, 91],
      cut: 0,
      line: 1.36,
      weather: 0,
      figures: 0.82,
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
    ],
  },
];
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
    mesh = scene === 4;
  dial('Perform', 'speed', 'Speed', 1, 0, 4);
  dial('Perform', 'travel', 'Travel rate', 1, -3, 3);
  dial('Perform', 'relief', city ? 'Building height' : 'Peak height', 1, 0.25, 1.7);
  dial('Perform', 'cut', ['Sign intensity', 'Sign scale', 'Rock etching', 'Rock etching', 'Colored wire'][scene], 0.8);
  dial('Perform', 'line', 'Line weight', 1, 0.25, 3);
  if (!mesh) dial('Perform', 'beams', 'Search beams', 0.84);
  dial('Perform', 'weather', city ? 'Rain' : scene === 2 ? 'Snow' : 'Dust', 0.48);
  if (mesh || scene === 1) dial('World', 'figures', mesh ? 'Rising points' : 'Crowd', 0.7);
  dial('World', 'seed', 'World seed', 27, 1, 9999, 1);
  if (!mesh) dial('World', 'depth', 'Parallax', 1, 0.2, 2);
  else dial('World', 'depth', 'Perspective', 1, 0.2, 1.32);
  if (scene !== 1) dial('World', 'detail', 'Detail', 0.8);
  else dial('World', 'detail', 'Pavement streaks', 0.8);
  if (!mesh) {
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
  return {
    forge: {
      producers: [],
      inkPlate: {
        scene,
        ...rest,
        ...colors,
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
