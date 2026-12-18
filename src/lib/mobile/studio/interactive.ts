import { validateInteractiveAnimation, type InteractiveAnimation } from './interactiveAnimation';
import { evaluateTrack } from '../../keyframes/easing';
import {
  validateEffects,
  advanceInteractiveAuto,
  applyInteractiveOverrides,
  evaluateEffect,
  effectScene,
  isWorldEffect,
  type FlatEffectKind,
  type InteractiveEffect,
} from './interactiveEffects';
import { MatterPreview } from './matterPreview';
import { createInteractiveQuality, interactiveFrameDelta, type InteractiveQualityBudget } from './interactiveQuality';
import { validateShowAction } from '../../show/showActionValidate';
import type { ShowAction } from '../../show/showActions';
import { validateReliefWorld, validateSurfaceFinish, type ReliefWorld, type SurfaceFinish } from '../../scene3d/worldModel';
export type Point = { x: number; y: number };
export type Behavior = 'solid' | 'emitter' | 'attractor' | 'trigger';
export const INTERACTIVE_PRESETS = [
  'architecture',
  'garden',
  'walls',
  'ribbons',
  'orbit',
  'electric',
  'light',
  'balls',
  'smoke',
  'cloud',
  'liquid',
  'fire',
] as const;
export type SurfaceMaterial = 'none' | 'fire' | 'smoke' | 'liquid' | 'points';
/** What can be drawn inside an object. `none` leaves the inside empty. */
export const SURFACE_FILLS = [
  'none',
  'contours',
  'weave',
  'ripples',
  'bands',
  'spiral',
  'grid',
  'stripes',
  'dots',
  'checker',
  'noise',
  'glow',
] as const;
export type SurfaceFill = (typeof SURFACE_FILLS)[number];
/**
 * An object's own appearance. An object without one is drawn by the scene's
 * effects, each in its own style. An object with one is drawn exactly as set
 * here and the effects leave it alone, so `fill: 'none'` with `outline: 0` is
 * an object that still blocks, emits, attracts or triggers but shows nothing.
 */
export type SurfaceLook = {
  fill: SurfaceFill;
  /** Fill strength, 0 to 1. */
  brightness: number;
  /** Pattern size, 0 (large) to 1 (fine). */
  scale: number;
  /** Pattern motion, 0 (still) to 1. */
  speed: number;
  /** Outline strength, 0 (hidden) to 1. */
  outline: number;
  /** Own colour in degrees. Without it the object takes the scene colour. */
  hue?: number;
};
export const defaultSurfaceLook = (): SurfaceLook => ({ fill: 'contours', brightness: 0.5, scale: 0.5, speed: 0.5, outline: 0.6 });
export const invisibleSurfaceLook = (): SurfaceLook => ({ ...defaultSurfaceLook(), fill: 'none', outline: 0 });
/** Nothing of this object reaches the output. */
export const surfaceHidden = (look: SurfaceLook | undefined) =>
  !!look && look.outline <= 0 && (look.fill === 'none' || look.brightness <= 0);
/**
 * What a trigger zone does when someone touches it. `burst` fires every
 * effect aimed at the zone; `show` fires anything the show can do (a Look, a
 * VJ clip, a cue, a section, a Live clip…) through `fireShowAction`; `world`
 * acts on the 3D world where the zone is: sets it on fire, pours paint on it
 * or drops a handful of balls from it.
 */
export const ZONE_WORLD_ACTIONS = ['ignite', 'pour', 'balls'] as const;
export type ZoneWorldAction = (typeof ZONE_WORLD_ACTIONS)[number];
export type ZoneAction = { kind: 'burst' } | { kind: 'show'; action: ShowAction } | { kind: 'world'; what: ZoneWorldAction };
export const MAX_ZONE_ACTIONS = 8;
/** What sets a zone off: a touch (pointer, hand, body), a ball of the 3D world, or either. */
export const ZONE_SOURCES = ['touch', 'ball', 'either'] as const;
export type ZoneSource = (typeof ZONE_SOURCES)[number];
export type ZoneTrigger = {
  actions: ZoneAction[];
  /** Touch when missing. */
  when?: ZoneSource;
  /** Seconds after firing before the zone can fire again. A touch held in the
   *  zone fires once; it fires again only after leaving and coming back. */
  rearm: number;
};
export const ZONE_REARM_MIN = 0.1;
export const ZONE_REARM_MAX = 60;
export const defaultZoneTrigger = (): ZoneTrigger => ({ actions: [{ kind: 'burst' }], rearm: 1 });
/**
 * What a real object is to the effects (a solid's role): fire catches on a
 * painting's edges, rain runs down glass, snow piles on a ledge, and
 * everything bounces off a solid. Every role is also solid. Unset: solid.
 */
