/**
 * Apparition Interactive Stage: an Interactive scene's 3D world as the
 * core's Forge scene (native-renderer/src/ghost_forge/interactive_stage.rs).
 *
 * The world comes from the Studio's own geometry (worldGeometry.ts), so the
 * faces the orbs bounce off are exactly the ones the Studio edits, picks and
 * projects onto. The core expands `interactiveStage` into the whole scene:
 * beveled colliders, the material preset, the key/rim/practical rig, haze,
 * TAA, depth of field and the dust; the app sends only the world and its
 * choices.
 *
 * The flat wall is sent at aspect 1 (`aspectFree`): its x scales with the
 * output's aspect, which the core knows and the app's settings do not.
 *
 * Compatibility Mode (no native Forge) keeps the Studio's own renderer, and a
 * scene saved without `world.apparition` plays with the defaults.
 */
import { invisibleSurfaceLook, type InteractiveScene } from '$lib/mobile/studio/interactive';
import { EFFECT_NAMES, isWorldEffect } from '$lib/mobile/studio/interactiveEffects';
import { floorDepth, reliefFrame, WALL_HEIGHT } from '$lib/scene3d/relief';
import { unprojectAt, worldGeometry, type WorldGeo } from '$lib/scene3d/worldGeometry';
import { defaultApparitionStage, STAGE_LOOK_DEFAULTS, type ApparitionStage, type ReliefWorld, type SurfaceFinish } from '$lib/scene3d/worldModel';
import { apparitionAvailable } from '$lib/features';
import { audioMotionPayload, type AudioMotion } from '$lib/audio/audioMotion';
import type { WorldInputState } from '$lib/interactive/worldInput';

/**
 * What in this scene the Apparition stage cannot draw. The stage draws the
 * world and one Bouncing Balls effect, feels touches and tracked hands and
 * bodies, and throws the flat effects (the 2D styles, a scene's preset
 * style) onto the world as projector light (`interactiveFlatScene`). Only
 * the older 3D world elements (drips, fluid, fire and smoke, a second
 * Bouncing Balls) still need the older renderer. Empty: the stage draws the
 * whole scene.
 */
