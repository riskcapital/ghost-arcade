/**
 * The Studio's 3D world: the scene's objects stand out of a wall as blocks,
 * seen face-on, lit by a sun and a fill light, with gravity running down the
 * projection. Optional on an Interactive scene (`InteractiveScene.world`): a
 * scene without one is the flat 2D Studio scene it always was.
 *
 * The world holds no geometry of its own. The scene's solid objects are the
 * blocks (their outline is the block's front face, their depth `height ×
 * depthScale`), so a flat effect and its block always share one outline and
 * the Studio's shape overlay stays the outline editor. See relief.ts.
 *
 * Validation is strict, in the style of sceneModel.ts: a value outside its
 * range is clamped, a field of the wrong type throws with where and what.
 */
import { validateRoom, type Room } from './roomModel';

export const SURFACE_FINISHES = ['stone', 'matte', 'chrome', 'glass', 'neon', 'ink', 'light'] as const;
export type SurfaceFinishPreset = (typeof SURFACE_FINISHES)[number];
/** How a block looks. `light` is a real object: only the light falling on it
 *  is drawn (for projection onto physical blocks). */
export type SurfaceFinish = {
  preset: SurfaceFinishPreset;
  color: string;
  /** The block's own Apparition stage material (`inherit`: the stage's
   *  surface). Unset: the legacy preset decides (interactiveStage.ts). */
  stage?: StageSurface | 'inherit';
};

/** How the 2D effects meet the world: thrown onto it as projector light (lit,
 *  shadowed, wetted, hidden behind balls), laid over it, or left out. */
/** Where the world's shape comes from: blocks standing out of a flat wall,
 *  seen face-on, or the real objects in front of the projector (roomModel.ts). */
export const WORLD_SOURCES = ['wall', 'room'] as const;
export type WorldSource = (typeof WORLD_SOURCES)[number];

/** How the world's surfaces are drawn: shaded with their finishes, or not at
 *  all, so only the effects show (the real objects are the canvas). */
export const WORLD_LOOKS = ['shaded', 'effects'] as const;
export type WorldLook = (typeof WORLD_LOOKS)[number];

/** Apparition Interactive Stage (native desktop): the surfaces' material,
 *  the orbs' finish, and whether the native engine draws the world at all
 *  (`classic` keeps the Studio's own renderer). Optional: a scene saved
 *  without it plays with the defaults. */
export const STAGE_SURFACES = ['obsidian', 'limestone', 'chrome', 'brass', 'crystal-glass', 'alabaster', 'real-object'] as const;
export type StageSurface = (typeof STAGE_SURFACES)[number];
export const ORB_FINISHES = ['mercury', 'crystal', 'obsidian', 'emissive', 'soap', 'snow'] as const;
export type OrbFinish = (typeof ORB_FINISHES)[number];
export const STAGE_ENGINES = ['apparition', 'classic'] as const;
export type StageEngine = (typeof STAGE_ENGINES)[number];
/** The backdrop wall: `match` pairs it with the stage (limestone behind
 *  obsidian, obsidian behind limestone); `catcher` shows only light. */
export const WALL_SURFACES = ['match', 'obsidian', 'limestone', 'chrome', 'brass', 'alabaster', 'catcher'] as const;
export type WallSurface = (typeof WALL_SURFACES)[number];
/** Music motion on the stage: unset plays at the default amount. */
export type StageMusic = { on: boolean; amount: number };
/**
 * Every field past `orbs` is optional: unset, the core's own look plays
 * (interactive_stage.rs), so a scene saved before them looks the same.
 */