export const OBJECT_ROLES = ['burns', 'glass', 'ledge', 'solid'] as const;
export type ObjectRole = (typeof OBJECT_ROLES)[number];
export const objectRole = (s: { role?: ObjectRole }): ObjectRole => s.role ?? 'solid';
export type InteractiveSurface = {
  id: string;
  name: string;
  behavior: Behavior;
  /** Solids only: what the object is to the effects. */
  role?: ObjectRole;
  points: Point[];
  material?: SurfaceMaterial;
  height?: number;
  look?: SurfaceLook;
  /** Trigger zones only. */
  trigger?: ZoneTrigger;
  /** How the object looks as a block in the 3D world (scene.world). */
  finish?: SurfaceFinish;
};
/**
 * What moves the scene besides a pointer (the editor, a phone, which always
 * work): tracked hands, a tracked body, or both, from the camera the app
 * already uses for hand tracking. Works with the editor closed.
 */
export const TRACKING_SOURCES = ['off', 'hands', 'body', 'both'] as const;
export type TrackingSource = (typeof TRACKING_SOURCES)[number];
export const INPUT_FORCES = ['attract', 'repel', 'vortex'] as const;
export type InputForce = (typeof INPUT_FORCES)[number];
export type InteractiveInput = {
  tracking: TrackingSource;
  /** How a tracked point pushes the effects. */
  force: InputForce;
  /** 0 to 1. */
  strength: number;
};
export const defaultInteractiveInput = (): InteractiveInput => ({ tracking: 'off', force: 'attract', strength: 0.8 });
export type MatterSettings = {
  lightX: number;
  lightY: number;
  lightHeight: number;
  lightPower: number;
  haze: number;
  bounce: number;
  friction: number;
  flow: number;
  viscosity: number;
  size: number;
};
export const defaultMatter = (): MatterSettings => ({
  lightX: 0.2,
  lightY: 0.12,
  lightHeight: 0.65,
  lightPower: 1.4,
  haze: 0.5,
  bounce: 0.72,
  friction: 0.18,
  flow: 0.65,
  viscosity: 0.4,
  size: 0.5,
});
export type InteractiveScene = {
  schema: 'ghost-interactive';
  version: 1;
  name: string;
  seed?: number;
  preset: (typeof INTERACTIVE_PRESETS)[number];
  matter?: MatterSettings;
  effects?: InteractiveEffect[];
  animation?: InteractiveAnimation;
  input?: InteractiveInput;
  /** The 3D world the objects stand out of (worldModel.ts). Without it the
   *  scene is flat, exactly as before. */
  world?: ReliefWorld;
  /** The real-objects scene preset last applied (realObjectPresets.ts), to show it chosen. */
  recipe?: string;
  surfaces: InteractiveSurface[];
  energy: number;
  gravity: number;
  hue: number;
  trails: number;
};
export function defaultInteractive(): InteractiveScene {
  return {
    schema: 'ghost-interactive',
    version: 1,
    name: 'Living room',
    preset: 'architecture',
    energy: 0.6,
    gravity: 0.25,
    hue: 185,
    trails: 0.7,
    surfaces: [
      {
        id: 'stage',
        name: 'Stage',
        behavior: 'solid',
        points: [
          { x: 0.15, y: 0.3 },
          { x: 0.4, y: 0.3 },
          { x: 0.4, y: 0.7 },
          { x: 0.15, y: 0.7 },
        ],
      },
      {
        id: 'portal',
        name: 'Portal',
        behavior: 'trigger',
        trigger: defaultZoneTrigger(),
        points: [
          { x: 0.6, y: 0.25 },
          { x: 0.85, y: 0.25 },
          { x: 0.85, y: 0.75 },
          { x: 0.6, y: 0.75 },
        ],
      },
    ],
  };
}
const unit = (v: number) => Math.max(0, Math.min(1, v));
/** A zone's trigger from anywhere. Actions that do not validate are dropped
 *  (one stale action must not cost the scene); a missing list is none. */
