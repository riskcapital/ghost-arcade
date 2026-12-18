/**
 * HandFX and GhostFX in Apparition (native-renderer/src/ghost_forge): each
 * look is a lit 3D scene for the core's Forge layer, rebuilt every frame
 * from the tracked hands or body (HandFX) or the music (GhostFX).
 *
 * HandFX looks share the creative layers' stage: the camera frames the
 * z = 0 plane exactly (creative3d.rs `surface_camera`), so a landmark at
 * (u, v) in the picture lands where the performer sees their hand, with its
 * depth out of the plane. Tracking is smoothed with a One Euro filter and
 * eased in and out (tracking/smoothTracking.ts), so a lost hand dissolves
 * and a found one gathers instead of popping.
 *
 * GhostFX looks are free-standing scenes with their own camera, driven by
 * the show's smooth music (`audioMotion`, added by the caller) and the
 * GhostFX audio values for what only they move.
 */
import type { PoseLandmark, SignalFrame } from '$lib/mediapipe/signals';
import { PointTrack } from '$lib/tracking/smoothTracking';
import type { DancerFrame } from '$lib/dancer/dancerSource';
import { onBody, resolveBodyModel } from '$lib/dancer/bodies';

/** The body a HandFX body look dances in (a model, or null for the particle skeleton). */
function bodyModel(params: Record<string, unknown>) {
  return resolveBodyModel(params.handfxBody, params.handfxInput === 'dancer' ? params.handfxDancer : undefined);
}

/** The stage plane (creative3d.rs `SURFACE_H`, `SURFACE_Y`). */
const SURFACE_H = 2;
const SURFACE_Y = 1.6;
const STAGE_FOCAL = 85;

export const HANDFX_APPARITION_LOOKS = [
  { value: 'phantom', label: 'Phantom hands' },
  { value: 'arcs', label: 'Arc conduit' },
  { value: 'comet', label: 'Comet silk' },
  { value: 'searchlights', label: 'Searchlights' },
  { value: 'singularity', label: 'Singularity' },
  { value: 'smoke', label: 'Ink smoke' },
  { value: 'phantombody', label: 'Phantom body' },
  { value: 'bodywaves', label: 'Wave shedding' },
  { value: 'bodyribbons', label: 'Light ribbons' },
  { value: 'bodyecho', label: 'Time echo' },
  { value: 'bodydust', label: 'Dust dancer' },
] as const;
export type HandFxApparitionLook = typeof HANDFX_APPARITION_LOOKS[number]['value'];

export const GHOSTFX_APPARITION_SCENES = [
  { value: 'nebula', label: 'Nebula — Particle Galaxy' },
  { value: 'aurora3d', label: 'Aurora — Light Curtains' },
  { value: 'orbs3d', label: 'Glass Orbs — Refracting Flow' },
  { value: 'quicksilver', label: 'Quicksilver — Mirror Droplets' },
  { value: 'prism', label: 'Prism — Laser Vault' },
  { value: 'sun', label: 'Sun — Solar Core' },
] as const;
export type GhostFxApparitionScene = typeof GHOSTFX_APPARITION_SCENES[number]['value'];

const HAND_LOOKS = new Set<string>(HANDFX_APPARITION_LOOKS.map((l) => l.value));
const GHOST_SCENES = new Set<string>(GHOSTFX_APPARITION_SCENES.map((l) => l.value));

export function isHandFxApparitionLook(mode: unknown): mode is HandFxApparitionLook {
  return typeof mode === 'string' && HAND_LOOKS.has(mode);
}
export function isGhostFxApparitionScene(scene: unknown): scene is GhostFxApparitionScene {
  return typeof scene === 'string' && GHOST_SCENES.has(scene.trim().toLowerCase());
}
/** HandFX looks that follow a body rather than hands. */
const BODY_LOOKS = new Set(['phantombody', 'bodywaves', 'bodyribbons', 'bodyecho', 'bodydust']);
export function handFxApparitionTracksBody(mode: unknown): boolean {
  return typeof mode === 'string' && BODY_LOOKS.has(mode);
}

export type ApparitionFxAudio = {
  bass: number; mid: number; treble: number; energy: number; beatPulse: number;
};

export type ApparitionFxInput = {
  width: number;
  height: number;
  time: number;
  dt: number;
  /** The camera picture is shown mirrored: mirror the landmarks with it. */
  mirror?: boolean;
  hands?: SignalFrame['hands'] | null;
  pose?: PoseLandmark[] | null;
  /** A dancer loop on the stage, followed instead of the camera (dancer/dancerSource.ts). */
  dancer?: DancerFrame | null;
  audio?: Partial<ApparitionFxAudio> | null;
};

export type ApparitionFxState = {
  look: string;
  hands: { Left: PointTrack; Right: PointTrack };
  body: PointTrack;
  /** Fingertip trails (Comet silk): per tip, uv + speed + time points, newest last. */
  trails: number[][];
  /** Whether each trail's hand was seen last frame (a hand back starts a new trail). */
  trailLive: boolean[];
  /** Recent body poses, oldest first (Time echo). */
  history: Array<{ t: number; joints: Vec3[]; presence: number; scale: number }>;
  /** Where Dust dancer's grains settle (eased). */
  lastFloor: number;
  /** Last frame's beat pulse (Wave shedding fires on its rise). */
  lastPulse: number;
  lastTime: number;
};

export function createApparitionFxState(look: string): ApparitionFxState {
  return {
    look,
    hands: { Left: new PointTrack(21), Right: new PointTrack(21) },
    body: new PointTrack(BODY_JOINTS),
    trails: Array.from({ length: 10 }, () => []),
    trailLive: Array.from({ length: 10 }, () => false),
    history: [],
    lastFloor: Number.NaN,
    lastPulse: 0,
    lastTime: Number.NaN,
  };
}

// ------------------------------------------------------------------ helpers

type Vec3 = [number, number, number];
type Rgb = [number, number, number];

const finite = (v: unknown, fb: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};
const clamp = (v: unknown, lo: number, hi: number, fb: number) => Math.min(hi, Math.max(lo, finite(v, fb)));
const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const r3 = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];
const round = (v: number) => Math.round(v * 10000) / 10000;

/** Hue (0..1) to a saturated linear colour. */
function hue(h: number): Rgb {
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return Math.max(0, Math.min(1, Math.min(k, 4 - k)));
  };
  return [f(5), f(3), f(1)].map((c) => c * c) as Rgb;
}

/** HandFX palettes: a key colour and an accent (linear). */
const HAND_PALETTES: Record<string, [Rgb, Rgb]> = {
  ocean: [[0.12, 0.42, 1.0], [0.05, 0.95, 0.85]],
  ember: [[1.0, 0.38, 0.07], [1.0, 0.76, 0.32]],
  orchid: [[0.6, 0.18, 1.0], [1.0, 0.28, 0.68]],
  acid: [[0.42, 1.0, 0.08], [0.08, 1.0, 0.62]],
  white: [[0.92, 0.94, 1.0], [0.72, 0.84, 1.0]],
  coral: [[1.0, 0.32, 0.28], [1.0, 0.62, 0.42]],
  cyan: [[0.3, 0.85, 1.0], [0.82, 0.96, 1.0]],
};
function handPalette(params: Record<string, unknown>, time: number): [Rgb, Rgb] {
  const name = String(params.handfxPalette ?? 'ocean');
  if (name === 'rainbow') return [hue(time * 0.05), hue(time * 0.05 + 0.33)];
  return HAND_PALETTES[name] ?? HAND_PALETTES.ocean;
}

/** GhostFX colour stories (its Colour story select): key, accent, deep. */
const GHOST_PALETTES: Array<[Rgb, Rgb, Rgb]> = [
  [[0.1, 0.45, 1.0], [0.0, 0.95, 0.8], [0.01, 0.03, 0.12]],   // Deep Ocean
  [[1.0, 0.45, 0.08], [1.0, 0.8, 0.4], [0.12, 0.03, 0.01]],   // Ember Gold
  [[0.55, 0.15, 1.0], [1.0, 0.25, 0.75], [0.05, 0.01, 0.12]], // Ultraviolet
  [[0.1, 0.85, 0.45], [0.55, 1.0, 0.7], [0.01, 0.08, 0.05]],  // Jade
  [[0.75, 0.85, 1.0], [1.0, 1.0, 1.0], [0.04, 0.05, 0.08]],   // Silver Ice
  [[1.0, 0.2, 0.4], [0.2, 0.6, 1.0], [0.05, 0.02, 0.08]],     // Spectrum (drifts)
];
function ghostPalette(params: Record<string, unknown>, time: number): [Rgb, Rgb, Rgb] {
  const index = Math.round(clamp(params.ghostfxVoyagePalette, 0, 5, 0));
  const drift = clamp(params.ghostfxHueDriftSpeed, 0, 2, 0.15);
  if (index === 5 || drift > 1.2) {
    const h = time * 0.04 * Math.max(0.3, drift);
    return [hue(h), hue(h + 0.38), GHOST_PALETTES[5][2]];
  }
  return GHOST_PALETTES[index];
}

/** The particles a look runs (HandFX's Particles select). */
export function handFxParticleCount(params: Record<string, unknown>): number {
  const q = String(params.handfxQuality ?? 'high');
  return ({ low: 131_072, medium: 262_144, high: 524_288, ultra: 1_048_576, max: 2_097_152 } as Record<string, number>)[q] ?? 524_288;
}