export type ApparitionStage = {
  engine: StageEngine;
  surface: StageSurface;
  orbs: OrbFinish;
  wallSurface?: WallSurface;
  /** #rrggbb: the band of Glowing bands orbs. */
  orbGlowColor?: string;
  /** 0..1: share of hero orbs (a little over twice the size). */
  heroShare?: number;
  /** 0..0.08 metres of chamfer on every front edge. */
  bevel?: number;
  /** Key light, degrees round the wall from 12 o'clock and up off it. */
  keyAzimuth?: number;
  keyElevation?: number;
  /** 0..2: the narrow overhead shaft. */
  practical?: number;
  /** 0..1: the shaft's gobo pattern. */
  gobo?: number;
  /** 0..1: haze in the beams. */
  haze?: number;
  /** 0..30 seconds a wet mark takes to dry (0: none). */
  wet?: number;
  music?: StageMusic;
  /** Keep the stage's blocks on the corner-mapped layers' outlines as they are moved. */
  follow?: boolean;
  /** Moving light beams through the haze (an element of the stage, with the orbs). */
  beams?: StageBeams;
  /** A swarm of glowing grains on the same colliders as the orbs. */
  swarm?: StageSwarm;
  /** Fire: embers rising from the stage's feet, gathering under overhangs, with their flickering light. */
  embers?: StageEmbers;
  /** Goo drifting on the stage: touches that pull gather it, touches that repel part it. */
  goo?: StageGoo;
  /** Real objects: shadows of what floats in front, thrown onto them. */
  shadows?: StageShadows;
  /** Snow orbs: what melts the snow away so it falls afresh. Unset: a strong beat or a touch. */
  snowMelt?: 'either' | 'beat' | 'touch' | 'never';
};
export type StageEmbers = { count: number; color: string; glow: number; rise: number };
export const defaultStageEmbers = (): StageEmbers => ({ count: 4000, color: '#ff6a14', glow: 5, rise: 0.2 });
export const GOO_FINISHES = ['chrome', 'milk', 'glass', 'gold', 'pearl', 'iridescent', 'lacquer'] as const;
export type GooFinish = (typeof GOO_FINISHES)[number];
/** `at` (output, 0..1, y down) and `float` (metres toward the viewer): goo hanging in front of the wall there. */
export type StageGoo = { count: number; finish: GooFinish; colorA: string; colorB: string; glow: number; size: number; at?: { x: number; y: number }; float?: number };
/** Shadows on real objects: a faint wall light (0..1) with the floating things' shadows cut out, their softness, its direction and colour. */
export type StageShadows = { light: number; soft: number; azimuth: number; elevation: number; color: string };
export const defaultStageShadows = (): StageShadows => ({ light: 0.35, soft: 0.4, azimuth: -25, elevation: 35, color: '#ffeedd' });
export const defaultStageGoo = (): StageGoo => ({ count: 48, finish: 'chrome', colorA: '#ff4fa8', colorB: '#3f8cff', glow: 0, size: 0.5 });
/** `links`: a plexus, grains joined by lines to neighbours nearer than this (metres, 0 none). */
export type StageSwarm = { count: number; color: string; glow: number; size: number; drift: number; gravity: number; links?: number; at?: { x: number; y: number }; float?: number; spread?: number; form?: 'cloud' | 'figure'; hidden?: boolean };
export const defaultStageSwarm = (): StageSwarm => ({ count: 4000, color: '#ff9a4a', glow: 3, size: 0.35, drift: 0.4, gravity: 0.25 });
export type StageBeams = { count: number; color: string; power: number; spread: number; speed: number; follow: boolean };
export const defaultStageBeams = (): StageBeams => ({ count: 3, color: '#ffd29a', power: 1, spread: 6, speed: 0.25, follow: true });
export const defaultApparitionStage = (): ApparitionStage => ({ engine: 'apparition', surface: 'obsidian', orbs: 'mercury' });
/**
 * What the core plays for an unset field (interactive_stage.rs), so the
 * controls show the real value. The key's default direction is the rig's
 * raking key (high front left).
 */
export const STAGE_LOOK_DEFAULTS = {
  wallSurface: 'match' as WallSurface,
  orbGlowColor: '#33d8ff',
  heroShare: 0.1,
  bevel: 0.035,
  keyAzimuth: -49,
  keyElevation: 11,
  practical: 0.6,
  gobo: 0.65,
  haze: 0.65,
  wet: 9,
  music: { on: true, amount: 0.7 } as StageMusic,
};

export const FLAT_MODES = ['projected', 'over', 'off'] as const;
export type FlatMode = (typeof FLAT_MODES)[number];