export function interactiveStageBlockers(scene: InteractiveScene | undefined | null): string[] {
  if (!scene) return [];
  const out: string[] = [];
  let balls = 0;
  for (const e of scene.effects ?? []) {
    if (!e.enabled || !isWorldEffect(e.kind)) continue;
    if (e.kind === 'balls3d' && balls++ === 0) continue;
    const name = e.kind === 'balls3d' ? `a second ${EFFECT_NAMES.balls3d}` : EFFECT_NAMES[e.kind] ?? e.kind;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/**
 * The flat part of a stage scene, for its own 2D graph: the scene without
 * its world and without the world's elements. Its frame is thrown onto the
 * stage by a projector at the eye. None when there is nothing flat to throw
 * (no flat effect, no preset style, or effects on the world set to Hidden).
 */
export function interactiveFlatScene(scene: InteractiveScene | undefined | null): InteractiveScene | null {
  if (!scene?.world?.enabled || scene.world.flat === 'off') return null;
  // Touch zones keep working but are not thrown onto the stage as outlines.
  const surfaces = scene.surfaces.map((s) => (s.behavior === 'trigger' ? { ...s, look: invisibleSurfaceLook() } : s));
  if (!scene.effects) return { ...scene, surfaces, world: undefined };
  const flat = scene.effects.filter((e) => e.enabled && !isWorldEffect(e.kind));
  return flat.length ? { ...scene, surfaces, world: undefined, effects: flat } : null;
}

/** The id of an Interactive layer's flat companion (it renders the flat effects, unseen). */
export const interactiveFlatLayerId = (layerId: string) => `${layerId}#flat`;
export const isInteractiveFlatLayerId = (id: string) => id.endsWith('#flat');
export const interactiveFlatOwnerId = (id: string) => id.slice(0, -'#flat'.length);

/**
 * A stage layer with flat effects gets a companion right under it: the same
 * layer playing only its flat scene, at opacity 0, so the core renders its
 * frame (the stage's `flatSource`) without it showing on its own.
 */
export function withInteractiveFlatCompanions<L extends { id: string; opacity?: number; effects?: unknown; source?: any }>(layers: L[]): L[] {
  let out: L[] | null = null;
  layers.forEach((layer, i) => {
    const scene = layer.source?.effectSource?.interactiveScene as InteractiveScene | undefined;
    const flat = scene && usesInteractiveStage(scene) ? interactiveFlatScene(scene) : null;
    if (!flat) {
      out?.push(layer);
      return;
    }
    out ??= layers.slice(0, i);
    out.push({
      ...layer,
      id: interactiveFlatLayerId(layer.id),
      opacity: 0,
      effects: [],
      source: { ...layer.source, effectSource: { ...layer.source.effectSource, interactiveScene: flat } },
    });
    out.push(layer);
  });
  return out ?? layers;
}

/**
 * Does the native Forge draw this scene? Nobody picks an engine: a 3D
 * world whose elements are all the stage's own plays on the stage, where
 * this build has Apparition. A world saved as Classic before there was no
 * choice (`engine: 'classic'`) keeps its picture until it is moved onto the
 * stage (`stageUpgrade`).
 */
export function usesInteractiveStage(scene: InteractiveScene | undefined | null): boolean {
  const world = scene?.world;
  return !!world?.enabled
    && apparitionAvailable()
    && (world.apparition?.engine ?? defaultApparitionStage().engine) === 'apparition'
    && interactiveStageBlockers(scene).length === 0;
}

/** A world saved as Classic that the stage could draw as it is: the step onto the stage drops the old choice. */
export function stageUpgrade(scene: InteractiveScene): InteractiveScene | null {
  const world = scene.world;
  if (!world?.enabled || world.apparition?.engine !== 'classic' || interactiveStageBlockers(scene).length) return null;
  return { ...scene, world: { ...world, apparition: { ...world.apparition, engine: 'apparition' } } };
}

/** The Studio's legacy finishes, as stage presets (stone, the default, follows the stage's choice). */
const LEGACY_FINISH: Record<string, string | undefined> = {
  stone: undefined,
  matte: 'obsidian',
  ink: 'obsidian',
  neon: 'obsidian',
  chrome: 'chrome',
  glass: 'crystal-glass',
  light: 'real-object',
};

/** A block's material on the stage: its own choice, else its legacy finish's. */
export function blockStageSurface(finish: SurfaceFinish | undefined): string | undefined {
  if (!finish) return undefined;
  if (finish.stage !== undefined) return finish.stage === 'inherit' ? undefined : finish.stage;
  return LEGACY_FINISH[finish.preset];
}

/** The backdrop the core draws for `match`: limestone behind obsidian, else obsidian behind limestone. */
function wallSurfaceOf(stage: ApparitionStage, catcher: boolean): string {
  if (catcher || stage.wallSurface === 'catcher') return 'real-object';
  if (stage.wallSurface && stage.wallSurface !== 'match') return stage.wallSurface;
  return stage.surface === 'limestone' ? 'obsidian' : 'limestone';
}

/** The stage's Music motion: on at 70% unless set. */
export function stageMusic(scene: InteractiveScene | undefined | null) {
  return scene?.world?.apparition?.music ?? STAGE_LOOK_DEFAULTS.music;
}

/** Metres the floor ledge stands inside the bottom of the frame. */
const FLOOR_INSET = 0.3;

/** A #rrggbb colour as linear rgb, kept bright: a light's colour, not its power. */
function linearRgb(hex: string): [number, number, number] {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const peak = Math.max(...c, 1e-3);
  return c.map((v) => Math.round((v / peak) * 1000) / 1000) as [number, number, number];
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** A band colour as emissive power: the core's default band is about 3 at its peak. */
function glowRgb(hex: string): [number, number, number] {
  return linearRgb(hex).map((c) => Math.round(c * 3.2 * 1000) / 1000) as [number, number, number];
}

export function interactiveStageDescription(scene: InteractiveScene, motion?: AudioMotion | null): Record<string, unknown> {
  const world = scene.world as ReliefWorld;
  const stage = world.apparition ?? defaultApparitionStage();
  const geo: WorldGeo = worldGeometry(scene, world, 1);
  const wall = geo.mode === 'wall';
  const balls = scene.effects?.find((e) => e.enabled && e.kind === 'balls3d');
  const param = (key: string, fallback: number) => {
    const v = balls?.params?.[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };
  const spawnUv = { x: clamp01(param('x', 0.5)), y: Math.max(0.04, clamp01(param('y', 0.03))) };
  const spawnDepth = wall ? Math.max(0.3, (geo.pane || 1) * 0.55) : Math.min(geo.deepest, 0.6);
  const spawnAt = unprojectAt(geo, spawnUv, spawnDepth);
  const width = param('radius', 0.32) * (wall ? WALL_HEIGHT : geo.radius * 0.25);
  const frame = wall ? geo.frame ?? reliefFrame(1, world.lens) : null;
  const realObjects = world.look === 'effects' || stage.surface === 'real-object';
  return {
    mode: geo.mode,
    aspectFree: wall,
    aspect: wall ? 1 : undefined,
    look: realObjects ? 'realObjects' : 'sculpture',
    surface: stage.surface,
    wallSurface: wallSurfaceOf(stage, world.wall.catcher),
    faces: geo.faces.map((f) => {
      const surface = blockStageSurface(f.finish);
      return {
        origin: f.origin, u: f.u, v: f.v, depth: f.depth,
        points: f.points.map((p) => [p.x, p.y]),
        ...(surface ? { surface } : {}),
      };
    }),
    eye: {
      position: geo.projector.pos,
      target: geo.projector.pos.map((p, i) => p + geo.projector.fwd[i]),
      fov: geo.projector.fov,
    },
    down: geo.down,
    gravity: 9.81 * world.gravity,
    plane: geo.plane ? { n: geo.plane.n, offset: geo.plane.offset } : null,
    pane: geo.pane,
    // The ledge sits a little inside the frame, so the pile it catches is seen.
    floor: wall && world.floor && frame ? { top: -frame.H / 2 + FLOOR_INSET, depth: floorDepth(scene, world, frame) } : false,
    center: geo.center,
    radius: geo.radius,
    fStop: 4 + (1 - world.lens) * 4,
    bloom: Math.min(0.08, 0.025 + world.bloom * 0.025),
    exposure: Math.pow(2, world.exposure),
    key: world.sun.power / 1.4,
    keyColor: linearRgb(world.sun.color),
    rimColor: linearRgb(world.fill.color),
    rim: Math.max(0.4, world.fill.power / 0.9),
    practical: stage.practical ?? STAGE_LOOK_DEFAULTS.practical,
    // Unset: the core's own look (so a scene saved before these looks the same).
    ...(stage.bevel !== undefined ? { bevel: stage.bevel } : {}),
    ...(stage.keyAzimuth !== undefined || stage.keyElevation !== undefined
      ? { keyAzimuth: stage.keyAzimuth ?? STAGE_LOOK_DEFAULTS.keyAzimuth, keyElevation: stage.keyElevation ?? STAGE_LOOK_DEFAULTS.keyElevation }
      : {}),
    ...(stage.gobo !== undefined ? { gobo: stage.gobo } : {}),
    ...(stage.haze !== undefined ? { haze: stage.haze } : {}),
    ...(stage.wet !== undefined ? { wet: stage.wet } : {}),
    ...(stage.swarm && stage.swarm.count > 0
      ? {
          swarm: {
            count: stage.swarm.count, color: linearRgb(stage.swarm.color), glow: stage.swarm.glow,
            // 0..1 to metres (4 mm to 40 mm), and the current's strength.
            size: 0.004 + 0.036 * stage.swarm.size, drift: stage.swarm.drift * 6, gravity: stage.swarm.gravity, lifetime: stage.swarm.links ? 60 : stage.swarm.at ? 4 : 12,
            ...(stage.swarm.links ? { links: stage.swarm.links } : {}),
            // Held over a point on the output, `float` metres off the wall: the same unprojection as the orbs' spawn.
            ...(stage.swarm.at
              ? { form: stage.swarm.form ?? 'cloud', ...(stage.swarm.hidden ? { hidden: true } : {}), center: unprojectAt(geo, stage.swarm.at, wall ? Math.min(Math.max(0.3, (geo.pane || 1) * 0.9), 0.3 + (stage.swarm.float ?? 0.6)) : Math.min(geo.deepest, 0.6)), spread: stage.swarm.spread ?? 0.4 }
              : {}),
          },
        }
      : {}),
    ...(stage.embers && stage.embers.count > 0
      ? { embers: { count: stage.embers.count, color: linearRgb(stage.embers.color), glow: stage.embers.glow, rise: stage.embers.rise, drift: 3, lifetime: 3.5 } }
      : {}),
    ...(stage.goo && stage.goo.count > 0
      ? {
          goo: {
            count: stage.goo.count, finish: stage.goo.finish, colorA: linearRgb(stage.goo.colorA), colorB: linearRgb(stage.goo.colorB),
            glow: stage.goo.glow, sizeMin: 0.08 + 0.12 * stage.goo.size, sizeMax: 0.25 + 0.45 * stage.goo.size, cohesion: 1.4, gravity: [0, 0, 0],
            // Held in front of the wall: a compact body there, not a drift over the stage.
            ...(stage.goo.at ? { home: unprojectAt(geo, stage.goo.at, wall ? Math.min(Math.max(0.3, (geo.pane || 1) * 0.9), 0.3 + (stage.goo.float ?? 0)) : Math.min(geo.deepest, 0.6)), spread: 0.3 } : {}),
          },
        }
      : {}),
    ...(stage.shadows && stage.shadows.light > 0
      ? { shadows: { light: stage.shadows.light, soft: stage.shadows.soft, azimuth: stage.shadows.azimuth, elevation: stage.shadows.elevation, color: linearRgb(stage.shadows.color) } }
      : {}),
    ...(stage.beams && stage.beams.count > 0
      ? { beams: { count: stage.beams.count, color: linearRgb(stage.beams.color), power: stage.beams.power, spread: stage.beams.spread, speed: stage.beams.speed, follow: stage.beams.follow } }
      : {}),
    orbs: {
      count: balls ? Math.round(param('amount', 110)) : 0,
      radius: 0.03 + (0.2 - 0.03) * clamp01(param('size', 0.3)),
      variety: clamp01(param('variety', 0.6)),
      lifetime: param('lifetime', 14),
      bounce: clamp01(param('bounce', 0.6)),
      friction: clamp01(param('friction', 0.25)),
      finish: stage.orbs,
      ...(stage.orbs === 'snow' ? { melt: stage.snowMelt ?? 'either' } : {}),
      ...(stage.heroShare !== undefined ? { hero: stage.heroShare } : {}),
      ...(stage.orbGlowColor !== undefined ? { glow: glowRgb(stage.orbGlowColor) } : {}),
      spawn: { center: spawnAt, extent: [Math.max(0.05, width), 0.08, 0.2] },
    },
    ...(motion ? { audioMotion: audioMotionPayload(motion) } : {}),
  };
}

/** The forge layer's params for an Interactive layer on the Apparition stage. */
/**
 * Live touches on the stage (worldInput.ts), for the core: points and
 * velocities on the output, rounded so a still finger is a still param.
 * Pour and ignite are Classic tools; on the stage they sweep.
 */
export function interactiveStageInput(input: WorldInputState | undefined | null): Record<string, unknown> | undefined {
  if (!input || (!input.pointers.length && !input.throws.length)) return undefined;
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return {
    pointers: input.pointers.map((p) => ({ x: r(p.point.x), y: r(p.point.y), vx: r(p.velocity.x), vy: r(p.velocity.y), tool: p.tool, strength: r(p.strength) })),
    throws: input.throws.map((t) => ({ n: t.number, x: r(t.point.x), y: r(t.point.y), vx: r(t.velocity.x), vy: r(t.velocity.y) })),
  };
}

export type StageFrameOptions = {
  /** The flat companion's frame (its graph output source id): thrown onto the stage. */
  flatSource?: string;
  /** The app's quality tier (nativeGraphQuality.ts): the core trims dust, SSR and blur below balanced. */
  qualityTier?: string;
  /** Perfect Loop export: the loop the camera, dust and haze snap to (seconds; 0 live). */
  loopPeriod?: number;
};

export function interactiveStageForgeParams(scene: InteractiveScene, motion?: AudioMotion | null, input?: WorldInputState | null, options: StageFrameOptions = {}): Record<string, unknown> {
  const description = interactiveStageDescription(scene, motion);
  const live = interactiveStageInput(input);
  return {
    apparition: {
      interactiveStage: {
        ...description,
        ...(live ? { input: live } : {}),
        ...(options.flatSource ? { flatSource: options.flatSource, flatLight: scene.world?.flat === 'over' ? 1.6 : 1 } : {}),
      },
      ...(options.qualityTier ? { qualityTier: options.qualityTier } : {}),
      ...(options.loopPeriod && options.loopPeriod > 0 ? { loopPeriod: options.loopPeriod } : {}),
    },
  };
}