export function validateZoneTrigger(raw: unknown): ZoneTrigger {
  const t = raw as Partial<ZoneTrigger> | undefined;
  const actions: ZoneAction[] = [];
  for (const a of Array.isArray(t?.actions) ? t!.actions : []) {
    if (actions.length >= MAX_ZONE_ACTIONS) break;
    if ((a as ZoneAction)?.kind === 'burst') actions.push({ kind: 'burst' });
    else if ((a as ZoneAction)?.kind === 'world') {
      const what = (a as { what?: unknown }).what;
      if ((ZONE_WORLD_ACTIONS as readonly unknown[]).includes(what)) actions.push({ kind: 'world', what: what as ZoneWorldAction });
    }
    else if ((a as ZoneAction)?.kind === 'show') {
      const action = validateShowAction((a as { action?: unknown }).action);
      if (action) actions.push({ kind: 'show', action });
    }
  }
  const rearm = Number(t?.rearm);
  const when = (ZONE_SOURCES as readonly unknown[]).includes(t?.when) ? (t!.when as ZoneSource) : undefined;
  return {
    actions,
    ...(when && when !== 'touch' ? { when } : {}),
    rearm: Number.isFinite(rearm) ? Math.max(ZONE_REARM_MIN, Math.min(ZONE_REARM_MAX, rearm)) : defaultZoneTrigger().rearm,
  };
}
export function validateInteractiveInput(raw: unknown): InteractiveInput {
  const i = raw as Partial<InteractiveInput> | undefined;
  const base = defaultInteractiveInput();
  return {
    tracking: TRACKING_SOURCES.includes(i?.tracking as TrackingSource) ? (i!.tracking as TrackingSource) : base.tracking,
    force: INPUT_FORCES.includes(i?.force as InputForce) ? (i!.force as InputForce) : base.force,
    strength: Number.isFinite(i?.strength) ? unit(i!.strength!) : base.strength,
  };
}
/** Longest surface id or name kept in a scene. */
export const SURFACE_TEXT_LIMIT = 100;
/**
 * Check a scene from anywhere (a file, a phone, a saved project, the editor)
 * and return a copy built ONLY from the fields the scene model knows. Unknown
 * keys, extra point or surface data and oversized strings do not survive, so
 * nothing that passes can carry a payload into saves, undo snapshots or the
 * render core's parameters.
 */
export function validateScene(raw: unknown): InteractiveScene {
  const s = raw as InteractiveScene;
  if (
    !s ||
    s.schema !== 'ghost-interactive' ||
    s.version !== 1 ||
    !INTERACTIVE_PRESETS.includes(s.preset) ||
    typeof s.name !== 'string' ||
    !Array.isArray(s.surfaces) ||
    s.surfaces.length > 32
  )
    throw Error('Unsupported interactive scene.');
  for (const k of ['energy', 'gravity', 'hue', 'trails'] as const)
    if (!Number.isFinite(s[k])) throw Error('Invalid scene controls.');
  if (s.seed !== undefined && (!Number.isSafeInteger(s.seed) || s.seed < 0 || s.seed > 1000000))
    throw Error('Invalid scene seed.');
  const ids = new Set<string>();
  for (const p of s.surfaces) {
    if (
      !p ||
      typeof p.id !== 'string' ||
      p.id.length < 1 ||
      p.id.length > SURFACE_TEXT_LIMIT ||
      ids.has(p.id) ||
      typeof p.name !== 'string' ||
      !['solid', 'emitter', 'attractor', 'trigger'].includes(p.behavior) ||
      !Array.isArray(p.points) ||
      p.points.length < 3 ||
      p.points.length > 64 ||
      p.points.some((v) => !v || !Number.isFinite(v.x) || !Number.isFinite(v.y) || v.x < 0 || v.x > 1 || v.y < 0 || v.y > 1)
    )
      throw Error('Invalid surface geometry.');
    if (p.material !== undefined && !['none', 'fire', 'smoke', 'liquid', 'points'].includes(p.material))
      throw Error('Invalid surface material.');
    if (p.height !== undefined && (!Number.isFinite(p.height) || p.height < 0.02 || p.height > 0.9))
      throw Error('Invalid blocker depth.');
    if (p.role !== undefined && !(OBJECT_ROLES as readonly string[]).includes(p.role)) throw Error('Invalid object role.');
    if (p.look !== undefined) {
      const look = p.look;
      if (
        !look ||
        typeof look !== 'object' ||
        !SURFACE_FILLS.includes(look.fill) ||
        (['brightness', 'scale', 'speed', 'outline'] as const).some((k) => !Number.isFinite(look[k])) ||
        (look.hue !== undefined && !Number.isFinite(look.hue))
      )
        throw Error('Invalid object look.');
    }
    ids.add(p.id);
  }
  const matter = defaultMatter();
  for (const k of Object.keys(matter) as (keyof MatterSettings)[]) {
    const v = s.matter?.[k];
    if (v !== undefined && !Number.isFinite(v)) throw Error('Invalid material controls.');
    if (v !== undefined) matter[k] = Math.max(k === 'lightHeight' ? 0.05 : 0, Math.min(k === 'lightPower' ? 3 : 1, v));
  }
  const effects = s.effects === undefined || s.effects === null ? undefined : validateEffects(s.effects, ids);
  const animation = validateInteractiveAnimation(s.animation ?? undefined, effects ?? []);
  const surfaces: InteractiveSurface[] = s.surfaces.map((p) => ({
    id: p.id,
    name: p.name.slice(0, SURFACE_TEXT_LIMIT),
    behavior: p.behavior,
    points: p.points.map((v) => ({ x: v.x, y: v.y })),
    ...(p.material !== undefined ? { material: p.material } : {}),
    ...(p.height !== undefined ? { height: p.height } : {}),
    ...(p.role !== undefined && p.role !== 'solid' && p.behavior === 'solid' ? { role: p.role } : {}),
    ...(p.look !== undefined
      ? {
          look: {
            fill: p.look.fill,
            brightness: unit(p.look.brightness),
            scale: unit(p.look.scale),
            speed: unit(p.look.speed),
            outline: unit(p.look.outline),
            ...(p.look.hue !== undefined ? { hue: Math.max(0, Math.min(360, p.look.hue)) } : {}),
          },
        }
      : {}),
    ...(p.behavior === 'trigger' && p.trigger !== undefined ? { trigger: validateZoneTrigger(p.trigger) } : {}),
    ...(p.finish !== undefined && p.finish !== null ? { finish: validateSurfaceFinish(p.finish) } : {}),
  }));
  const world = s.world === undefined || s.world === null ? undefined : validateReliefWorld(s.world);
  return {
    schema: 'ghost-interactive',
    version: 1,
    name: s.name.slice(0, 100),
    ...(s.seed !== undefined ? { seed: s.seed } : {}),
    preset: s.preset,
    matter,
    ...(effects ? { effects } : {}),
    ...(animation ? { animation } : {}),
    ...(s.input !== undefined && s.input !== null ? { input: validateInteractiveInput(s.input) } : {}),
    ...(world ? { world } : {}),
    ...(typeof s.recipe === 'string' && /^[a-z0-9-]{1,40}$/.test(s.recipe) ? { recipe: s.recipe } : {}),
    surfaces,
    energy: Math.max(0, Math.min(1, s.energy)),
    gravity: Math.max(-1, Math.min(1, s.gravity)),
    hue: Math.max(0, Math.min(360, s.hue)),
    trails: Math.max(0, Math.min(1, s.trails)),
  };
}
/** Stands in for a stored scene that could not be read: nothing on screen,
 *  and a name that says why when the editor is opened on it. */