export type ReliefWorld = {
  enabled: boolean;
  source: WorldSource;
  /** The real objects, when the source is `room`. */
  room?: Room;
  look: WorldLook;
  /** 0 a long lens (blocks barely show their sides) to 1 a wide one. */
  lens: number;
  /** Meters of depth per unit of an object's height. */
  depthScale: number;
  /** 0 floats, 1 Earth, 2 heavy. */
  gravity: number;
  wall: { color: string; rough: number; catcher: boolean };
  /** A ledge along the bottom edge that catches what falls. */
  floor: boolean;
  /** An invisible pane in front of the blocks that keeps balls in view. */
  frontPane: boolean;
  /** Degrees round the wall from 12 o'clock, degrees up from the wall, and
   *  degrees a second it swings back and forth. */
  sun: { azimuth: number; elevation: number; color: string; power: number; sway: number };
  fill: { color: string; power: number };
  flat: FlatMode;
  bloom: number;
  exposure: number;
  apparition?: ApparitionStage;
};

/** A mid-dark stone, so projected light reads on it rather than washing out. */
export const defaultSurfaceFinish = (): SurfaceFinish => ({ preset: 'stone', color: '#7a746c' });

export function defaultReliefWorld(): ReliefWorld {
  return {
    enabled: true,
    source: 'wall',
    look: 'shaded',
    lens: 0.3,
    depthScale: 1.6,
    gravity: 1,
    wall: { color: '#2a2826', rough: 0.85, catcher: false },
    floor: true,
    frontPane: true,
    // Strong enough for crisp shadows, low enough that projected light still reads on pale blocks.
    sun: { azimuth: -40, elevation: 38, color: '#ffd2a0', power: 1.4, sway: 4 },
    fill: { color: '#ff3fb4', power: 0.9 },
    flat: 'projected',
    bloom: 0.55,
    exposure: 0,
  };
}

const HEX = /^#[0-9a-f]{6}$/i;
const fail = (where: string, what: string): never => {
  throw new Error(`World ${where}: ${what}.`);
};
const num = (raw: unknown, where: string, fallback: number, lo: number, hi: number): number => {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) fail(where, 'not a number');
  return Math.max(lo, Math.min(hi, raw as number));
};
const color = (raw: unknown, where: string, fallback: string): string => {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !HEX.test(raw)) fail(where, 'not a #rrggbb color');
  return (raw as string).toLowerCase();
};
const bool = (raw: unknown, where: string, fallback: boolean): boolean => {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'boolean') fail(where, 'not true or false');
  return raw as boolean;
};
const obj = (raw: unknown, where: string): Record<string, unknown> => {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(where, 'not an object');
  return raw as Record<string, unknown>;
};

export function validateSurfaceFinish(raw: unknown): SurfaceFinish {
  const f = obj(raw, 'finish');
  const base = defaultSurfaceFinish();
  const preset = f.preset === undefined ? base.preset : f.preset;
  if (!SURFACE_FINISHES.includes(preset as SurfaceFinishPreset)) fail('finish', `unknown finish ${String(preset)}`);
  const stage = f.stage;
  if (stage !== undefined && stage !== 'inherit' && !STAGE_SURFACES.includes(stage as StageSurface)) fail('finish', `unknown stage material ${String(stage)}`);
  return {
    preset: preset as SurfaceFinishPreset,
    color: color(f.color, 'finish color', base.color),
    ...(stage !== undefined ? { stage: stage as StageSurface | 'inherit' } : {}),
  };
}

