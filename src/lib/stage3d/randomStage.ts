/**
 * "Random stage": a practical but wild stage design. The screen rig comes
 * from the procedural layout generator (randomLayout.ts: mainstage, fan,
 * tower, club wrap, minimal); the show around it is one of the designed
 * looks below (rig, beams, lasers, LED layout, haze), varied a little, with
 * the crowd and who plays. The venue, lighting and placed gear are kept, so the
 * result still stands in the room the user chose.
 */
import { generateRandomScene } from './randomLayout';
import {
  DEFAULT_ATMOSPHERE,
  DEFAULT_CROWD,
  type Stage3DAtmosphere,
  type Stage3DPerformers,
  type Stage3DScene,
} from './types';

function rand(min: number, max: number, random: () => number): number {
  return min + random() * (max - min);
}

function pick<T>(list: readonly T[], random: () => number): T {
  return list[Math.floor(random() * list.length)] as T;
}

type Look = {
  name: string;
  performers: Stage3DPerformers[];
  fx: Partial<Stage3DAtmosphere>;
};

/** Lighting designs a production designer would pitch, each coherent:
 *  rig, beam pattern and palette, lasers, LED layout and haze together. */
const LOOKS: Look[] = [
  {
    name: 'Laser show',
    performers: ['dj'],
    fx: { rig: 'arena', beamPattern: 'alternate', beamPalette: 'cyan-magenta', lasers: true, laserPattern: 'sheet', laserPalette: 'custom', laserColor: '#39ff4a', strips: true, stripLayout: 'pillars', stripPattern: 'kickflash', hazeDensity: 1.3 },
  },
  {
    name: 'Arena rock',
    performers: ['band'],
    fx: { rig: 'arena', beamPattern: 'fan', beamPalette: 'white', lasers: false, strips: true, stripLayout: 'edge', stripPattern: 'pulse', hazeDensity: 1.0 },
  },
  {
    name: 'Cathedral',
    performers: ['band', 'dj'],
    fx: { rig: 'pyramid', beamPattern: 'fan', beamPalette: 'custom', beamColor: '#6a5cff', lasers: false, strips: true, stripLayout: 'outline', stripPattern: 'fill', hazeDensity: 1.2 },
  },
  {
    name: 'Festival sky',
    performers: ['dj', 'band'],
    fx: { rig: 'sky', beamPattern: 'searchlight', beamPalette: 'rainbow', lasers: true, laserPattern: 'fan', laserPalette: 'rainbow', strips: true, stripLayout: 'all', stripPattern: 'chase', hazeDensity: 1.1 },
  },
  {
    name: 'Club crossfire',
    performers: ['dj'],
    fx: { rig: 'cross', beamPattern: 'alternate', beamPalette: 'amber-blue', lasers: true, laserPattern: 'sweep', laserPalette: 'custom', laserColor: '#ff3df0', strips: true, stripLayout: 'pillars', stripPattern: 'chase', hazeDensity: 1.4 },
  },
  {
    name: 'Techno strobe',
    performers: ['dj'],
    fx: { rig: 'arena', beamPattern: 'punch', beamPalette: 'white', lasers: true, laserPattern: 'strobe', laserPalette: 'custom', laserColor: '#39ff4a', strips: true, stripLayout: 'edge', stripPattern: 'kickflash', hazeDensity: 1.5 },
  },
];

export function randomStageScene(current: Stage3DScene, random: () => number = Math.random): Stage3DScene {
  const rig = generateRandomScene();
  const look = pick(LOOKS, random);
  const performers = pick(look.performers, random);
  const atmosphere: Stage3DAtmosphere = {
    ...DEFAULT_ATMOSPHERE,
    beams: true,
    haze: true,
    beamBrightness: rand(0.9, 1.4, random),
    laserBrightness: rand(0.8, 1.3, random),
    laserHeads: pick([4, 6, 8], random),
    laserFloor: random() < 0.6,
    stripBrightness: rand(1, 1.8, random),
    ...look.fx,
    hazeDensity: (look.fx.hazeDensity ?? 1) * rand(0.85, 1.15, random),
  };
  return {
    ...current,
    name: `${look.name} · ${rig.name}`,
    nodes: rig.nodes,
    atmosphere,
    performers,
    crowd: {
      ...DEFAULT_CROWD,
      ...(current.crowd ?? {}),
      density: rand(0.55, 1, random),
      barricade: random() < 0.6,
      phoneAmount: rand(0.08, 0.4, random),
    },
  };
}