export function unreadableInteractive(): InteractiveScene {
  return { ...defaultInteractive(), name: 'Unreadable scene', surfaces: [], effects: [] };
}
type StoredInteractive = {
  interactiveScene?: unknown;
  interactiveInputs?: unknown;
  interactivePaused?: unknown;
  interactiveRemote?: unknown;
};
/**
 * Make an effect source from a project file, a preset or a pasted clip safe to
 * use. A source without a scene is returned untouched. A scene is validated
 * and rebuilt; one that does not validate (hand-edited, damaged, written by a
 * newer build) is replaced by an empty scene and reported through `onReset`,
 * so one bad layer cannot stop the rest of the project from rendering.
 * Touches are live input and never come back from storage.
 */
export function sanitizeStoredInteractive<T extends StoredInteractive | null | undefined>(
  effectSource: T,
  onReset?: (error: Error) => void,
): T {
  if (!effectSource || typeof effectSource !== 'object' || effectSource.interactiveScene === undefined) return effectSource;
  let interactiveScene: InteractiveScene;
  try {
    interactiveScene = validateScene(effectSource.interactiveScene);
  } catch (error) {
    onReset?.(error instanceof Error ? error : new Error(String(error)));
    interactiveScene = unreadableInteractive();
  }
  const { interactiveRemote: remote, ...rest } = effectSource;
  return {
    ...rest,
    interactiveScene,
    interactiveInputs: [],
    interactivePaused: effectSource.interactivePaused === true,
    ...(typeof remote === 'string' && /^[\w.:-]{1,80}$/.test(remote) ? { interactiveRemote: remote } : {}),
  } as unknown as T;
}
export function inside(p: Point, vertices: Point[]) {
  let hit = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i],
      b = vertices[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}
