/**
 * A dancer loop driving a particle field (Specters and Apparition Studio's
 * Dancer node): the field's description carries a `dancer` spec, and each
 * frame `applyDancerFields` turns it into the skeleton the core's tracked
 * target mode follows (particle_field_sim.wgsl `skeleton_target`): 18 body
 * joints as nuclei, and the body's presence.
 *
 * The spec is what the layer chose: which loop, its tempo, and where it
 * stands. `place: 'stage'` uses the HandFX stage (position and size as
 * shares of the frame, motion.ts `placePose`); `place: 'world'` stands it on
 * a floor in metres, for Studio systems with their own camera.
 */
import { BODY_RADII } from '$lib/forge/apparitionFx';
import { dancerBeatClock, dancerClipFor, dancerFrame, dancerLoopTime } from './dancerSource';
import { DANCER_LIBRARY, DEFAULT_DANCER } from './catalog';
import { J, MIRROR_OF, JOINT_COUNT, STANDARD_STATURE, bodyJointsOf, samplePose, type Vec3 } from './motion';
import { onBody, resolveBodyModel } from './bodies';

export type DancerSpec = {
  /** A bundled loop id, or 'imported' for `motion`. */
  dancer: string;
  /** The imported loop (an encoded clip), when `dancer` is 'imported'. */
  motion?: unknown;
  /** 'beat' locks the loop to the song's bars; 'free' plays it at `speed`. */
  tempo: 'beat' | 'free';
  /** Bars the loop spans when locked (0 = nearest its own length). */
  bars: number;
  speed: number;
  place: 'stage' | 'world';
  /** Stage: -1..1 of the half frame. World: metres (x across, y the floor). */
  x: number;
  y: number;
  /** Stage: the dancer's height as a share of the frame. World: metres. */
  size: number;
  /** Degrees about the vertical, 0 facing the camera. */
  facing: number;
  mirror: boolean;
  /** Limb thickness (1 = the body looks' own). */
  thickness: number;
  /** The body it dances in: 'auto' (the dancer's own), a model, or 'skeleton' (dancer/bodies.ts). */
  body?: string;
  /** Bear the field's waiting particles on the body at once on each beat (emission mode 4). */
  shed?: boolean;
  /** Beats between sheds (1, 2 or 4). */
  shedBeats?: number;
};

/** The dancer choices for a select: the bundled loops, then the layer's own. */
export const DANCER_OPTIONS: Array<[string, string]> = [
  ...DANCER_LIBRARY.map((d): [string, string] => [d.id, d.name]),
  ['imported', 'Imported motion'],
];

export const DANCER_TEMPO_OPTIONS: Array<[string, string]> = [['beat', 'Lock to the beat'], ['free', 'Own speed']];
export const DANCER_BARS_OPTIONS: Array<[string, string]> = [['0', 'Auto'], ['1', '1 bar'], ['2', '2 bars'], ['4', '4 bars'], ['8', '8 bars']];

const num = (v: unknown, lo: number, hi: number, fb: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb;
};
const round = (v: number) => Math.round(v * 10000) / 10000;

/** A spec from loose settings (a manifest, a layer's values), every field checked. */
export function dancerSpec(raw: Record<string, unknown> | null | undefined, place: DancerSpec['place']): DancerSpec {
  const r = raw ?? {};
  const id = typeof r.dancer === 'string' && (r.dancer === 'imported' || DANCER_LIBRARY.some((d) => d.id === r.dancer)) ? r.dancer : DEFAULT_DANCER;
  const world = place === 'world';
  return {
    dancer: id,
    ...(id === 'imported' && r.motion ? { motion: r.motion } : {}),
    tempo: r.tempo === 'free' ? 'free' : 'beat',
    bars: num(r.bars, 0, 16, 0),
    speed: num(r.speed, 0.1, 3, 1),
    place,
    x: world ? num(r.x, -8, 8, 0) : num(r.x, -1, 1, 0),
    y: world ? num(r.y, -4, 8, 0) : num(r.y, -1, 1, 0),
    size: world ? num(r.size, 0.2, 12, 1.75) : num(r.size, 0.2, 1.6, 0.85),
    facing: num(r.facing, -180, 180, 0),
    mirror: r.mirror === true || r.mirror === 'on',
    thickness: num(r.thickness, 0.2, 4, 1),
    body: typeof r.body === 'string' ? r.body : 'auto',
    ...(r.shed ? { shed: true, shedBeats: num(r.shedBeats, 1, 8, 1) } : {}),
  };
}

/** The spec as the dancer source's settings (dancerSource.ts reads HandFX's keys). */
function sourceParams(spec: DancerSpec): Record<string, unknown> {
  return {
    handfxDancer: spec.dancer,
    handfxDancerMotion: spec.motion,
    handfxDancerTempo: spec.tempo,
    handfxDancerBars: spec.bars,
    handfxDancerSpeed: spec.speed,
    handfxDancerX: spec.x,
    handfxDancerY: spec.y,
    handfxDancerSize: spec.size,
    handfxDancerFacing: spec.facing,
    handfxDancerMirror: spec.mirror,
  };
}

export type DancerBody = { joints: Vec3[]; scale: number };

const pose = new Float32Array(JOINT_COUNT * 3);