/** Background opacity as the Forge's keyed background (backgroundOpacity.ts). */
function background(fill: number) {
  return { fill: Math.min(1, Math.max(0, fill)), color: [0, 0, 0], glow: 2.5 };
}

// ------------------------------------------------------------- the stage

function stageCamera(aspect: number, fStop = 2.8) {
  const distance = (aspect * SURFACE_H * STAGE_FOCAL) / 36;
  return {
    position: [0, SURFACE_Y, round(distance)],
    target: [0, SURFACE_Y, 0],
    focalLength: STAGE_FOCAL,
    fStop,
    focusDistance: round(distance),
  };
}

/** A picture point (u right, v down) at depth z (toward the camera) on the stage. */
function stagePoint(aspect: number, u: number, v: number, z: number): Vec3 {
  return [(u - 0.5) * aspect * SURFACE_H, SURFACE_Y + (0.5 - v) * SURFACE_H, z];
}

/** A stage point back to the picture (u, v). */
function stageUv(aspect: number, p: Vec3): [number, number] {
  return [p[0] / (aspect * SURFACE_H) + 0.5, 0.5 - (p[1] - SURFACE_Y) / SURFACE_H];
}

// ------------------------------------------------------------ tracking

/** Thickness (stage metres for a hand 0.38 m from wrist to middle knuckle) by landmark. */
const HAND_RADII = [0.05, 0.04, 0.034, 0.029, 0.024, 0.034, 0.029, 0.025, 0.021, 0.035, 0.03, 0.026, 0.022, 0.033, 0.028, 0.024, 0.02, 0.031, 0.025, 0.021, 0.018];
const PALM_RADIUS = 0.07;
const TIPS = [4, 8, 12, 16, 20];

export type TrackedHand = { side: 'Left' | 'Right'; points: Vec3[]; velocity: Vec3[]; presence: number; size: number; palm: Vec3; palmVelocity: Vec3; pinch: number };

function trackOptions(params: Record<string, unknown>) {
  return {
    smoothing: clamp(params.handfxSmoothing, 0, 1, 0.15),
    predict: clamp(params.handfxPredictMs, 0, 40, 18) / 1000,
  };
}

/** Smooth both hands into stage space; returns those still present (fading or not). */
export function trackHands(state: ApparitionFxState, input: ApparitionFxInput, params: Record<string, unknown>): TrackedHand[] {
  const aspect = Math.max(0.2, input.width / Math.max(1, input.height));
  const depth = aspect * SURFACE_H * 0.55;
  const found: Record<'Left' | 'Right', number[] | null> = { Left: null, Right: null };
  // A dancer's hands are already on the stage, exact: no filtering.
  for (const hand of input.dancer?.hands ?? []) found[hand.side] = hand.points.flat();
  for (const hand of input.dancer ? [] : (input.hands ?? []).slice(0, 2)) {
    const side = hand.handedness === 'Right' ? 'Right' : 'Left';
    if (found[side] || hand.landmarks.length < 21) continue;
    const raw: number[] = [];
    for (const lm of hand.landmarks.slice(0, 21)) {
      const u = input.mirror === false ? lm.x : 1 - lm.x;
      raw.push(...stagePoint(aspect, u, lm.y, -finite(lm.z, 0) * depth));
    }
    found[side] = raw;
  }
  const options = input.dancer ? { smoothing: 0, predict: 0 } : trackOptions(params);
  const out: TrackedHand[] = [];
  for (const side of ['Left', 'Right'] as const) {
    const track = state.hands[side];
    track.update(found[side], input.dt, options);
    if (track.presence <= 0) continue;
    const points: Vec3[] = [];
    const velocity: Vec3[] = [];
    for (let i = 0; i < 21; i += 1) {
      points.push([track.points[i * 3], track.points[i * 3 + 1], track.points[i * 3 + 2]]);
      velocity.push([track.velocity[i * 3], track.velocity[i * 3 + 1], track.velocity[i * 3 + 2]]);
    }
    const size = Math.max(0.4, Math.min(2.5, dist3(points[0], points[9]) / 0.38));
    const palm = mix3(mix3(points[0], points[9], 0.55), mix3(points[5], points[17], 0.5), 0.3);
    const palmVelocity = mix3(velocity[0], velocity[9], 0.5);
    const pinch = Math.max(0, Math.min(1, 1 - dist3(points[4], points[8]) / (0.32 * size)));
    out.push({ side, points, velocity, presence: track.presence, size, palm, palmVelocity, pinch });
  }
  return out;
}

/**
 * The particle field's skeleton joints for two hands (particle_field_sim.wgsl
 * `skeleton_target`): the palms' centres, then each hand's 21 landmarks;
 * a radius of 0 is a hand not seen. Also each hand's presence.
 */
export function handJoints(hands: TrackedHand[], thickness = 1): { nuclei: number[][]; presence: [number, number] } {
  const nuclei: number[][] = Array.from({ length: 44 }, () => [0, 0, 0, 0]);
  const presence: [number, number] = [0, 0];
  for (const hand of hands) {
    const g = hand.side === 'Left' ? 0 : 1;
    presence[g] = round(hand.presence);
    nuclei[g] = [...r3(hand.palm), round(PALM_RADIUS * hand.size * thickness)];
    hand.points.forEach((p, i) => { nuclei[2 + g * 21 + i] = [...r3(p), round(HAND_RADII[i] * hand.size * thickness)]; });
  }
  return { nuclei, presence };
}

/** The body joints the skeleton topology uses (see `skeleton_target`). */
export const BODY_JOINTS = 18;

/** Smooth a body into stage space: 18 joints (xyz) and presence, or null when gone. */
export function trackBody(state: ApparitionFxState, input: ApparitionFxInput, params: Record<string, unknown>): { joints: Vec3[]; presence: number; scale: number } | null {
  const aspect = Math.max(0.2, input.width / Math.max(1, input.height));
  const pose = input.pose && input.pose.length >= 29 ? input.pose : null;
  let raw: number[] | null = input.dancer ? input.dancer.body.flat() : null;
  if (pose && !input.dancer) {
    const P = (i: number): Vec3 => {
      const lm = pose[i];
      const u = input.mirror === false ? lm.x : 1 - lm.x;
      return stagePoint(aspect, u, lm.y, -finite(lm.z, 0) * aspect * SURFACE_H * 0.25);
    };
    const shoulders = mix3(P(11), P(12), 0.5);
    const hips = mix3(P(23), P(24), 0.5);
    const nose = P(0);
    const head = mix3(nose, shoulders, -0.12);
    const joints: Vec3[] = [
      mix3(shoulders, hips, 0.3), P(15), P(16), head, mix3(shoulders, nose, 0.28), hips,
      P(11), P(12), P(13), P(14), P(23), P(24), P(25), P(26), P(27), P(28), P(19), P(20),
    ];
    raw = joints.flat();
  }
  const track = state.body;
  track.update(raw, input.dt, input.dancer ? { smoothing: 0, predict: 0 } : trackOptions(params));
  if (track.presence <= 0) return null;
  const joints: Vec3[] = [];
  for (let i = 0; i < BODY_JOINTS; i += 1) joints.push([track.points[i * 3], track.points[i * 3 + 1], track.points[i * 3 + 2]]);
  const scale = Math.max(0.15, dist3(joints[6], joints[7]));
  return { joints, presence: track.presence, scale };
}

/** Thickness of each body joint, in shoulder widths. */
export const BODY_RADII = [0.42, 0.09, 0.09, 0.36, 0.18, 0.34, 0.2, 0.2, 0.13, 0.13, 0.26, 0.26, 0.16, 0.16, 0.1, 0.1, 0.07, 0.07];

// ----------------------------------------------------------- HandFX looks

type Scene = { forge: Record<string, unknown> };

function handScene(aspect: number, bgFill: number, extra: Record<string, unknown>, producers: unknown[], fStop = 2.8): Scene {
  return {
    forge: {
      camera: stageCamera(aspect, fStop),
      ambient: { sky: [0.0004, 0.0004, 0.0005], ground: [0, 0, 0], strips: 0 },
      lights: [],
      fog: { density: 0, far: 40 },
      ...extra,
      optics: {
        exposure: 1, bloom: 0.12, streak: 0.04, vignette: 0.15, taa: true, ssr: 0, maxCoc: 12,
        ...(extra.optics as Record<string, unknown> | undefined ?? {}),
        background: background(bgFill),
      },
      producers,
    },
  };
}

/** A soft rim from behind and above: the haze and grains catch it. */
function rimLight(color: Rgb, intensity: number, aspect: number) {
  return { position: [aspect * 0.6, SURFACE_Y + 2.6, -4.5], target: [0, SURFACE_Y, 0], color, intensity, angle: 0.55, innerAngle: 0.25, softness: 1.6, shadow: false };
}