function cross(a: Point, b: Point) {
  return a.x * b.y - a.y * b.x;
}
/** Swept segment collision prevents particles crossing thin walls in one frame. */
export function collision(a: Point, b: Point, c: Point, d: Point) {
  const v = { x: b.x - a.x, y: b.y - a.y },
    w = { x: d.x - c.x, y: d.y - c.y },
    q = { x: c.x - a.x, y: c.y - a.y },
    den = cross(v, w);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(q, w) / den,
    u = cross(q, v) / den;
  if (t <= 0.00001 || t > 1 || u < 0 || u > 1) return null;
  const len = Math.hypot(w.x, w.y);
  return { t, x: a.x + v.x * t, y: a.y + v.y * t, nx: -w.y / len, ny: w.x / len };
}
type Particle = Point & { vx: number; vy: number; life: number; seed: number };
/** A touch on the scene. Throw, Push, Pour and Ignite only act on the 3D world. */
export type Interaction = { id: string; point: Point; strength: number; mode?: 'attract' | 'repel' | 'vortex' | 'push' | 'throw' | 'pour' | 'ignite' };
export class InteractiveWorld {
  private quality: InteractiveQualityBudget;
  constructor(quality = createInteractiveQuality()) {
    this.quality = quality;
    this.matter.setQuality(quality);
  }
  private setQuality(quality: InteractiveQualityBudget) {
    this.quality = quality;
    this.matter.setQuality(quality);
  }
  qualityDiagnostics() {
    const layers = [...this.effectWorlds.values()];
    const stats = layers.length ? layers.map((w) => w.matter.diagnostics()) : [this.matter.diagnostics()];
    return {
      ...this.quality,
      activeWorlds: layers.length,
      canvasCount: this.effectCanvases.size,
      particles:
        this.particles.length +
        layers.reduce((n, w) => n + w.particles.length, 0) +
        stats.reduce((n, s) => n + s.particles, 0),
      bufferBytes: stats.reduce((n, s) => n + s.bufferBytes, 0),
      collisionChecks: stats.reduce((n, s) => n + s.collisionChecks, 0),
    };
  }
  private removeEffect(id: string) {
    this.effectWorlds.get(id)?.dispose();
    this.effectWorlds.delete(id);
    const canvas = this.effectCanvases.get(id);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    this.effectCanvases.delete(id);
    this.evaluated.delete(id);
    this.renderedEffects.delete(id);
  }
  dispose() {
    this.reset();
    this.matter.dispose();
  }
  private transparent = false;
  private usingMatter = false;
  private matter = new MatterPreview();
  private effectWorlds = new Map<string, InteractiveWorld>();
  private effectCanvases = new Map<string, HTMLCanvasElement>();
  private evaluated = new Map<string, InteractiveEffect>();
  private renderedEffects = new Map<string, { tick: number; signature: string }>();
  private renderTick = 0;
  particles: Particle[] = [];
  pulses: { point: Point; age: number; hue: number }[] = [];
  clock = 0;
  private spawn = 0;
  private entered = new Set<string>();
  private lastTrigger = new Map<string, number>();
  reset() {
    for (const id of this.effectWorlds.keys()) this.removeEffect(id);
    this.evaluated.clear();
    this.renderedEffects.clear();
    this.renderTick = 0;
    this.matter.reset();
    this.usingMatter = false;
    this.particles = [];
    this.pulses = [];
    this.entered.clear();
    this.lastTrigger.clear();
    this.clock = 0;
    this.spawn = 0;
  }
  update(scene: InteractiveScene, delta: number, inputs: Interaction[], audio: Record<string, number> = {}, bpm = 120) {
    const dt = interactiveFrameDelta(delta);
    if (dt) this.renderTick++;
    if (scene.effects) {
      if (this.usingMatter) {
        this.matter.reset();
        this.usingMatter = false;
      }
      this.particles.length = 0;
      this.pulses.length = 0;
      this.clock += dt;
      scene = advanceInteractiveAuto(scene, dt, (this.clock * bpm) / 60);
      if (scene.animation) {
        const a = scene.animation,
          t = a.loop ? this.clock % a.duration : Math.min(this.clock, a.duration),
          overrides: Record<string, number | boolean> = {};
        for (const track of a.tracks) {
          const value = evaluateTrack(track, t);
          if (value !== undefined) overrides[track.key] = value;
        }
        scene = applyInteractiveOverrides(scene, overrides);
      }
      const effects = scene
        .effects!.slice(0, 8)
        .filter((e) => e.enabled)
        .map((base) => evaluateEffect(base, this.clock, audio, bpm))
        // The 3D world's elements are drawn by the native world, not here.
        .filter((e): e is InteractiveEffect & { kind: FlatEffectKind } => !isWorldEffect(e.kind));
      if (this.quality.activeLayers !== effects.length)
        this.setQuality({
          ...createInteractiveQuality(
            effects.length,
            this.quality.tier === 'economy'
              ? { hardwareConcurrency: 4 }
              : this.quality.tier === 'high'
                ? { hardwareConcurrency: 8, deviceMemory: 8 }
                : {},
          ),
          activeLayers: effects.length,
        });
      const active = new Set(effects.map((e) => e.id));
      for (const id of this.effectWorlds.keys()) if (!active.has(id)) this.removeEffect(id);
      this.evaluated.clear();
      for (const e of effects) {
        this.evaluated.set(e.id, e);
        let world = this.effectWorlds.get(e.id);
        if (!world) {
          world = new InteractiveWorld(this.quality);
          this.effectWorlds.set(e.id, world);
        }
        world.setQuality(this.quality);
        world.transparent = true;
        world.matter.effect = e;
        world.update(effectScene(scene, e), dt, inputs);
      }
      return;
    }
    for (const id of this.effectWorlds.keys()) this.removeEffect(id);
    if (
      INTERACTIVE_PRESETS.indexOf(scene.preset) >= 6 ||
      scene.surfaces.some((s) => s.material && s.material !== 'none')
    ) {
      if (!this.usingMatter) {
        this.particles.length = 0;
        this.pulses.length = 0;
        this.usingMatter = true;
      }
      this.matter.update(scene, dt, inputs);
      return;
    }
    if (this.usingMatter) {
      this.matter.reset();
      this.usingMatter = false;
    }
    if (!dt) return;
    this.clock += dt;
    const current = new Set<string>();
    for (const s of scene.surfaces)
      if (s.behavior === 'trigger')
        for (const input of inputs.slice(0, this.quality.inputLimit))
          if (inside(input.point, s.points)) {
            const key = s.id + ':' + input.id;
            current.add(key);
            if (!this.entered.has(key) && this.clock - (this.lastTrigger.get(s.id) ?? -10) > 0.35) {
              this.lastTrigger.set(s.id, this.clock);
              this.pulses.push({ point: input.point, age: 0, hue: scene.hue + scene.surfaces.indexOf(s) * 37 });
            }
          }
    this.entered = current;
    this.pulses = this.pulses.filter((p) => (p.age += dt) < 2.5).slice(-20);
    this.spawn += dt * (25 + scene.energy * 80);
    const emitters = scene.surfaces.filter((s) => s.behavior === 'emitter');
    const edges = scene.surfaces.reduce((n, s) => n + (s.behavior === 'solid' ? s.points.length : 0), 0),
      capacity = Math.min(
        this.quality.pointLimit,
        edges ? Math.max(1, Math.floor(this.quality.collisionChecks / edges)) : Infinity,
      );
    if (this.particles.length > capacity) this.particles.length = capacity;
    while (this.spawn >= 1 && this.particles.length < capacity) {
      this.spawn--;
      const shape = emitters.length ? emitters[Math.floor(Math.random() * emitters.length)] : null,
        point = shape
          ? shape.points.reduce(
              (p, v) => ({ x: p.x + v.x / shape.points.length, y: p.y + v.y / shape.points.length }),
              { x: 0, y: 0 },
            )
          : { x: Math.random(), y: 0.04 };
      this.particles.push({
        ...point,
        vx: (Math.random() - 0.5) * 0.15,
        vy: Math.random() * 0.1,
        life: 7 + Math.random() * 5,
        seed: Math.random(),
      });
    }
    this.spawn = Math.min(this.spawn, 1);
    const attractors: Interaction[] = scene.surfaces
      .filter((s) => s.behavior === 'attractor')
      .map((s) => ({
        id: s.id,
        point: s.points.reduce((p, v) => ({ x: p.x + v.x / s.points.length, y: p.y + v.y / s.points.length }), {
          x: 0,
          y: 0,
        }),
        strength: 0.5,
      }));
    const forces = [...inputs.slice(0, this.quality.inputLimit), ...attractors];
    for (const p of this.particles) {
      p.life -= dt;
      const old = { x: p.x, y: p.y };
      p.vy += scene.gravity * dt * 0.13;
      for (const input of forces) {
        const x = input.point.x - p.x,
          y = input.point.y - p.y,
          d = x * x + y * y + 0.012,
          force = (dt * 0.045 * input.strength) / d,
          radial = input.mode === 'repel' ? -1 : input.mode === 'vortex' ? 0.12 : 1,
          swirl = input.mode === 'vortex' ? 1.8 : 0.35;
        p.vx += x * force * radial - y * force * swirl;
        p.vy += y * force * radial + x * force * swirl;
      }
      if (scene.preset === 'garden' || scene.preset === 'ribbons' || scene.preset === 'orbit') {
        p.vx += Math.sin(p.y * 12 + this.clock * 0.6) * dt * 0.025;
        p.vy += Math.cos(p.x * 10 - this.clock * 0.4) * dt * 0.025;
      }
      const speed = Math.hypot(p.vx, p.vy);
      if (speed > 0.6) {
        p.vx *= 0.6 / speed;
        p.vy *= 0.6 / speed;
      }
      p.vx *= Math.exp(-dt * 0.18);
      p.vy *= Math.exp(-dt * 0.18);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      let nearest: ReturnType<typeof collision> = null;
      for (const s of scene.surfaces)
        if (s.behavior === 'solid')
          for (let i = 0; i < s.points.length; i++) {
            const hit = collision(old, p, s.points[i], s.points[(i + 1) % s.points.length]);
            if (hit && (!nearest || hit.t < nearest.t)) nearest = hit;
          }
      if (nearest) {
        const n = nearest,
          dot = p.vx * n.nx + p.vy * n.ny;
        p.vx = (p.vx - 2 * dot * n.nx) * 0.8;
        p.vy = (p.vy - 2 * dot * n.ny) * 0.8;
        p.x = old.x + (n.x - old.x) * 0.99;
        p.y = old.y + (n.y - old.y) * 0.99;
      }
    }
    this.particles = this.particles.filter((p) => p.life > 0 && p.x > -0.2 && p.x < 1.2 && p.y > -0.2 && p.y < 1.2);
  }
  draw(ctx: CanvasRenderingContext2D, scene: InteractiveScene, w: number, h: number, dt: number) {
    dt = interactiveFrameDelta(dt);
    if (scene.effects) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#03060c';
      ctx.fillRect(0, 0, w, h);
      const sceneSignature = JSON.stringify([
        scene.surfaces,
        scene.matter,
        scene.hue,
        scene.gravity,
        scene.energy,
        scene.trails,
      ]);
      for (const base of scene.effects.slice(0, 8)) {
        const e = this.evaluated.get(base.id),
          world = this.effectWorlds.get(base.id);
        if (!e || !world || (e.params.opacity ?? 1) <= 0) continue;
        let canvas = this.effectCanvases.get(e.id);
        if (!canvas) {
          canvas = document.createElement('canvas');
          this.effectCanvases.set(e.id, canvas);
        }
        const width = this.quality.canvasWidth,
          height = this.quality.canvasHeight;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          this.renderedEffects.delete(e.id);
        }
        const context = canvas.getContext('2d');
        if (!context) continue;
        const signature = sceneSignature + JSON.stringify(e.params),
          rendered = this.renderedEffects.get(e.id);
        if (rendered?.tick !== this.renderTick || rendered.signature !== signature) {
          world.draw(context, effectScene(scene, e), width, height, dt);
          this.renderedEffects.set(e.id, { tick: this.renderTick, signature });
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = e.params.opacity ?? 1;
        ctx.drawImage(canvas, 0, 0, w, h);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      return;
    }
    if (
      INTERACTIVE_PRESETS.indexOf(scene.preset) >= 6 ||
      scene.surfaces.some((s) => s.material && s.material !== 'none')
    ) {
      this.matter.draw(ctx, scene, w, h, this.transparent);
      return;
    }
    ctx.globalCompositeOperation = this.transparent ? 'destination-out' : 'source-over';
    ctx.fillStyle = `rgba(3,6,12,${1 - Math.exp(-Math.max(0.001, dt) * (3 + (1 - scene.trails) * 30))})`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    for (const s of scene.surfaces) {
      if (s.look) {
        // An object with its own look is not drawn in the effect's style.
        if (s.look.outline > 0) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = `hsla(${s.look.hue ?? scene.hue},90%,65%,${0.5 * s.look.outline})`;
          ctx.beginPath();
          s.points.forEach((p, i) => (i ? ctx.lineTo(p.x * w, p.y * h) : ctx.moveTo(p.x * w, p.y * h)));
          ctx.closePath();
          ctx.stroke();
        }
        continue;
      }
      const color = scene.hue + scene.surfaces.indexOf(s) * 37;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = `hsla(${color},90%,65%,.3)`;
      ctx.beginPath();
      s.points.forEach((p, i) => (i ? ctx.lineTo(p.x * w, p.y * h) : ctx.moveTo(p.x * w, p.y * h)));
      ctx.closePath();
      ctx.stroke();
      if (scene.preset === 'walls' || scene.preset === 'ribbons' || scene.preset === 'electric') {
        ctx.save();
        ctx.clip();
        const bands = Math.max(4, Math.round(16 / Math.sqrt(Math.max(1, this.quality.activeLayers)))),
          segments = Math.max(16, Math.round(48 / Math.sqrt(Math.max(1, this.quality.activeLayers))));
        for (let j = 0; j < bands; j++) {
          ctx.beginPath();
          for (let k = 0; k <= segments; k++) {
            const x = k / segments,
              y = j / (bands - 1) + Math.sin(x * 12 - this.clock * (0.3 + scene.energy) + j * 0.3) * 0.055;
            k ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h);
          }
          ctx.strokeStyle = `hsla(${color + j * 4},85%,65%,${0.1 + scene.energy * 0.1})`;
          ctx.lineWidth = scene.preset === 'ribbons' ? 3 : 1;
          ctx.stroke();
        }
        ctx.restore();
      }
      if (scene.preset === 'orbit') {
        const center = s.points.reduce((c, p) => ({ x: c.x + p.x / s.points.length, y: c.y + p.y / s.points.length }), {
          x: 0,
          y: 0,
        });
        for (let n = 0; n < 3; n++) {
          ctx.beginPath();
          ctx.ellipse(center.x * w, center.y * h, 32 + n * 16, 12 + n * 9, this.clock * 0.16 + n, 0, Math.PI * 2);
          ctx.strokeStyle = `hsla(${color + n * 25},90%,70%,.18)`;
          ctx.stroke();
        }
      }