export function validateReliefWorld(raw: unknown): ReliefWorld {
  const w = obj(raw, 'settings');
  const d = defaultReliefWorld();
  const wall = obj(w.wall, 'wall'), sun = obj(w.sun, 'sun'), fill = obj(w.fill, 'fill');
  const flat = w.flat === undefined ? d.flat : w.flat;
  const source = w.source === undefined ? d.source : w.source;
  if (!WORLD_SOURCES.includes(source as WorldSource)) fail('source', `unknown source ${String(source)}`);
  const look = w.look === undefined ? d.look : w.look;
  if (!WORLD_LOOKS.includes(look as WorldLook)) fail('look', `unknown look ${String(look)}`);
  if (!FLAT_MODES.includes(flat as FlatMode)) fail('flat', `unknown mode ${String(flat)}`);
  return {
    enabled: bool(w.enabled, 'enabled', d.enabled),
    source: source as WorldSource,
    ...(w.room !== undefined ? { room: validateRoom(w.room) } : {}),
    look: look as WorldLook,
    lens: num(w.lens, 'lens', d.lens, 0, 1),
    depthScale: num(w.depthScale, 'depth', d.depthScale, 0.1, 4),
    gravity: num(w.gravity, 'gravity', d.gravity, 0, 2),
    wall: {
      color: color(wall.color, 'wall color', d.wall.color),
      rough: num(wall.rough, 'wall roughness', d.wall.rough, 0, 1),
      catcher: bool(wall.catcher, 'wall catcher', d.wall.catcher),
    },
    floor: bool(w.floor, 'floor', d.floor),
    frontPane: bool(w.frontPane, 'front pane', d.frontPane),
    sun: {
      azimuth: num(sun.azimuth, 'sun azimuth', d.sun.azimuth, -180, 180),
      elevation: num(sun.elevation, 'sun elevation', d.sun.elevation, 5, 85),
      color: color(sun.color, 'sun color', d.sun.color),
      power: num(sun.power, 'sun power', d.sun.power, 0, 6),
      sway: num(sun.sway, 'sun sway', d.sun.sway, 0, 30),
    },
    fill: { color: color(fill.color, 'fill color', d.fill.color), power: num(fill.power, 'fill power', d.fill.power, 0, 4) },
    flat: flat as FlatMode,
    ...(w.apparition !== undefined ? { apparition: validateApparitionStage(w.apparition) } : {}),
    bloom: num(w.bloom, 'bloom', d.bloom, 0, 2),
    exposure: num(w.exposure, 'exposure', d.exposure, -3, 3),
  };
}