function phantomField(count: number, nuclei: number[][], presence: [number, number], topology: 0 | 1, key: Rgb, accent: Rgb, aspect: number, trails: number, swirl: number) {
  // Trails: a looser spring lets the cloud stream behind a fast move.
  const seek = 14 - 10 * trails;
  return {
    kind: 'particleField',
    count,
    start: { shape: 'ball', size: 0.35, center: [0, SURFACE_Y, 0] },
    volumeCenter: [0, SURFACE_Y, 0.2],
    volumeHalf: round(Math.max(1.2, aspect * 1.05)),
    volumeRes: 32,
    density: 0.01,
    extinction: 12,
    occlusion: 0.8,
    curl: [0.18 + 0.5 * swirl, 2.4, 0.3, 0.5],
    drift: [0, 0.12, 0, 0.9],
    target: [4, round(seek), 1, topology],
    target2: [round(2 * Math.sqrt(seek) * 0.8), presence[0], 0.04, presence[1]],
    // Particles live a few seconds, then are born again on their bone: what
    // a fast move tears off drifts away and fades, and the form refills.
    emit: [1, 1.6, 3.4, 0.015],
    emitCenter: [0, 0, 0, 0.04],
    palette: { a: [...accent.map((c) => round(0.55 + 0.4 * c)), 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0] },
    look: [0.05, 5, 0.9, 0],
    look2: [0.55, 0.03, 1, 0.55],
    look3: [0.25, 0.4, 0, 0.5],
    modes: { grainSize: 0.0013 },
    cores: topology === 1 ? 2 : 3,
    coreIntensity: 7,
    coreColor: key,
    coreSize: 0.07,
    nuclei,
    seed: 7,
  };
}