      if (scene.preset === 'architecture')
        for (let j = 0; j < s.points.length; j++) {
          const a = s.points[j],
            b = s.points[(j + 1) % s.points.length],
            phase = (this.clock * (0.12 + scene.energy * 0.22) + j * 0.19) % 1;
          for (let k = 0; k < 8; k++) {
            const t = (phase - k * 0.012 + 1) % 1;
            ctx.fillStyle = `hsla(${color + k * 3},100%,70%,${(1 - k / 8) * 0.9})`;
            ctx.beginPath();
            ctx.arc((a.x + (b.x - a.x) * t) * w, (a.y + (b.y - a.y) * t) * h, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
    }
    if (scene.preset === 'electric')
      for (let i = 0; i < this.particles.length; i += 3) {
        const p = this.particles[i];
        for (let j = i + 1; j < Math.min(i + 12, this.particles.length); j++) {
          const q = this.particles[j],
            d = Math.hypot((p.x - q.x) * w, (p.y - q.y) * h);
          if (d < 70) {
            ctx.strokeStyle = `hsla(${scene.hue + p.seed * 80},90%,65%,${(1 - d / 70) * 0.2})`;
            ctx.beginPath();
            ctx.moveTo(p.x * w, p.y * h);
            ctx.lineTo(q.x * w, q.y * h);
            ctx.stroke();
          }
        }
      }
    for (const p of this.particles) {
      ctx.strokeStyle = `hsla(${scene.hue + p.seed * 100},95%,65%,.35)`;
      ctx.lineWidth = scene.preset === 'ribbons' ? 2 : 1;
      if (scene.preset === 'ribbons' || scene.preset === 'garden') {
        ctx.beginPath();
        ctx.moveTo(p.x * w, p.y * h);
        ctx.lineTo((p.x - p.vx * 0.12) * w, (p.y - p.vy * 0.12) * h);
        ctx.stroke();
      }
      ctx.fillStyle = `hsla(${scene.hue + p.seed * 100},90%,65%,${Math.min(1, p.life) * 0.7})`;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, scene.preset === 'garden' ? 1.5 + p.seed * 2 : 1 + p.seed, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const pulse of this.pulses) {
      ctx.strokeStyle = `hsla(${pulse.hue},100%,70%,${Math.max(0, 1 - pulse.age / 2.5)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pulse.point.x * w, pulse.point.y * h, pulse.age * Math.min(w, h) * 0.35, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}
/** Low-resolution movement centroid; explicitly not body/hand recognition. */
export class MotionSensor {
  private previous?: Uint8Array;
  private smoothed?: Point;
  reset() {
    this.previous = undefined;
    this.smoothed = undefined;
  }
  sample(rgba: Uint8ClampedArray, w: number, h: number, sensitivity: number): Interaction[] {
    const gray = new Uint8Array(w * h);
    let weight = 0,
      x = 0,
      y = 0,
      count = 0;
    for (let i = 0; i < gray.length; i++) {
      gray[i] = rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11;
      if (this.previous) {
        const change = Math.abs(gray[i] - this.previous[i]);
        if (change > 35 - sensitivity * 25) {
          weight += change;
          x += ((i % w) + 0.5) * change;
          y += (Math.floor(i / w) + 0.5) * change;
          count++;
        }
      }
    }
    this.previous = gray;
    if (count < 4 || count > gray.length * 0.65) {
      this.smoothed = undefined;
      return [];
    }
    const target = { x: x / weight / w, y: y / weight / h };
    this.smoothed = this.smoothed
      ? { x: this.smoothed.x * 0.65 + target.x * 0.35, y: this.smoothed.y * 0.65 + target.y * 0.35 }
      : target;
    return [{ id: 'camera-motion', point: this.smoothed, strength: Math.min(1, count / 80) }];
  }
}
