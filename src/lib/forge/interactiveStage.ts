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
import type { InteractiveScene } from '$lib/mobile/studio/interactive';
import { EFFECT_NAMES } from '$lib/mobile/studio/interactiveEffects';
import { floorDepth, reliefFrame, WALL_HEIGHT } from '$lib/scene3d/relief';
import { unprojectAt, worldGeometry, type WorldGeo } from '$lib/scene3d/worldGeometry';
import { defaultApparitionStage, type ReliefWorld } from '$lib/scene3d/worldModel';
import { audioMotionPayload, type AudioMotion } from '$lib/audio/audioMotion';
import type { WorldInputState } from '$lib/interactive/worldInput';

/**
 * What in this scene the Apparition stage cannot draw. The stage draws the
 * world and one Bouncing Balls effect; anything else (the flat styles, the
 * other world effects, a second Bouncing Balls, hand or body tracking) only
 * plays in Classic, so a scene with any of it falls back to Classic rather
 * than losing it. Empty: the stage draws the whole scene.
 */
export function interactiveStageBlockers(scene: InteractiveScene | undefined | null): string[] {
  if (!scene) return [];
  const out: string[] = [];
  // A scene from before effects plays its style (and any surface materials) flat.
  if (!scene.effects) out.push(EFFECT_NAMES[scene.preset] ?? 'its style');
  let balls = 0;
  for (const e of scene.effects ?? []) {
    if (!e.enabled) continue;
    if (e.kind === 'balls3d' && balls++ === 0) continue;
    const name = e.kind === 'balls3d' ? `a second ${EFFECT_NAMES.balls3d}` : EFFECT_NAMES[e.kind] ?? e.kind;
    if (!out.includes(name)) out.push(name);
  }
  if (scene.input && scene.input.tracking !== 'off') out.push('hand and body tracking');
  return out;
}

/** Does the native Forge draw this scene (a 3D world, not set to Classic,
 *  with nothing in it only Classic draws)? */
export function usesInteractiveStage(scene: InteractiveScene | undefined | null): boolean {
  const world = scene?.world;
  return !!world?.enabled
    && (world.apparition?.engine ?? defaultApparitionStage().engine) === 'apparition'
    && interactiveStageBlockers(scene).length === 0;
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

/** Metres the floor ledge stands inside the bottom of the frame. */
const FLOOR_INSET = 0.3;

/** A #rrggbb colour as linear rgb, kept bright: a light's colour, not its power. */
function linearRgb(hex: string): [number, number, number] {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const peak = Math.max(...c, 1e-3);
  return c.map((v) => Math.round((v / peak) * 1000) / 1000) as [number, number, number];
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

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
    wallSurface: world.wall.catcher ? 'real-object' : stage.surface === 'limestone' ? 'obsidian' : 'limestone',
    faces: geo.faces.map((f) => ({
      origin: f.origin, u: f.u, v: f.v, depth: f.depth,
      points: f.points.map((p) => [p.x, p.y]),
      ...(f.finish && LEGACY_FINISH[f.finish.preset] ? { surface: LEGACY_FINISH[f.finish.preset] } : {}),
    })),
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
    practical: 0.6,
    orbs: {
      count: balls ? Math.round(param('amount', 110)) : 0,
      radius: 0.03 + (0.2 - 0.03) * clamp01(param('size', 0.3)),
      variety: clamp01(param('variety', 0.6)),
      lifetime: param('lifetime', 14),
      bounce: clamp01(param('bounce', 0.6)),
      friction: clamp01(param('friction', 0.25)),
      finish: stage.orbs,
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

export function interactiveStageForgeParams(scene: InteractiveScene, motion?: AudioMotion | null, input?: WorldInputState | null): Record<string, unknown> {
  const description = interactiveStageDescription(scene, motion);
  const live = interactiveStageInput(input);
  return { apparition: { interactiveStage: live ? { ...description, input: live } : description } };
}