function phantomHands(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const hands = trackHands(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const { nuclei, presence } = handJoints(hands, clamp(params.handfxScale, 0.3, 3, 1));
  const trails = clamp(params.handfxTrails, 0, 1, 0.5);
  const swirl = clamp(params.handfxSwirl, 0, 1, 0.5);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  return handScene(aspect, bg, {
    lights: [rimLight(accent, 120 * bright, aspect)],
    optics: { exposure: bright, bloom: 0.14 },
    // Two hands fill little of the frame: half the Particles count keeps them as dense as a body.
  }, [phantomField(handFxParticleCount(params) / 2, nuclei, presence, 1, key, accent, aspect, trails, swirl)]);
}

function phantomBody(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const body = trackBody(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const nuclei: number[][] = Array.from({ length: BODY_JOINTS }, () => [0, 0, 0, 0]);
  const thickness = clamp(params.handfxScale, 0.3, 3, 1);
  if (body) body.joints.forEach((j, i) => { nuclei[i] = [...r3(j), round(BODY_RADII[i] * body.scale * thickness)]; });
  const trails = clamp(params.handfxTrails, 0, 1, 0.5);
  const swirl = clamp(params.handfxSwirl, 0, 1, 0.5);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const field = onBody(phantomField(handFxParticleCount(params), nuclei, [round(body?.presence ?? 0), 0], 0, key, accent, aspect, trails, swirl), body?.joints ?? null, bodyModel(params), thickness);
  return handScene(aspect, bg, {
    lights: [rimLight(accent, 140 * bright, aspect)],
    optics: { exposure: bright, bloom: 0.14 },
  }, [{ ...field, coreIntensity: 5, coreSize: 0.12 }]);
}

/** A lightning path from a to b (uv): midpoint displacement, `n` + 1 points. */
function bolt(a: [number, number], b: [number, number], n: number, rough: number, seed: number): number[] {
  const pts: Array<[number, number]> = [a, b];
  let rnd = seed >>> 0 || 1;
  const next = () => { rnd ^= rnd << 13; rnd ^= rnd >>> 17; rnd ^= rnd << 5; return ((rnd >>> 0) / 4294967296) * 2 - 1; };
  let amp = Math.hypot(b[0] - a[0], b[1] - a[1]) * rough;
  while (pts.length - 1 < n) {
    const out: Array<[number, number]> = [pts[0]];
    for (let i = 1; i < pts.length; i += 1) {
      const p = pts[i - 1];
      const q = pts[i];
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const len = Math.hypot(dx, dy) || 1;
      const off = next() * amp;
      out.push([(p[0] + q[0]) / 2 - (dy / len) * off, (p[1] + q[1]) / 2 + (dx / len) * off], q);
    }
    pts.splice(0, pts.length, ...out);
    amp *= 0.55;
  }
  return pts.flatMap(([x, y]) => [round(x), round(y)]);
}

function arcConduit(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const hands = trackHands(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const width = clamp(params.handfxTrailThickness, 1, 8, 3) / 3;
  const uv = (p: Vec3) => stageUv(aspect, p);
  // The bolts re-strike about 18 times a second; each keeps its shape between.
  const strike = Math.floor(input.time * 18);
  const lines: unknown[] = [];
  const add = (a: Vec3, b: Vec3, seed: number, strength: number, color: Rgb) => {
    const p = bolt(uv(a), uv(b), 32, 0.22, seed * 7919 + strike * 104729);
    lines.push({ p, w: round(0.0026 * width), c: mix3(color, [1, 1, 1], 0.25).map((c) => round(c * 1.6 * strength)), o: round(Math.min(1, strength)) });
    lines.push({ p, w: round(0.012 * width), c: color.map((c) => round(c * 0.5 * strength)), o: round(0.3 * Math.min(1, strength)), f: 1 });
    // A fork off the middle.
    const mid = Math.floor(p.length / 4) * 2;
    const from: [number, number] = [p[mid], p[mid + 1]];
    const len = Math.hypot(uv(b)[0] - uv(a)[0], uv(b)[1] - uv(a)[1]);
    const ang = Math.sin(seed * 12.9898 + strike * 4.1) * 3.14159;
    const to: [number, number] = [from[0] + Math.cos(ang) * len * 0.3, from[1] + Math.sin(ang) * len * 0.3];
    lines.push({ p: bolt(from, to, 16, 0.3, seed * 31 + strike * 7), w: round(0.0018 * width), c: color.map((c) => round(c * 1.2 * strength)), o: round(0.8 * Math.min(1, strength)), f: 0.6 });
  };
  const left = hands.find((h) => h.side === 'Left');
  const right = hands.find((h) => h.side === 'Right');
  if (left && right) {
    const both = left.presence * right.presence;
    TIPS.forEach((tip, k) => add(left.points[tip], right.points[tip], k + 1, both, k % 2 ? accent : key));
  }
  for (const h of hands) {
    // Thumb to each fingertip, brightest as the hand closes.
    [8, 12, 16, 20].forEach((tip, k) => add(h.points[4], h.points[tip], 20 + k + (h.side === 'Right' ? 10 : 0), h.presence * (0.35 + 0.65 * h.pinch), accent));
  }
  const { nuclei, presence } = handJoints(hands, 0.6);
  // Sparks thrown off the hands: short-lived, flung outward, glowing.
  const sparks = {
    kind: 'particleField', count: 40_960,
    start: { shape: 'ball', size: 0.3, center: [0, SURFACE_Y, 0] },
    volumeCenter: [0, SURFACE_Y, 0.2], volumeHalf: round(Math.max(1.2, aspect * 1.05)), volumeRes: 64,
    density: 0.004, extinction: 4,
    curl: [0.6, 3, 0.6, 0.5], drift: [0, 0.4, 0, 0.6],
    target: [4, 0, 1, 1], target2: [1, presence[0], 0, presence[1]],
    emit: [1, 0.25, 0.9, 0.01], emitCenter: [0, 0, 0, 0.9],
    phys: [1.2, -10, 0, 0.6],
    palette: { a: [...accent, 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0] },
    look: [1, 9 * bright, 1, 0], look2: [0.9, 0.02, 1.4, 0], look3: [0, 0, 0, 0],
    modes: { grainSize: 0.0016 },
    nuclei, seed: 11,
  };
  // Each hand lights the haze around it.
  const lights = hands.map((h) => ({
    position: [h.palm[0], h.palm[1], h.palm[2] + 0.4], target: [h.palm[0] * 1.4, h.palm[1], h.palm[2] - 4],
    color: key, intensity: round(90 * h.presence * bright * (0.7 + 0.6 * h.pinch)), angle: 0.8, innerAngle: 0.2, softness: 2, shadow: false,
  }));
  return handScene(aspect, bg, {
    lights,
    fog: { density: 0.006, anisotropy: 0.4, noise: 0.7, heightFalloff: 0.05, ambient: 0, far: 30 },
    optics: { exposure: bright, bloom: 0.3, streak: 0.12 },
  }, [
    { kind: 'creative', mode: 'lines', aspect: round(aspect), material: 'laser', glow: 3, wall: 0, lines },
    sparks,
  ]);
}

function cometSilk(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const hands = trackHands(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const linger = clamp(params.handfxTrailFade, 0.9, 0.999, 0.985);
  // Linger 0.9..0.999 as a tail of 0.4..2.4 s, at any frame rate.
  const tailSeconds = 0.4 + (linger - 0.9) / 0.099 * 2;
  const STRIDE = 4;
  const width = clamp(params.handfxTrailThickness, 1, 8, 3) / 3;
  const strokes: unknown[] = [];
  for (const side of ['Left', 'Right'] as const) {
    const h = hands.find((x) => x.side === side);
    TIPS.forEach((tip, k) => {
      const slot = (side === 'Right' ? 5 : 0) + k;
      let trail = state.trails[slot];
      const seen = !!h && h.presence > 0.05;
      if (seen) {
        // Back after being lost: a new stroke, not a slash from where it left.
        if (!state.trailLive[slot] && trail.length) trail = state.trails[slot] = [];
        const [u, v] = stageUv(aspect, h!.points[tip]);
        const sp = Math.hypot(h!.velocity[tip][0], h!.velocity[tip][1]);
        trail.push(u, v, sp, input.time);
      }
      state.trailLive[slot] = seen;
      // The tail by its age in seconds (a seek back clears it).
      while (trail.length && (input.time - trail[3] > tailSeconds || trail[3] > input.time + 1e-3)) trail.splice(0, STRIDE);
      const n = trail.length / STRIDE;
      if (n < 3) return;
      const p: number[] = [];
      for (let i = 0; i < n; i += 1) {
        const age = i / (n - 1);
        const sp = trail[i * STRIDE + 2];
        // Thin at the tail, full at the fingertip, swelling with speed.
        const pressure = Math.min(1, Math.pow(age, 1.6) * (0.45 + Math.min(0.55, sp * 0.3)));
        p.push(round(trail[i * STRIDE]), round(trail[i * STRIDE + 1]), round(pressure), round(Math.sin(i * 0.15 + k) * 0.6), round(Math.min(1, sp * 0.4)));
      }
      const c = mix3(key, accent, k / 4);
      strokes.push({ p, w: round(0.016 * width * (h?.size ?? 1)), c: c.map((x) => round(x * 2.2 * bright)) });
    });
  }
  // Dust in the air the ribbons light as they pass.
  const dust = {
    kind: 'particleField', count: 196_608,
    start: { shape: 'ball', size: round(aspect * 0.9), center: [0, SURFACE_Y, -2.2] },
    volumeCenter: [0, SURFACE_Y, -2], volumeHalf: round(Math.max(1.4, aspect * 1.1)), volumeRes: 48,
    density: 0.002, extinction: 2, curl: [0.05, 0.8, 0.05, 0.5], drift: [0, 0.02, 0, 0.6],
    palette: { a: [0.7, 0.72, 0.78, 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0] },
    look: [0.02, 3, 0.6, 0], look2: [0.35, 0.02, 1, 0], look3: [0.6, 0, 0, 0.8], modes: { grainSize: 0.0012 }, seed: 5,
  };
  const lights = hands.flatMap((h) => [8, 20].map((tip) => ({
    position: [h.points[tip][0], h.points[tip][1], h.points[tip][2] + 0.3], target: [h.points[tip][0] * 1.3, h.points[tip][1], -5],
    color: key, intensity: round(40 * h.presence * bright), angle: 1.0, innerAngle: 0.3, softness: 2, shadow: false,
  })));
  return handScene(aspect, bg, {
    lights,
    fog: { density: 0.006, anisotropy: 0.7, noise: 0.8, heightFalloff: 0.05, ambient: 0, far: 30 },
    optics: { exposure: bright, bloom: 0.22, streak: 0.05 },
  }, [{ kind: 'creative', mode: 'paint', aspect: round(aspect), material: 'neon-filament', glow: 2.5, wall: 0, strokes }, dust]);
}

function searchlights(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const hands = trackHands(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const spread = clamp(params.handfxScale, 0.3, 3, 1);
  const t = input.time;
  const beams: unknown[] = [];
  const lenses: unknown[] = [];
  for (const h of hands) {
    const side = h.side === 'Left' ? -1 : 1;
    TIPS.forEach((tip, k) => {
      const base = h.points[tip === 4 ? 2 : tip - 3];
      const p = h.points[tip];
      const fx = p[0] - base[0];
      const fy = p[1] - base[1];
      // The finger's heading in the picture, swept slowly side to side.
      const sweep = 0.32 * Math.sin(t * 0.8 + k * 0.9 + side * 1.4) + 0.1 * Math.sin(t * 2.1 + k * 2.3);
      const a = Math.atan2(fy, fx) + sweep;
      const dir: Vec3 = [Math.cos(a), Math.sin(a), -0.28];
      const color = k % 2 ? accent : key;
      beams.push({
        apex: r3(p), dir: r3(dir), throw: 14, angle: round(0.028 * spread), radius: round(0.012 * h.size),
        color: color.map(round), power: round(3.2 * h.presence * bright), breakup: 0.35, hot: 2.2, minPx: 1.2, haze: 1,
      });
      lenses.push({
        kind: 'primitive', shape: 'sphere', position: r3(p), scale: [0.018, 0.018, 0.018].map((s) => round(s * h.size)), shadow: false,
        material: { albedo: [0, 0, 0], roughness: 1, emissive: color.map((c) => round(c * 8 * h.presence * bright)) },
      });
    });
  }
  return handScene(aspect, bg, {
    beams,
    fog: { density: 0.004, anisotropy: 0.5, noise: 0.5, heightFalloff: 0.04, ambient: 0, far: 30 },
    optics: { exposure: bright, bloom: 0.12, streak: 0.06 },
  }, lenses, 16);
}

function singularity(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const hands = trackHands(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const size = clamp(params.handfxScale, 0.3, 3, 1);
  const swirl = clamp(params.handfxSwirl, 0, 1, 0.5);
  // Between the palms when both are up; over the one hand otherwise.
  const left = hands.find((h) => h.side === 'Left');
  const right = hands.find((h) => h.side === 'Right');
  let centre: Vec3 = [0, SURFACE_Y, 0];
  let outer = 0;
  let presence = 0;
  // The hand most here holds it; the second hand eases it out to between
  // the palms as it fades in (and back as it fades out), never a jump.
  const lead = left && right ? (left.presence >= right.presence ? left : right) : hands[0];
  if (lead) {
    centre = lead.palm;
    outer = 0.42 * lead.size;
    presence = lead.presence;
    const other = left && right ? (lead === left ? right : left) : null;
    if (other) {
      const both = other.presence;
      centre = mix3(centre, mix3(left!.palm, right!.palm, 0.5), both);
      outer += (Math.min(1.5, Math.max(0.3, dist3(left!.palm, right!.palm) * 0.46)) - outer) * both;
    }
  }
  outer *= size;
  const inner = outer * 0.2;
  const shown = outer > 0 ? 1 : 0;
  const hot = mix3(accent, [1, 1, 1], 0.75);
  // Born cool at the rim, white-hot as they fall in (colour by age).
  const palette = { a: [...mix3(key, hot, 0.5).map(round), 4], b: [...[0, 1, 2].map((i) => round((hot[i] - key[i]) / 2)), 0.25], c: [0.5, 0.5, 0.5, 0], d: [0.5, 0.5, 0.5, 0] };
  const disc = (count: number, axis: Vec3, r0: number, r1: number, life: [number, number], seed: number, gain: number) => ({
    kind: 'particleField', count,
    start: { shape: 'ball', size: 0.2, center: r3(centre) },
    volumeCenter: r3(centre), volumeHalf: round(Math.max(0.6, r0 * 1.4)), volumeRes: 16,
    density: 0, extinction: 0, curl: [0.04, 3, 0.4, 0.5], drift: [0, 0, 0, 0.3],
    target: [4, 26, round(0.6 + 0.9 * swirl), 3], target2: [round(2 * Math.sqrt(26) * 0.9), round(presence), 0, 0],
    emit: [1, life[0], life[1], 0.004], emitCenter: [0, 0, 0, 0],
    nuclei: [[...r3(centre), round(r0 * (presence > 0 ? 1 : 0))], [...axis, round(r1)]],
    // No hands: still there (no rebuild when they come back), just unseen.
    palette, look: [1, round(gain * bright * shown), 1, 0], look2: [0.85 * shown, 0.02, 1.1, 0], look3: [0, 0, 0, 0],
    modes: { grainSize: 0.0013 }, seed,
  });
  // The disc, almost edge on, and its lensed image: a ring bent up round the hole.
  // Both stay in the scene without hands, so a hand coming back doesn't rebuild them.
  const producers: unknown[] = [
    disc(Math.round(handFxParticleCount(params) * 0.75), [0, 0.97, 0.24], outer, inner, [3.5, 6], 17, 2.6),
    disc(131_072, [0, 0.1, 1], inner * 1.9, inner * 1.15, [1.5, 2.5], 19, 3.4),
  ];
  return handScene(aspect, bg, { optics: { exposure: bright, bloom: 0.28, streak: 0.12 } }, producers, 8);
}

function inkSmoke(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const hands = trackHands(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const amount = clamp(params.handfxScale, 0.3, 3, 1);
  const trails = clamp(params.handfxTrails, 0, 1, 0.5);
  const swirl = clamp(params.handfxSwirl, 0, 1, 0.5);
  const { nuclei, presence } = handJoints(hands, 0.8);
  const vel = (side: 'Left' | 'Right') => r3(hands.find((h) => h.side === side)?.palmVelocity ?? [0, 0, 0]);
  const field = {
    kind: 'particleField', count: handFxParticleCount(params),
    start: { shape: 'ball', size: 0.2, center: [0, SURFACE_Y - 3, 0] },
    volumeCenter: [0, SURFACE_Y, 0], volumeHalf: round(Math.max(1.3, aspect * 1.05)), volumeRes: 64,
    // Thick enough to shadow itself: the billows' tops catch the key light.
    density: round(0.022 * amount), extinction: 26, occlusion: 1,
    curl: [round(0.45 + 0.6 * swirl), 1.3, 0.3, 0.6], drift: [0, 0.12, 0, 1.6],
    target: [4, 0, 0.9, 1], target2: [0, presence[0], 0, presence[1]],
    emit: [1, round(1.8 + 4 * trails), round(3.2 + 6 * trails), 0.04], emitCenter: [0, 0, 0, 0.35],
    phys: [-0.7, -10, 0, 0.35],
    // The palms drag the ink along and every new wisp leaves with its hand.
    atoms2: [...vel('Left'), 0], layer: [...vel('Right'), 0], layer2: [0, 0, 0.7, 2.6],
    palette: { a: [...mix3(key, accent, 0.5).map(round), 4], b: [...[0, 1, 2].map((i) => round((accent[i] - key[i]) / 2)), 0.3], c: [0.5, 0.5, 0.5, 0], d: [0, 0, 0, 0] },
    look: [0, 0, 0.9, 0.15], look2: [0.45, 0.05, 1.4, 0.8], look3: [0.45, 0.5, 0, 0.35],
    modes: { grainSize: 0.0022 }, nuclei, seed: 23,
  };
  return handScene(aspect, bg, {
    lights: [
      { position: [-aspect * 1.3, SURFACE_Y + 2.2, 1.5], target: [0, SURFACE_Y, 0], color: [1, 0.96, 0.9], intensity: round(1500 * bright), angle: 0.75, innerAngle: 0.35, softness: 1.4, shadow: false },
      { position: [aspect * 1.2, SURFACE_Y - 0.4, -3], target: [0, SURFACE_Y, 0], color: accent, intensity: round(1100 * bright), angle: 0.7, innerAngle: 0.3, softness: 1.4, shadow: false },
    ],
    optics: { exposure: bright, bloom: 0.08 },
  }, [field], 5.6);
}

// ------------------------------------------------------------ body looks

/** A body's skeleton nuclei (joint xyz, radius); zero radius when no body. */
function bodyNuclei(body: { joints: Vec3[]; scale: number } | null, thickness: number, offset: Vec3 = [0, 0, 0]): number[][] {
  const nuclei: number[][] = Array.from({ length: BODY_JOINTS }, () => [0, 0, 0, 0]);
  if (body) body.joints.forEach((j, i) => { nuclei[i] = [round(j[0] + offset[0]), round(j[1] + offset[1]), round(j[2] + offset[2]), round(BODY_RADII[i] * body.scale * thickness)]; });
  return nuclei;
}

/** The music's beat (0..1, decaying); a slow steady pulse when no music plays. */
function beatPulse(input: ApparitionFxInput, params: Record<string, unknown>): number {
  const response = clamp(params.handfxAudioResponse, 0, 2, 0.65);
  if (input.audio && Number.isFinite(input.audio.beatPulse)) return Math.min(1, Math.max(0, Number(input.audio.beatPulse) * (0.4 + response)));
  const phase = (input.time * 2) % 1;
  return Math.pow(1 - phase, 4);
}

/** A palette (cosine form) that runs from `color` at birth to black at `life` seconds (colour by age). */
function ageFade(color: Rgb, life: number) {
  const half = color.map((c) => round(c * 0.5));
  return { a: [...half, 4], b: [...half, round(0.5 / life)], c: [1, 1, 1, 0], d: [0, 0, 0, 0] };
}

function waveShedding(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const body = trackBody(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const thickness = clamp(params.handfxScale, 0.3, 3, 1);
  const swirl = clamp(params.handfxSwirl, 0, 1, 0.5);
  const reach = clamp(params.handfxTrails, 0, 1, 0.5);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const presence = round(body?.presence ?? 0);
  const nuclei = bodyNuclei(body, thickness);
  const pulse = beatPulse(input, params);
  const count = handFxParticleCount(params);
  const scale = body?.scale ?? 0.3;
  const model = bodyModel(params);
  const joints = body?.joints ?? null;
  const core = onBody(phantomField(Math.round(count * 0.85), nuclei, [presence, 0], 0, key, accent, aspect, 0.15, swirl), joints, model, thickness);
  // A beat (the pulse rising) bears every waiting grain at once on the skin,
  // thrown out from the chest: the body's outline leaves as a shell of light
  // that spreads, slows and fades. Grains wait out of sight between beats.
  const fire = pulse >= 0.5 && state.lastPulse < 0.5 ? 1 : 0;
  state.lastPulse = pulse;
  const life = 0.4 + 0.7 * reach;
  const waves = onBody({
    kind: 'particleField', count: Math.round(count * 0.15),
    start: { shape: 'ball', size: 0.35, center: [0, SURFACE_Y - 40, 0] },
    volumeCenter: [0, SURFACE_Y, 0.2], volumeHalf: round(Math.max(1.2, aspect * 1.05)), volumeRes: 16,
    density: 0, extinction: 0,
    curl: [round(0.06 + 0.2 * swirl), 1.6, 0.4, 0.4], drift: [0, 0.04, 0, 0.3],
    target: [4, 0, 1.0, 0], target2: [0, presence, 0, 0],
    emit: [4, round(life * 0.8), round(life), 0.004],
    emitCenter: [fire, 0, 0, round((0.6 + 0.8 * reach) * scale * 5)],
    phys: [0, -1e3, 0, 2.2],
    palette: ageFade(mix3(accent, [1, 1, 1], 0.2), life),
    sparkTint: 1,
    look: [1, round(3 * bright), 1, 0], look2: [0.22, 0.02, 0.9, 0], look3: [0, 0, 0, 0],
    modes: { grainSize: 0.001 }, nuclei, seed: 29,
  }, joints, model, thickness);
  return handScene(aspect, bg, {
    lights: [rimLight(accent, 140 * bright, aspect)],
    optics: { exposure: bright, bloom: 0.2, streak: 0.04 },
  }, [{ ...core, coreIntensity: round(4 + 5 * pulse), coreSize: 0.12 }, waves]);
}

/** The limbs Light ribbons draws, by body joint, and each one's width. */
const RIBBON_JOINTS: Array<[number, number]> = [[16, 1], [17, 1], [14, 0.75], [15, 0.75], [8, 0.4], [9, 0.4]];

function lightRibbons(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const body = trackBody(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const linger = clamp(params.handfxTrailFade, 0.9, 0.999, 0.985);
  // A whole body draws a lot: shorter tails than Comet silk's (0.25..1.25 s).
  const tailSeconds = 0.25 + (linger - 0.9) / 0.099;
  const width = clamp(params.handfxTrailThickness, 1, 8, 3) / 3;
  const STRIDE = 4;
  const strokes: unknown[] = [];
  const vel = state.body.velocity;
  RIBBON_JOINTS.forEach(([joint, w], k) => {
    let trail = state.trails[k];
    const seen = !!body && body.presence > 0.05;
    if (seen) {
      if (!state.trailLive[k] && trail.length) trail = state.trails[k] = [];
      const [u, v] = stageUv(aspect, body!.joints[joint]);
      const sp = Math.hypot(vel[joint * 3], vel[joint * 3 + 1]);
      trail.push(u, v, sp, input.time);
    }
    state.trailLive[k] = seen;
    while (trail.length && (input.time - trail[3] > tailSeconds || trail[3] > input.time + 1e-3)) trail.splice(0, STRIDE);
    const n = trail.length / STRIDE;
    if (n < 3) return;
    const p: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const age = i / (n - 1);
      const sp = trail[i * STRIDE + 2];
      const pressure = Math.min(1, Math.pow(age, 1.3) * (0.5 + Math.min(0.5, sp * 0.25)));
      p.push(round(trail[i * STRIDE]), round(trail[i * STRIDE + 1]), round(pressure), round(Math.sin(i * 0.12 + k) * 0.6), round(Math.min(1, sp * 0.35)));
    }
    const c = mix3(key, accent, k < 2 ? 0 : k < 4 ? 0.6 : 1);
    strokes.push({ p, w: round(0.008 * width * w * Math.max(0.6, (body?.scale ?? 0.3) / 0.3)), c: c.map((x) => round(x * 2.4 * bright)) });
  });
  // The dancer itself, a faint figure of grains the ribbons leave from.
  const nuclei = bodyNuclei(body, 0.8);
  const figure = onBody(phantomField(131_072, nuclei, [round((body?.presence ?? 0) * 0.6), 0], 0, key, accent, aspect, 0.2, 0.3), body?.joints ?? null, bodyModel(params), 0.8);
  const dust = {
    kind: 'particleField', count: 196_608,
    start: { shape: 'ball', size: round(aspect * 0.9), center: [0, SURFACE_Y, -2.2] },
    volumeCenter: [0, SURFACE_Y, -2], volumeHalf: round(Math.max(1.4, aspect * 1.1)), volumeRes: 48,
    density: 0.002, extinction: 2, curl: [0.05, 0.8, 0.05, 0.5], drift: [0, 0.02, 0, 0.6],
    palette: { a: [0.7, 0.72, 0.78, 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0] },
    look: [0.02, 3, 0.6, 0], look2: [0.35, 0.02, 1, 0], look3: [0.6, 0, 0, 0.8], modes: { grainSize: 0.0012 }, seed: 5,
  };
  const lights = body ? [16, 17].map((j) => ({
    position: [body.joints[j][0], body.joints[j][1], body.joints[j][2] + 0.3], target: [body.joints[j][0] * 1.3, body.joints[j][1], -5],
    color: key, intensity: round(40 * body.presence * bright), angle: 1.0, innerAngle: 0.3, softness: 2, shadow: false,
  })) : [];
  return handScene(aspect, bg, {
    lights,
    fog: { density: 0.006, anisotropy: 0.7, noise: 0.8, heightFalloff: 0.05, ambient: 0, far: 30 },
    optics: { exposure: bright, bloom: 0.22, streak: 0.05 },
  }, [{ kind: 'creative', mode: 'paint', aspect: round(aspect), material: 'neon', color: mix3(key, accent, 0.3).map((x) => round(x * 2.4 * bright)), glow: 2.5, wall: 0, strokes }, { ...figure, coreIntensity: 0, look: [0.05, 2.5, 0.5, 0] }, dust]);
}

const ECHOES = 4;

function timeEcho(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const body = trackBody(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const thickness = clamp(params.handfxScale, 0.3, 3, 1);
  const spacing = 0.12 + 0.45 * clamp(params.handfxTrails, 0, 1, 0.5);
  const swirl = clamp(params.handfxSwirl, 0, 1, 0.5);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const history = state.history;
  // A seek back clears it.
  while (history.length && history[history.length - 1].t > input.time + 1e-3) history.pop();
  if (body) history.push({ t: input.time, joints: body.joints.map((j) => [...j] as Vec3), presence: body.presence, scale: body.scale });
  while (history.length > 2 && input.time - history[1].t > spacing * ECHOES + 0.1) history.shift();
  const at = (age: number) => {
    let best = history[history.length - 1];
    for (const h of history) if (input.time - h.t <= age) { best = h; break; }
    return best;
  };
  const count = handFxParticleCount(params);
  const producers: unknown[] = [];
  for (let k = 0; k < ECHOES; k += 1) {
    const h = body ? at(k * spacing) : null;
    const fade = 1 - k / ECHOES;
    // Each echo sits a little further back and cooler.
    const nuclei = bodyNuclei(h ? { joints: h.joints, scale: h.scale } : null, thickness * (1 - 0.1 * k), [0, 0, round(-0.3 * k)]);
    const share = k === 0 ? 0.43 : 0.19;
    const color = k === 0 ? key : mix3(accent, [0.55, 0.12, 1], (k - 1) / (ECHOES - 2));
    const field = onBody(phantomField(Math.round(count * share), nuclei, [round((h?.presence ?? 0) * (body?.presence ?? 0)), 0], 0, color, k === 0 ? accent : color, aspect, 0.1, swirl * 0.6),
      h?.joints ?? null, bodyModel(params), thickness * (1 - 0.1 * k), [0, 0, round(-0.3 * k)]);
    producers.push({
      ...field,
      seed: 7 + k * 13,
      // The echoes glow in their own hue rather than catch the light.
      look: k === 0 ? [0.05, 5, 0.9, 0] : [0.4, round(7 * fade), round(0.5 * fade), 0],
      look2: [k === 0 ? 0.55 : 0.35, 0.03, 1, 0.55],
      sparkTint: k === 0 ? 0 : 0.6,
      coreIntensity: k === 0 ? 5 : 0, coreSize: 0.12,
    });
  }
  return handScene(aspect, bg, {
    lights: [rimLight(accent, 140 * bright, aspect)],
    optics: { exposure: bright, bloom: 0.16 },
  }, producers);
}

function dustDancer(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState, aspect: number, bg: number): Scene {
  const body = trackBody(state, input, params);
  const [key, accent] = handPalette(params, input.time);
  const bright = clamp(params.handfxBrightness, 0, 2, 1);
  const thickness = clamp(params.handfxScale, 0.3, 3, 1);
  const trails = clamp(params.handfxTrails, 0, 1, 0.5);
  const swirl = clamp(params.handfxSwirl, 0, 1, 0.5);
  const nuclei = bodyNuclei(body, thickness);
  const presence = round(body?.presence ?? 0);
  // The grains settle on a floor at the dancer's feet.
  const floor = body ? Math.min(body.joints[14][1], body.joints[15][1]) - 0.25 * body.scale : SURFACE_Y - 1.2;
  state.lastFloor = Number.isFinite(state.lastFloor) ? state.lastFloor + (floor - state.lastFloor) * 0.05 : floor;
  // A loose spring: a fast limb leaves its grains behind, the wind takes them.
  const seek = 4 - 3 * trails;
  const sand = mix3([0.92, 0.6, 0.34], key, 0.12);
  const field = onBody({
    kind: 'particleField', count: handFxParticleCount(params),
    start: { shape: 'ball', size: 0.35, center: [0, SURFACE_Y, 0] },
    volumeCenter: [0, SURFACE_Y, 0], volumeHalf: round(Math.max(1.3, aspect * 1.05)), volumeRes: 64,
    density: 0.01, extinction: 22, occlusion: 1,
    curl: [round(0.45 + 0.6 * swirl), 1.7, 0.35, 0.6], drift: [0.35, 0.05, 0, 0.9],
    target: [4, round(seek), 1.05, 0], target2: [round(2 * Math.sqrt(seek) * 0.45), presence, 0.02, 0],
    emit: [1, round(2.5 + 4 * trails), round(5 + 6 * trails), 0.01], emitCenter: [0, 0, 0, 0.04],
    phys: [0.25, round(state.lastFloor), 0.05, 0.2],
    palette: { a: [...sand.map(round), 0], b: [...mix3(sand, accent, 0.5).map((c) => round(c * 0.18)), 1], c: [1, 1, 1, 0], d: [0, 0.1, 0.2, 0] },
    look: [0.015, 3, 1, 0.1], look2: [0.5, 0.04, 1, 0.75], look3: [0.45, 0.55, 0, 0.45],
    modes: { grainSize: 0.0015 }, nuclei, seed: 31,
  }, body?.joints ?? null, bodyModel(params), thickness);
  return handScene(aspect, bg, {
    lights: [
      { position: [-aspect * 1.3, SURFACE_Y + 2.2, 1.5], target: [0, SURFACE_Y, 0], color: [1, 0.93, 0.84], intensity: round(1400 * bright), angle: 0.75, innerAngle: 0.35, softness: 1.4, shadow: false },
      { position: [aspect * 1.2, SURFACE_Y - 0.2, -3], target: [0, SURFACE_Y, 0], color: accent, intensity: round(1000 * bright), angle: 0.7, innerAngle: 0.3, softness: 1.4, shadow: false },
    ],
    optics: { exposure: bright, bloom: 0.08, streak: 0 },
  }, [field], 5.6);
}

/** A HandFX look's Forge scene for this frame (`state` carries the tracking). */
export function handFxApparitionParams(params: Record<string, unknown>, input: ApparitionFxInput, state: ApparitionFxState): Scene {
  const look = String(params.handfxMode ?? 'phantom');
  const aspect = Math.max(0.2, input.width / Math.max(1, input.height));
  const bg = clamp(params.handfxBgAlpha, 0, 1, 0);
  state.lastTime = input.time;
  switch (look) {
    case 'arcs': return arcConduit(params, input, state, aspect, bg);
    case 'comet': return cometSilk(params, input, state, aspect, bg);
    case 'searchlights': return searchlights(params, input, state, aspect, bg);
    case 'singularity': return singularity(params, input, state, aspect, bg);
    case 'smoke': return inkSmoke(params, input, state, aspect, bg);
    case 'phantombody': return phantomBody(params, input, state, aspect, bg);
    case 'bodywaves': return waveShedding(params, input, state, aspect, bg);
    case 'bodyribbons': return lightRibbons(params, input, state, aspect, bg);
    case 'bodyecho': return timeEcho(params, input, state, aspect, bg);
    case 'bodydust': return dustDancer(params, input, state, aspect, bg);
    default: return phantomHands(params, input, state, aspect, bg);
  }
}

// ---------------------------------------------------------- GhostFX looks

function ghostScene(bgFill: number, camera: Record<string, unknown>, extra: Record<string, unknown>, producers: unknown[]): Scene {
  return {
    forge: {
      camera,
      ambient: { sky: [0.0008, 0.0009, 0.0012], ground: [0.0002, 0.0002, 0.0002], strips: 0.2 },
      lights: [],
      fog: { density: 0, far: 40 },
      ...extra,
      optics: {
        exposure: 1, bloom: 0.1, streak: 0.03, vignette: 0.3, taa: true, ssr: 0.6, maxCoc: 20,
        ...(extra.optics as Record<string, unknown> | undefined ?? {}),
        background: background(bgFill),
      },
      producers,
    },
  };
}

const ghostCamera = (position: Vec3, target: Vec3, focal: number, fStop: number, orbit = 0) => ({
  position, target, focalLength: focal, fStop, focusDistance: round(dist3(position, target)),
  ...(orbit ? { motion: { orbit, period: 60 } } : {}),
});

function nebula(params: Record<string, unknown>, input: ApparitionFxInput, bg: number): Scene {
  const [key, accent] = ghostPalette(params, input.time);
  const bass = clamp(input.audio?.bass, 0, 4, 0);
  const vortex = clamp(params.ghostfxVortexStrength, 0, 6, 2) / 2;
  const t = input.time;
  const c: Vec3 = [0, 1.6, 0];
  // Three hot cores circle the eye of the vortex.
  const nuclei = [0, 1, 2].map((k) => {
    const a = t * 0.21 + k * 2.094;
    return [round(c[0] + Math.cos(a) * 0.55), round(c[1] + Math.sin(a * 1.3) * 0.18), round(c[2] + Math.sin(a) * 0.55), 1];
  });
  return ghostScene(bg, ghostCamera([0.3, 3.1, 4.2], [0, 1.5, 0], 30, 4, 0.08), {
    lights: [{ position: [3, 5, -4], target: c, color: accent, intensity: 90, angle: 0.5, innerAngle: 0.2, softness: 1.6, shadow: false }],
    optics: { bloom: 0.14, exposure: 1 },
  }, [{
    kind: 'particleField', count: 655_360,
    start: { shape: 'ring', size: 1.25, center: c, jitter: 0.22 },
    volumeCenter: c, volumeHalf: 1.8, volumeRes: 80,
    density: 0.012, extinction: 12, occlusion: 1,
    curl: [round(0.22 + 0.1 * vortex), 1.6, 0.12, 0.55], drift: [0, 0, 0, 1.1],
    swirl: [0, 1, 0, round(0.9 * vortex)], swirlCenter: [...c, 0.05],
    target: [1, 0.12, 0, 0], target2: [0.4, 0, 0, 0],
    palette: { a: [...accent.map((x) => round(0.5 + 0.45 * x)), 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0] },
    look: [0.03, 5, 0.85, 0], look2: [0.5, 0.035, 1, 0.55], look3: [0.2, 0.3, 0, 0.4],
    modes: { grainSize: 0.0015 },
    cores: 3, coreIntensity: round(4 + 6 * Math.min(1.5, bass)), coreColor: key, coreSize: 0.1,
    nuclei, seed: 21,
  }]);
}

function orbs3d(params: Record<string, unknown>, input: ApparitionFxInput, bg: number): Scene {
  const [key, accent] = ghostPalette(params, input.time);
  const flow = clamp(params.ghostfxSpheresFlow, 0.2, 3, 1);
  const size = clamp(params.ghostfxSpheresSize, 0.4, 2.2, 1);
  const c: Vec3 = [0, 1.5, 0];
  return ghostScene(bg, ghostCamera([0.8, 1.7, 5.6], [0, 1.45, 0], 35, 3.2, 0.05), {
    ambient: { sky: [0.002, 0.0022, 0.003], ground: [0.0006, 0.0006, 0.0006], strips: 0.8 },
    lights: [
      { position: [-2.5, 6, 1.5], target: c, color: [1, 0.95, 0.9], intensity: 1800, angle: 0.4, innerAngle: 0.2, softness: 1.4, shadow: true },
      { position: [3, 4, -4], target: c, color: key, intensity: 1500, angle: 0.18, innerAngle: 0.06, softness: 0.8, shadow: false },
      { position: [-3.5, 3.5, -4], target: c, color: accent, intensity: 1500, angle: 0.18, innerAngle: 0.06, softness: 0.8, shadow: false },
    ],
    fog: { density: 0.02, anisotropy: 0.6, noise: 0.8, heightFalloff: 0.15, ambient: 0, far: 30 },
    // Screen-space reflections cost a third of the frame here; the glass
    // already mirrors the room.
    optics: { bloom: 0.08, ssr: 0, maxCoc: 24 },
  }, [{
    kind: 'primitive', shape: 'plane', position: [0, 0, 0], scale: [40, 1, 40], material: { albedo: [0.02, 0.02, 0.022], roughness: 0.12, clearcoat: 1 },
  }, {
    kind: 'particleField', count: 800,
    start: { shape: 'ball', size: 2.4, center: c },
    modes: { spheres: 1, grains: false, sphereSize: [round(0.035 * size), round(0.12 * size)] },
    volumeCenter: c, volumeHalf: 2.4, volumeRes: 32, density: 0.0, cell: 0.25,
    curl: [round(0.25 * flow), 0.7, round(0.08 * flow), 0.4], drift: [0, 0, 0, 0.8],
    swirl: [0, 1, 0, round(0.25 * flow)], swirlCenter: [...c, 0.1],
    target: [1, 0.15, 0, 0], target2: [0.5, 0.05, 0.05, 0],
    phys: [0, 0.05, 0.4, 0.1],
    palette: { a: [...mix3(key, [1, 1, 1], 0.6).map(round), 0], b: [...accent.map((x) => round(x * 0.35)), 0], c: [1, 1, 1, 0], d: [0, 0.2, 0.4, 0] },
    sphere: [0, 0.03, 1, 2], sphere2: [1.48, 0.6, 0, 2], traceDistance: 5,
    seed: 41,
  }]);
}

function aurora3d(params: Record<string, unknown>, input: ApparitionFxInput, bg: number): Scene {
  const [key, accent] = ghostPalette(params, input.time);
  const width = clamp(params.ghostfxRibbonWidth, 0.02, 0.3, 0.1) / 0.1;
  const bass = clamp(input.audio?.bass, 0, 4, 0);
  const energy = clamp(input.audio?.energy, 0, 4, 0);
  const t = input.time;
  // Two curtains, each a folding line high in the sky; the music deepens the folds
  // and lifts the rays.
  const nuclei: number[][] = [];
  const curtain = (z0: number, y0: number, phase: number, n: number, scale: number) => {
    for (let i = 0; i < n; i += 1) {
      const u = i / (n - 1);
      const x0 = (u - 0.5) * 16;
      const fold = (1.1 + 0.7 * energy) * Math.sin(u * 5.2 + t * 0.21 + phase) + 0.45 * Math.sin(u * 13 - t * 0.37 + phase * 2);
      const x = x0 + 0.6 * Math.sin(u * 9 + t * 0.29 + phase);
      const height = (2.3 + 0.9 * Math.sin(u * 7 + t * 0.17 + phase) + 0.8 * bass) * scale;
      nuclei.push([round(x), round(y0 + 0.25 * Math.sin(u * 4 + t * 0.13)), round(z0 + fold), round(Math.max(0.3, height))]);
    }
    nuclei.push([0, 0, 0, -1]);
  };
  curtain(-7, 3.1, 0, 26, 1);
  curtain(-10.5, 3.6, 2.1, 20, 0.8);
  const high = mix3(accent, [0.1, 1, 0.45], 0.5);
  const low = mix3(key, [0.75, 0.25, 1], 0.5);
  return ghostScene(bg, ghostCamera([0, 0.55, 7], [0, 3.6, -6], 22, 11, 0), {
    ambient: { sky: [0.0004, 0.0005, 0.001], ground: [0, 0, 0], strips: 0 },
    optics: { bloom: 0.22, exposure: 1, mirrorFloor: 'water', mirrorLow: 0, mirrorWaves: 0.6, ssr: 1, streak: 0 },
  }, [{
    kind: 'particleField', count: 524_288,
    start: { shape: 'ball', size: 4, center: [0, 4.5, -8] },
    volumeCenter: [0, 4.5, -8], volumeHalf: 8, volumeRes: 16, density: 0, extinction: 0,
    curl: [0.12, 0.6, 0.2, 0.5], drift: [0.05, 0.03, 0, 0.5],
    // Hung from the lines in vertical rays; a strong spring folds them with the line.
    target: [4, 6, round(width), 2], target2: [round(2 * Math.sqrt(6) * 0.8), 1, 0, 0],
    atoms: [nuclei.length, 0, 0, 0.03],
    nuclei,
    // Green at the lower edge to violet at the top (colour by height).
    palette: { a: [...mix3(low, high, 0.5).map(round), 2], b: [...[0, 1, 2].map((i) => round((high[i] - low[i]) / 2)), 0.33], c: [0.5, 0.5, 0.5, -1.05], d: [0.5, 0.5, 0.5, 0] },
    look: [1, round(1.6 + 1.2 * bass), 1, 0], look2: [0.3, 0.02, 1.1, 0], look3: [0, 0, 0, 0.5],
    modes: { grainSize: 0.0034 }, seed: 31,
  }, {
    kind: 'particleField', count: 20_000,
    start: { shape: 'shell', size: 30, center: [0, 1.6, 0] },
    volumeCenter: [0, 1.6, 0], volumeHalf: 32, volumeRes: 16, density: 0, curl: [0, 1, 0, 0], drift: [0, 0, 0, 0],
    palette: { a: [0.9, 0.92, 1, 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0] },
    look: [1, 1.1, 1, 0], look2: [0.8, 0.02, 1, 0], modes: { grainSize: 0.008 }, seed: 2,
  }]);
}

function quicksilver(params: Record<string, unknown>, input: ApparitionFxInput, bg: number): Scene {
  const [key, accent] = ghostPalette(params, input.time);
  const swirl = clamp(params.ghostfxLiquidVorticity, 0, 3, 1.3);
  const c: Vec3 = [0, 0.9, 0];
  return ghostScene(bg, ghostCamera([2.6, 1.5, 3.6], [0, 0.55, 0], 32, 5, 0.03), {
    ambient: { sky: [0.0006, 0.0006, 0.0008], ground: [0.0002, 0.0002, 0.0002], strips: 1.4 },
    lights: [
      { position: [-1.5, 6, 2.5], target: c, color: [1, 0.95, 0.9], intensity: 2200, angle: 0.5, innerAngle: 0.25, softness: 1.4, shadow: true },
      { position: [-2.5, 2.5, -5], target: c, color: key, intensity: 900, angle: 0.45, innerAngle: 0.2, softness: 1.2, shadow: false },
      { position: [4, 1.5, -2.5], target: c, color: accent, intensity: 700, angle: 0.4, innerAngle: 0.2, softness: 1.2, shadow: false },
    ],
    optics: { bloom: 0.06, ssr: 1, maxCoc: 24 },
  }, [{
    kind: 'primitive', shape: 'plane', position: [0, 0, 0], scale: [40, 1, 40], material: { albedo: [0.015, 0.015, 0.017], roughness: 0.06, clearcoat: 1, metallic: 0.2 },
  }, {
    // Liquid metal: blobs that pool on the floor, pull together, split and
    // splash up on the beat.
    kind: 'goo', finish: 'chrome', roughness: 0.03, count: 36,
    sizeMin: 0.07, sizeMax: 0.3, center: c, spread: 0.85,
    flow: round(0.6 + 0.3 * swirl), flowScale: 1.1, speed: 0.9, cohesion: 0.9, merge: 0.14, stretch: 0.55, wobble: 0.45,
    gravity: [0, -2.2, 0], drag: 1.2, floor: 0, splash: 5, react: 1.5,
    swirl: round(0.4 * swirl), motion: 'cloud', colorA: [0.92, 0.93, 0.96], colorB: [0.85, 0.88, 0.95], seed: 51,
  }]);
}

function sun(params: Record<string, unknown>, input: ApparitionFxInput, bg: number): Scene {
  const [key, accent] = ghostPalette(params, input.time);
  const bass = clamp(input.audio?.bass, 0, 4, 0);
  const t = input.time;
  const c: Vec3 = [0, 1.6, 0];
  const R = 0.85;
  // The photosphere: hot plasma held on a sphere, churned into granules by the
  // flow; faster cells burn brighter (colour by speed).
  const deep = mix3(key, [1, 0.28, 0.03], 0.8);
  const white = mix3(accent, [1, 0.85, 0.55], 0.8);
  const surface = {
    kind: 'particleField', count: 393_216,
    start: { shape: 'shell', size: R, center: c, jitter: 0.004 },
    volumeCenter: c, volumeHalf: 1.6, volumeRes: 16, density: 0, extinction: 0,
    curl: [0.16, 7, 0.35, 0.6], drift: [0, 0, 0, 1.4],
    target: [1, 7, 0, 0], target2: [3.6, 0.03, 0, 0],
    palette: { a: [...mix3(deep, white, 0.5).map(round), 1], b: [...[0, 1, 2].map((i) => round((white[i] - deep[i]) / 2)), 2.6], c: [0.5, 0.5, 0.5, 0], d: [0.5, 0.5, 0.5, 0] },
    look: [1, round(1.15 + 0.35 * Math.min(1.5, bass)), 1, 0], look2: [0.9, 0.02, 1.35, 0], look3: [0, 0, 0, 0.6],
    modes: { grainSize: 0.0032 }, seed: 71,
  };
  // Prominences: loops of plasma arching off the limb, each a line the gas runs along.
  const nuclei: number[][] = [];
  for (let k = 0; k < 5; k += 1) {
    const a0 = k * 1.3 + 0.6 + t * 0.03;
    const span = 0.35 + 0.15 * Math.sin(k * 2.1);
    const lift = (0.28 + 0.12 * Math.sin(t * 0.4 + k * 1.7)) * (1 + 0.35 * Math.min(1.5, bass));
    const tilt = Math.sin(k * 1.9) * 0.6;
    for (let i = 0; i <= 7; i += 1) {
      const u = i / 7;
      const a = a0 + (u - 0.5) * span;
      const r = R * 1.01 + lift * Math.sin(Math.PI * u);
      nuclei.push([round(c[0] + Math.cos(a) * r), round(c[1] + Math.sin(a) * r * Math.cos(tilt)), round(c[2] + Math.sin(a) * r * Math.sin(tilt)), 0]);
    }
    nuclei.push([0, 0, 0, -1]);
  }
  const prominences = {
    kind: 'particleField', count: 131_072,
    start: { shape: 'shell', size: R, center: c },
    volumeCenter: c, volumeHalf: 1.8, volumeRes: 16, density: 0, extinction: 0,
    curl: [0.08, 5, 0.5, 0.5], drift: [0, 0, 0, 0.6],
    target: [4, 10, 1, 2], target2: [round(2 * Math.sqrt(10) * 0.7), 1, 0, 0],
    atoms: [nuclei.length, 0, 0, 0.018], nuclei,
    emit: [1, 0.6, 1.6, 0.005], emitCenter: [0, 0, 0, 0.15],
    palette: { a: [...mix3(deep, [1, 0.45, 0.12], 0.5).map(round), 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0] },
    look: [1, 1.1, 1, 0], look2: [0.6, 0.02, 1.2, 0], modes: { grainSize: 0.0018 }, seed: 72,
  };
  // The corona: a thin halo of slow grains streaming out from the limb.
  const corona = {
    kind: 'particleField', count: 196_608,
    start: { shape: 'shell', size: R * 1.05, center: c, jitter: 0.25 },
    volumeCenter: c, volumeHalf: 2.4, volumeRes: 16, density: 0, extinction: 0,
    curl: [0.05, 1.5, 0.2, 0.5], drift: [0, 0, 0, 0.4],
    emit: [2, 3, 7, R * 1.02], emitCenter: [...c, 0.12],
    palette: { a: [...mix3(white, [1, 1, 1], 0.4).map(round), 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0] },
    look: [1, 0.55, 1, 0], look2: [0.25, 0.02, 1, 0], modes: { grainSize: 0.0016 }, seed: 73,
  };
  return ghostScene(bg, ghostCamera([0, 1.75, 5.4], c, 40, 8, 0.02), {
    ambient: { sky: [0, 0, 0], ground: [0, 0, 0], strips: 0 },
    // Exposure held down: the surface reads as texture, not a white disc.
    optics: { bloom: 0.14, streak: 0, exposure: 0.62, ssr: 0, vignette: 0.35 },
  }, [surface, prominences, corona]);
}

function prism(params: Record<string, unknown>, input: ApparitionFxInput, bg: number): Scene {
  const [key, accent] = ghostPalette(params, input.time);
  const motion = clamp(params.ghostfxVoyageMotion, 0, 2, 0.6);
  const bass = clamp(input.audio?.bass, 0, 4, 0);
  const pulse = clamp(input.audio?.beatPulse, 0, 1, 0);
  const t = input.time * (0.4 + motion);
  // A vault of light: four heads on the floor throw fans of laser lines that
  // meet overhead as ribs; the fans breathe with the music and turn slowly.
  const beams: unknown[] = [];
  const heads: Vec3[] = [[-3.2, 0.05, -2.5], [3.2, 0.05, -2.5], [-3.2, 0.05, -6.5], [3.2, 0.05, -6.5]];
  heads.forEach((h, k) => {
    const side = h[0] < 0 ? 1 : -1;
    for (let j = 0; j < 12; j += 1) {
      const u = j / 11;
      const yaw = (u - 0.5) * (0.9 + 0.35 * Math.sin(t * 0.7 + k)) + 0.25 * Math.sin(t * 0.33 + k * 1.7);
      const pitch = 0.55 + 0.25 * u + 0.12 * Math.sin(t * 0.9 + j * 0.4 + k);
      const dir: Vec3 = [side * Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw)];
      const color = mix3(key, accent, (j + k * 3) % 4 / 3);
      beams.push({
        apex: h, dir: r3(dir), throw: 16, angle: 0.0012, radius: 0.004, color: color.map(round),
        power: round((2.2 + 3 * Math.min(1.5, bass) + 4 * pulse) * (0.6 + 0.4 * Math.sin(u * 9 + t * 2 + k))), breakup: 0.25, hot: 3, minPx: 1, haze: 1,
      });
    }
  });
  return ghostScene(bg, ghostCamera([0, 1.3, 6.5], [0, 2.6, -4.5], 22, 11, 0.02), {
    beams,
    ambient: { sky: [0.0003, 0.0003, 0.0005], ground: [0, 0, 0], strips: 0 },
    fog: { density: 0.03, anisotropy: 0.6, noise: 0.85, heightFalloff: 0.1, ambient: 0, far: 40 },
    optics: { bloom: 0.2, streak: 0.12, mirrorFloor: 'mirror', mirrorLow: 0, ssr: 1 },
  }, [{
    kind: 'primitive', shape: 'plane', position: [0, 0, 0], scale: [40, 1, 40], material: { albedo: [0.01, 0.01, 0.012], roughness: 0.05, clearcoat: 1 },
  }]);
}

/** A GhostFX Apparition scene's Forge scene for this frame. */
export function ghostFxApparitionParams(params: Record<string, unknown>, input: ApparitionFxInput): Scene {
  const scene = String(params.ghostfxScenePreset ?? 'nebula').trim().toLowerCase();
  const bg = clamp(params.ghostfxBgAlpha, 0, 1, 1);
  switch (scene) {
    case 'aurora3d': return aurora3d(params, input, bg);
    case 'orbs3d': return orbs3d(params, input, bg);
    case 'quicksilver': return quicksilver(params, input, bg);
    case 'prism': return prism(params, input, bg);
    case 'sun': return sun(params, input, bg);
    default: return nebula(params, input, bg);
  }
}