/** The dancer's 18 body joints at `time` (seconds on the show clock), or null while its loop loads. */
export function dancerBody(spec: DancerSpec, time: number, aspect: number): DancerBody | null {
  const params = sourceParams(spec);
  if (spec.place === 'stage') {
    const frame = dancerFrame(params, time, aspect);
    return frame ? { joints: frame.body, scale: frame.scale } : null;
  }
  const clip = dancerClipFor(params);
  if (!clip) return null;
  samplePose(clip, dancerLoopTime(clip, params, time), pose);
  const k = spec.size / STANDARD_STATURE;
  const a = (spec.facing * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const placed: Vec3[] = [];
  for (let j = 0; j < JOINT_COUNT; j += 1) {
    const src = spec.mirror ? MIRROR_OF[j] : j;
    const x = spec.mirror ? -pose[src * 3] : pose[src * 3];
    const y = pose[src * 3 + 1];
    const z = pose[src * 3 + 2];
    placed.push([spec.x + (x * c + z * s) * k, spec.y + y * k, (-x * s + z * c) * k]);
  }
  const ls = placed[J.lShoulder];
  const rs = placed[J.rShoulder];
  return { joints: bodyJointsOf(placed), scale: Math.hypot(ls[0] - rs[0], ls[1] - rs[1], ls[2] - rs[2]) };
}

/** The skeleton's nuclei (joint xyz, limb radius); radius 0 everywhere while there is no body. */
export function dancerNuclei(body: DancerBody | null, thickness: number): number[][] {
  return Array.from({ length: BODY_RADII.length }, (_, i) => {
    const j = body?.joints[i];
    return j ? [round(j[0]), round(j[1]), round(j[2]), round(BODY_RADII[i] * body.scale * thickness)] : [0, 0, 0, 0];
  });
}

/** Per layer and field: the last beat counted and the music's last hit, for sheds on the beat. */
const gates = new Map<string, { beat: number; pulse: number; time: number }>();

/**
 * Whether a shed fires this frame: on the song's beat (every `every` beats),
 * or on a musical hit (the smooth music's pulse rising past half). Without a
 * song clock it keeps a steady 120 bpm.
 */
export function shedGate(key: string, time: number, every: number, pulse = 0): 0 | 1 {
  const clock = dancerBeatClock();
  const beat = Math.floor((clock && clock.bpm > 0 ? clock.beat : time * 2) / Math.max(1, every));
  const last = gates.get(key);
  gates.set(key, { beat, pulse, time });
  if (gates.size > 256) for (const k of gates.keys()) { if (k !== key) { gates.delete(k); break; } }
  // The first frame and a seek back start the count again without a shed.
  if (!last || time < last.time - 1e-3) return 0;
  return beat !== last.beat || (pulse >= 0.5 && last.pulse < 0.5) ? 1 : 0;
}

export type DancerFrameInput = {
  /** Seconds on the show clock. */
  time: number;
  /** The output's aspect (stage placement frames to it). */
  aspect: number;
  /** Keys the shed state (the layer). */
  key: string;
  /** The smooth music's hit (0..1), when Music motion runs. */
  pulse?: number;
};

/**
 * Every particle field in a Forge scene that carries a `dancer` spec, given
 * this frame's skeleton: the spec goes, nuclei and presence come in (and
 * the shed gate for a field that sheds on the beat). The rest is untouched.
 */
export function applyDancerFields<T>(scene: T, input: DancerFrameInput): T {
  const producers = (scene as { forge?: { producers?: unknown } } | null)?.forge?.producers;
  if (!Array.isArray(producers)) return scene;
  producers.forEach((p: Record<string, unknown>, index) => {
    if (!p || typeof p !== 'object' || !p.dancer || typeof p.dancer !== 'object') return;
    const raw = p.dancer as Record<string, unknown>;
    const spec = dancerSpec(raw, raw.place === 'world' ? 'world' : 'stage');
    delete p.dancer;
    const body = dancerBody(spec, input.time, input.aspect);
    p.nuclei = dancerNuclei(body, spec.thickness);
    const model = resolveBodyModel(spec.body, spec.dancer);
    const target = Array.isArray(p.target) ? [...p.target] : [4, 8, 1, 0];
    target[0] = 4;
    target[3] = 0;
    p.target = target;
    const target2 = Array.isArray(p.target2) ? [...p.target2] : [4, 1, 0, 0];
    target2[1] = body ? Number(raw.presence ?? 1) : 0;
    p.target2 = target2;
    if (model) Object.assign(p, onBody(p, body?.joints ?? null, model, spec.thickness));
    if (spec.shed) {
      const at = Array.isArray(p.emitCenter) ? [...p.emitCenter] : [0, 0, 0, 1];
      at[0] = body ? shedGate(`${input.key}#${index}`, input.time, spec.shedBeats ?? 1, input.pulse ?? 0) : 0;
      p.emitCenter = at;
    }
  });
  return scene;
}

/** Whether a Forge scene has a field a dancer drives (it changes every frame). */
export function sceneHasDancer(scene: unknown): boolean {
  const producers = (scene as { forge?: { producers?: unknown } } | null)?.forge?.producers;
  return Array.isArray(producers) && producers.some((p) => !!p && typeof p === 'object' && !!(p as Record<string, unknown>).dancer);
}