export function validateApparitionStage(raw: unknown): ApparitionStage {
  const a = obj(raw, 'apparition');
  const d = defaultApparitionStage();
  const pick = <T extends string>(value: unknown, list: readonly T[], fallback: T, where: string): T => {
    if (value === undefined) return fallback;
    if (!list.includes(value as T)) fail(where, `unknown ${String(value)}`);
    return value as T;
  };
  const out: ApparitionStage = {
    engine: pick(a.engine, STAGE_ENGINES, d.engine, 'engine'),
    surface: pick(a.surface, STAGE_SURFACES, d.surface, 'surface'),
    orbs: pick(a.orbs, ORB_FINISHES, d.orbs, 'orb finish'),
  };
  // Optional fields stay unset when they were not saved: the core's look plays.
  const opt = (key: keyof typeof STAGE_LOOK_DEFAULTS, lo: number, hi: number, where: string) => {
    if (a[key] !== undefined) (out as Record<string, unknown>)[key] = num(a[key], where, 0, lo, hi);
  };
  if (a.wallSurface !== undefined) out.wallSurface = pick(a.wallSurface, WALL_SURFACES, 'match', 'wall surface');
  if (a.orbGlowColor !== undefined) out.orbGlowColor = color(a.orbGlowColor, 'glow color', STAGE_LOOK_DEFAULTS.orbGlowColor);
  opt('heroShare', 0, 1, 'hero share');
  opt('bevel', 0, 0.08, 'bevel');
  opt('keyAzimuth', -180, 180, 'key direction');
  opt('keyElevation', 5, 85, 'key height');
  opt('practical', 0, 2, 'practical');
  opt('gobo', 0, 1, 'gobo');
  opt('haze', 0, 1, 'haze');
  opt('wet', 0, 30, 'wet marks');
  if (a.beams !== undefined) {
    const b = obj(a.beams, 'beams');
    const d0 = defaultStageBeams();
    out.beams = {
      count: Math.round(num(b.count, 'beam count', d0.count, 0, 4)),
      color: color(b.color, 'beam color', d0.color),
      power: num(b.power, 'beam brightness', d0.power, 0, 4),
      spread: num(b.spread, 'beam width', d0.spread, 1, 30),
      speed: num(b.speed, 'beam sweep', d0.speed, 0, 2),
      follow: bool(b.follow, 'beams follow', d0.follow),
    };
  }
  if (a.swarm !== undefined) {
    const w = obj(a.swarm, 'swarm');
    const d1 = defaultStageSwarm();
    out.swarm = {
      count: Math.round(num(w.count, 'swarm count', d1.count, 0, 16384)),
      color: color(w.color, 'swarm color', d1.color),
      glow: num(w.glow, 'swarm glow', d1.glow, 0, 12),
      size: num(w.size, 'grain size', d1.size, 0, 1),
      drift: num(w.drift, 'swarm drift', d1.drift, 0, 1),
      gravity: num(w.gravity, 'swarm gravity', d1.gravity, 0, 1),
      ...(w.links !== undefined ? { links: num(w.links, 'plexus lines', 0, 0, 1.5) } : {}),
      ...(w.at !== undefined ? { at: (() => { const p = obj(w.at, 'swarm position'); return { x: num(p.x, 'swarm x', 0.5, 0, 1), y: num(p.y, 'swarm y', 0.5, 0, 1) }; })() } : {}),
      ...(w.float !== undefined ? { float: num(w.float, 'swarm float', 0.6, 0, 4) } : {}),
      ...(w.spread !== undefined ? { spread: num(w.spread, 'swarm spread', 0.4, 0.05, 2) } : {}),
      ...(w.form === 'figure' || w.form === 'cloud' ? { form: w.form } : {}),
      ...(w.hidden === true ? { hidden: true } : {}),
    };
  }
  if (a.embers !== undefined) {
    const w = obj(a.embers, 'embers');
    const d2 = defaultStageEmbers();
    out.embers = {
      count: Math.round(num(w.count, 'ember count', d2.count, 0, 16384)),
      color: color(w.color, 'ember color', d2.color),
      glow: num(w.glow, 'ember glow', d2.glow, 0, 12),
      rise: num(w.rise, 'ember rise', d2.rise, 0, 1),
    };
  }
  if (a.goo !== undefined) {
    const w = obj(a.goo, 'goo');
    const d3 = defaultStageGoo();
    out.goo = {
      count: Math.round(num(w.count, 'goo count', d3.count, 0, 96)),
      finish: pick(w.finish, GOO_FINISHES, d3.finish, 'goo finish'),
      colorA: color(w.colorA, 'goo color', d3.colorA),
      colorB: color(w.colorB, 'goo second color', d3.colorB),
      glow: num(w.glow, 'goo glow', d3.glow, 0, 8),
      size: num(w.size, 'goo size', d3.size, 0, 1),
      ...(w.at !== undefined ? { at: (() => { const p = obj(w.at, 'goo position'); return { x: num(p.x, 'goo x', 0.5, 0, 1), y: num(p.y, 'goo y', 0.5, 0, 1) }; })() } : {}),
      ...(w.float !== undefined ? { float: num(w.float, 'goo float', 0, 0, 4) } : {}),
    };
  }
  if (a.shadows !== undefined) {
    const w = obj(a.shadows, 'shadows');
    const d4 = defaultStageShadows();
    out.shadows = {
      light: num(w.light, 'shadow light', d4.light, 0, 1),
      soft: num(w.soft, 'shadow softness', d4.soft, 0, 1),
      azimuth: num(w.azimuth, 'shadow direction', d4.azimuth, -180, 180),
      elevation: num(w.elevation, 'shadow height', d4.elevation, 5, 85),
      color: color(w.color, 'shadow light color', d4.color),
    };
  }
  if (a.snowMelt !== undefined) out.snowMelt = pick(a.snowMelt, ['either', 'beat', 'touch', 'never'] as const, 'either', 'snow melt');
  if (a.follow !== undefined) out.follow = bool(a.follow, 'follow mapped layers', false);
  if (a.music !== undefined) {
    const m = obj(a.music, 'music');
    out.music = { on: bool(m.on, 'music on', true), amount: num(m.amount, 'music amount', 0.7, 0, 1) };
  }
  return out;
}
