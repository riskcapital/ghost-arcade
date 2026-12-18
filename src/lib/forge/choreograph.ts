/**
 * Choreograph: a Specter danced by a recorded dancer loop (dancer/). The
 * dancer is made of particles held to its moving limbs; ribbons of light
 * stream off what moves fastest, and on each beat the body sheds its
 * outline as a shell of light. Chrome or glass beads ride the skin, haze
 * catches the rim light, and the lens has real depth of field.
 *
 * The dancer stands on the HandFX stage (motion.ts `placePose`): its
 * position and size are shares of the frame, so it lands where the layer
 * says at any output aspect. The scene is built every frame (the skeleton
 * moves), like the HandFX looks; nothing that sizes the fields' buffers
 * follows the music or the dancer.
 */
import type { GpuShaderDef, GpuShaderLook, ParamControl } from '../renderer/gpuShaderTypes';
import type { GhostGpuQualityTier } from '../renderer/gpuCaps';
import { deriveDefaults } from '../renderer/gpuShaderTypes';
import { audioMotionPayload, type AudioMotion } from '../audio/audioMotion';
import { APPARITION_CATEGORY } from './apparition';
import { CHOREO_IDS } from './choreographIds';
import { DANCER_BARS_OPTIONS, DANCER_OPTIONS, DANCER_TEMPO_OPTIONS, dancerBody, dancerNuclei, dancerSpec, shedGate } from '../dancer/dancerField';
import { DEFAULT_DANCER } from '../dancer/catalog';
import { BODY_OPTIONS, onBody, resolveBodyModel } from '../dancer/bodies';
import { STAGE_H, STAGE_Y } from '../dancer/motion';

type RGB = [number, number, number];
type Params = Record<string, unknown>;

const dial = (group: string, key: string, label: string, min: number, max: number, value: number, step = 0.01, resets = false): ParamControl =>
  ({ group, key, label, kind: 'slider', min, max, default: value, step, resets });
const menu = (group: string, key: string, label: string, pairs: Array<[string, string]>, value: string, resets = false): ParamControl =>
  ({ group, key, label, kind: 'select', options: pairs.map(([v, l]) => ({ value: v, label: l })), default: value, resets });
const tint = (group: string, key: string, label: string, value: RGB): ParamControl => ({ group, key, label, kind: 'color', default: value });
const flag = (group: string, key: string, label: string, value: boolean): ParamControl => ({ group, key, label, kind: 'toggle', default: value });

const controls: ParamControl[] = [
  menu('Dancer', 'dancer', 'Dancer', DANCER_OPTIONS, DEFAULT_DANCER),
  menu('Dancer', 'dancerBody', 'Body', BODY_OPTIONS, 'auto'),
  menu('Dancer', 'dancerTempo', 'Tempo', DANCER_TEMPO_OPTIONS, 'beat'),
  { ...menu('Dancer', 'dancerBars', 'Loop length', DANCER_BARS_OPTIONS, '0'), showWhen: { dancerTempo: 'beat' } },
  { ...dial('Dancer', 'dancerSpeed', 'Speed', 0.1, 3, 1), showWhen: { dancerTempo: 'free' } },
  dial('Dancer', 'dancerSize', 'Size', 0.3, 1.4, 0.82),
  dial('Dancer', 'dancerX', 'Position X', -1, 1, 0),
  dial('Dancer', 'dancerY', 'Position Y', -1, 1, 0),
  dial('Dancer', 'dancerFacing', 'Facing (°)', -180, 180, 0, 1),
  flag('Dancer', 'dancerMirror', 'Mirror', false),
  dial('Body', 'thickness', 'Thickness', 0.3, 2.5, 1),
  dial('Body', 'hold', 'Hold', 2, 20, 11),
  dial('Body', 'flow', 'Turbulence', 0, 1.5, 0.22),
  dial('Body', 'grain', 'Grain size (mm)', 0.6, 4, 1.4, 0.1),
  dial('Body', 'opacity', 'Grain opacity', 0.1, 1, 0.45),
  dial('Body', 'beads', 'Beads', 0, 0.03, 0.004, 0.0005),
  menu('Body', 'beadFinish', 'Bead finish', [['0', 'Pearl metal'], ['1', 'Mirror'], ['2', 'Glass']], '0'),
  dial('Body', 'braid', 'Braided light', 0, 0.12, 0, 0.002),
  dial('Body', 'sparks', 'Sparks', 0, 0.12, 0.012, 0.002),
  dial('Ribbons', 'ribbons', 'Ribbons', 0, 0.4, 0.16, 0.01, true),
  dial('Ribbons', 'ribbonLength', 'Length', 0, 1, 0.5),
  dial('Ribbons', 'ribbonGlow', 'Glow', 0, 12, 3.5, 0.1),
  dial('Shed', 'shed', 'Shed', 0, 0.4, 0.14, 0.01, true),
  menu('Shed', 'shedBeats', 'Every', [['1', 'Beat'], ['2', 'Two beats'], ['4', 'Bar']], '1'),
  dial('Shed', 'shedReach', 'Reach', 0, 1, 0.5),
  dial('Shed', 'shedGlow', 'Glow', 0, 12, 3, 0.1),
  dial('Music', 'impact', 'Hit force', 0, 1, 0.15),
  tint('Color', 'ink', 'Shadows', [18, 32, 120]),
  tint('Color', 'accent', 'Midtone', [120, 196, 255]),
  tint('Color', 'peak', 'Highlights', [255, 236, 220]),
  tint('Color', 'shedColor', 'Shed and ribbons', [255, 70, 170]),
  menu('Color', 'driver', 'Color by', [['1', 'Speed'], ['2', 'Height'], ['0', 'Each particle'], ['4', 'Age']], '1'),
  dial('Color', 'bands', 'Palette scale', 0, 4, 1.1),
  dial('Color', 'brightness', 'Brightness', 0, 2, 1),
  dial('Lighting', 'key', 'Key power', 0, 3, 1),
  dial('Lighting', 'rim', 'Rim power', 0, 3, 1),
  tint('Lighting', 'rimColor', 'Rim color', [150, 180, 255]),
  dial('Lighting', 'heart', 'Inner glow', 0, 12, 1.2, 0.1),
  dial('Lighting', 'haze', 'Haze', 0, 0.012, 0.0025, 0.0005),
  dial('Camera', 'lens', 'Lens (mm)', 24, 110, 50, 1),
  dial('Camera', 'orbit', 'Orbit (°)', -60, 60, 0, 1),
  dial('Camera', 'elevation', 'Elevation', -1, 1, 0.05),
  dial('Camera', 'iris', 'Aperture', 0.8, 16, 4, 0.1),
  dial('Camera', 'focus', 'Focus offset (m)', -2, 2, 0),
  dial('Optics', 'bloom', 'Bloom', 0, 0.45, 0.1, 0.001),
  dial('Optics', 'streak', 'Streak', 0, 0.15, 0.02, 0.001),
  dial('Optics', 'exposure', 'Exposure', 0.1, 3, 1),
  tint('Background', 'background', 'Backdrop', [3, 3, 7]),
  dial('Background', 'fill', 'Background fill', 0, 1, 1),
  dial('Particles', 'count', 'Particle count', 100000, 2000000, 700000, 10000, true),
  menu('Particles', 'budget', 'Particle budget', [['auto', 'Adaptive'], ['live', 'Live'], ['full', 'Full']], 'auto', true),
];

const looks: GpuShaderLook[] = [
  {
    id: 'ember',
    label: 'Ember krump',
    params: {
      dancer: 'aist-krump', ink: [70, 8, 4], accent: [255, 92, 18], peak: [255, 222, 150], shedColor: [255, 150, 40],
      rimColor: [255, 120, 60], beads: 0.004, haze: 0.0035, rim: 0.8, sparks: 0.03, heart: 2.5, flow: 0.35, shedReach: 0.7,
    },
  },
  {
    id: 'glass',
    label: 'Glass ballet',
    params: {
      dancer: 'aist-balletjazz', ink: [40, 36, 90], accent: [196, 186, 255], peak: [245, 250, 255], shedColor: [150, 220, 255],
      rimColor: [200, 190, 255], beadFinish: '2', beads: 0.01, sparks: 0.015, flow: 0.12, ribbons: 0.12, ribbonLength: 0.28,
      ribbonGlow: 2.5, shed: 0.08, shedBeats: '4', iris: 2.8, lens: 65, haze: 0.0015, rim: 0.8,
    },
  },
  {
    id: 'neon',
    label: 'Neon waacking',
    params: {
      dancer: 'aist-waack', ink: [60, 0, 120], accent: [255, 30, 170], peak: [80, 255, 240], shedColor: [40, 230, 255],
      rimColor: [255, 40, 200], beads: 0.003, braid: 0.01, sparks: 0.03, ribbonGlow: 5, shedGlow: 5, bloom: 0.14, rim: 0.6, haze: 0.0018, driver: '2', bands: 0.7,
    },
  },
];

const values0: Params = {};
const paramSchema = controls.map((c) => ('default' in c ? ({ ...c, default: values0[c.key] ?? c.default } as ParamControl) : c));

export const choreographDefs: GpuShaderDef[] = [{
  id: CHOREO_IDS[0],
  label: 'Choreograph',
  description: 'A dancer made of hundreds of thousands of particles: chrome beads on the skin, braided light, ribbons streaming off every move, and its outline shed as light on the beat.',
  category: APPARITION_CATEGORY,
  paramSchema,
  defaultParams: deriveDefaults(paramSchema),
  looks,
  nativeOnly: true,
  needsSource: false,
  create: () => {
    throw new Error('Choreograph requires native Apparition');
  },
}];

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mix = (a: number[], b: number[], t: number) => a.map((x, j) => x + (b[j] - x) * t);
const linear = (c: number[]) => c.map((v) => (v / 255) ** 2.2);
const round = (v: number) => Math.round(v * 10000) / 10000;
const bytes = (v: unknown, fallback: number[]) => fallback.map((x, i) => (Array.isArray(v) && Number.isFinite(Number(v[i])) ? clamp(Number(v[i]), 0, 255) : x));

/** The layer's settings, every one checked against its control. */
function settings(values: Params | null | undefined): Record<string, any> {
  const def = choreographDefs[0];
  const p: Record<string, any> = {};
  for (const c of def.paramSchema) {
    const v = values?.[c.key] ?? def.defaultParams[c.key];
    if (c.kind === 'slider') p[c.key] = Number.isFinite(Number(v)) ? clamp(Number(v), c.min, c.max) : c.default;
    else if (c.kind === 'select') p[c.key] = c.options.some((o) => o.value === v) ? v : c.default;
    else if (c.kind === 'color') p[c.key] = bytes(v, c.default);
    else if (c.kind === 'toggle') p[c.key] = typeof v === 'boolean' ? v : c.default;
  }
  return p;
}

/** Cosine palette through three colours at t = 0, ½ and 1 (particleReel.ts `palette`). */
function palette(first: number[], middle: number[], last: number[], driver: number, scale: number, hue = 0) {
  const a = mix(first, last, 0.5);
  const x = first.map((v, i) => v - a[i]);
  const y = middle.map((v, i) => a[i] - v);
  return {
    a: [...a.map(round), driver],
    b: [...x.map((v, i) => round(Math.hypot(v, y[i]))), scale],
    c: [0.5, 0.5, 0.5, 0],
    d: [...x.map((v, i) => round(Math.atan2(y[i], v) / (2 * Math.PI))), hue],
  };
}

/** A palette that runs from `color` at birth to black at `life` seconds (colour by age). */
function ageFade(color: number[], life: number) {
  const half = color.map((c) => round(c * 0.5));
  return { a: [...half, 4], b: [...half, round(0.5 / life)], c: [1, 1, 1, 0], d: [0, 0, 0, 0] };
}

/** The particle counts the Choreograph fields run at this quality. */
export function choreographCount(p: Record<string, any>, tier: GhostGpuQualityTier): number {
  const low = p.budget === 'live' || (p.budget === 'auto' && tier === 'low');
  const cap = p.budget === 'full' ? 2e6 : low ? 180_000 : { balanced: 520_000, high: 900_000, ultra: 1_500_000, low: 180_000 }[tier];
  return Math.round(Math.min(cap, p.count));
}

export type ChoreographFrame = {
  /** Seconds on the show clock. */
  time: number;
  /** The output's aspect (the stage frames to it). */
  aspect: number;
  /** Keys the shed state (the layer). */
  key: string;
};

/** The Choreograph scene for this frame. */
export function choreographParams(
  values: Params | null | undefined,
  music: AudioMotion | null,
  tier: GhostGpuQualityTier,
  frame: ChoreographFrame,
) {
  const p = settings(values);
  const aspect = Math.max(0.2, frame.aspect);
  const low = p.budget === 'live' || (p.budget === 'auto' && tier === 'low');
  const total = choreographCount(p, tier);
  const spec = dancerSpec({
    dancer: p.dancer, motion: values?.dancerMotion, tempo: p.dancerTempo, bars: Number(p.dancerBars), speed: p.dancerSpeed,
    x: p.dancerX, y: p.dancerY, size: p.dancerSize, facing: p.dancerFacing, mirror: p.dancerMirror,
  }, 'stage');
  const body = dancerBody(spec, frame.time, aspect);
  const model = resolveBodyModel(p.dancerBody, p.dancer === 'imported' ? undefined : p.dancer);
  const presence = body ? 1 : 0;
  const swell = music?.swell ?? 0;
  const hit = clamp(music?.pulse ?? 0);
  const glide = music?.glide ?? 0;
  const light = swell * 0.7 + hit * 0.5;
  const ink = linear(p.ink), accent = linear(p.accent), peak = linear(p.peak), shed = linear(p.shedColor), rim = linear(p.rimColor);
  const centre = body ? body.joints[5] : [spec.x * aspect, STAGE_Y, 0];
  const chest = body ? body.joints[0] : centre;
  const scale = body?.scale ?? 0.3;
  // A hit pushes the grains off the body (a small kick keeps the figure).
  const motion = music ? { audioMotion: audioMotionPayload({ ...music, pulse: hit * p.impact }) } : {};
  const volumeHalf = round(Math.max(1.3, aspect * 1.05) * Math.max(0.7, p.dancerSize));
  const volumeCenter = [round(centre[0]), STAGE_Y, 0.1];

  // The body: every particle held to one limb, born again on it.
  const ribbonShare = p.ribbons, shedShare = p.shed;
  const bodyCount = Math.round(total * Math.max(0.3, 1 - ribbonShare - shedShare));
  const nuclei = dancerNuclei(body, p.thickness);
  const hold = p.hold;
  const bodyField = {
    kind: 'particleField',
    count: bodyCount,
    seed: 41,
    ...motion,
    start: { shape: 'ball', size: 0.35, center: [round(centre[0]), STAGE_Y, 0] },
    volumeCenter,
    volumeHalf,
    volumeRes: low ? 32 : 64,
    density: 0.012,
    extinction: 11,
    occlusion: 0.9,
    curl: [round(0.05 + 0.4 * p.flow), 2.4, 0.3, 0.5],
    drift: [0, 0.1, 0, 0.9],
    target: [4, round(hold), 1, 0],
    target2: [round(2 * Math.sqrt(hold) * 0.75), presence, 0.04, 0],
    emit: [1, 1.8, 3.8, 0.012],
    emitCenter: [0, 0, 0, 0.04],
    shockOrigin: chest.map(round),
    modes: {
      grains: true,
      grainSize: round(p.grain / 1000),
      spheres: low ? Math.min(p.beads, 0.002) : p.beads,
      sphereSize: [0.004, 0.011],
      links: low ? 0 : p.braid,
      linkSize: 0.0016,
    },
    sphere: [1, 0.05, 0.6, Number(p.beadFinish)],
    // Pearl beads glow in the palette; mirror and glass ones take the lights.
    sphere2: [1.48, 0.5, Number(p.beadFinish) === 0 ? 1.6 : 0.3, low ? 0 : 3],
    traceDistance: 4,
    conn: [round(0.05 * Math.max(0.6, p.dancerSize)), low ? 1 : 2, 0.8, round(1.0 * (1 + light))],
    cell: round(0.05 * Math.max(0.6, p.dancerSize)),
    palette: palette(ink, accent, peak, Number(p.driver), p.bands, glide * 0.5),
    look: [p.sparks, round(6 * (1 + light * 0.6)), p.brightness, 0.08],
    look2: [p.opacity, 0.03, 1, 0.6],
    look3: [0.3, 0.55, 0.15, 0.3],
    cores: 1,
    coreIntensity: round(p.heart * (0.7 + 0.6 * swell) * presence),
    coreColor: mix(accent, peak, 0.6).map(round),
    coreSize: round(0.1 * Math.max(0.6, p.dancerSize)),
    nuclei,
  };

  const producers: unknown[] = [bodyField];

  // Ribbons: grains on a loose spring, so what moves fastest streams behind
  // the dancer as light that fades along its life.
  if (ribbonShare > 0) {
    // Born on the limb, then let go: a trail of where the body has just been.
    const life = 0.6 + 1.4 * p.ribbonLength;
    const seek = 0.8 - 0.7 * p.ribbonLength;
    producers.push({
      kind: 'particleField',
      count: Math.round(total * ribbonShare),
      seed: 43,
      start: { shape: 'ball', size: 0.35, center: [round(centre[0]), STAGE_Y, 0] },
      volumeCenter, volumeHalf, volumeRes: 16,
      density: 0, extinction: 0,
      curl: [round(0.04 + 0.2 * p.flow), 1.8, 0.4, 0.4],
      drift: [0, 0.03, 0, 0.6],
      target: [4, round(seek), round(p.thickness * 0.9), 0],
      target2: [round(Math.sqrt(seek) * 0.6), presence, 0, 0],
      emit: [1, round(life * 0.6), round(life), 0.004],
      emitCenter: [0, 0, 0, 0.02],
      phys: [0, -1e3, 0, 0.6],
      palette: ageFade(mix(shed, peak, 0.25), life),
      sparkTint: 1,
      look: [1, round(p.ribbonGlow * (1 + light * 0.5) * p.brightness), 1, 0],
      look2: [0.18, 0.02, 0.9, 0],
      look3: [0, 0, 0, 0],
      modes: { grainSize: 0.0009 },
      nuclei,
    });
  }

  // On the beat the body sheds its outline: every waiting grain leaves at once.
  if (shedShare > 0) {
    const life = 0.5 + 0.9 * p.shedReach;
    const fire = body ? shedGate(`${frame.key}#shed`, frame.time, Number(p.shedBeats), hit) : 0;
    producers.push({
      kind: 'particleField',
      count: Math.round(total * shedShare),
      seed: 47,
      start: { shape: 'ball', size: 0.35, center: [0, STAGE_Y - 40, 0] },
      volumeCenter, volumeHalf, volumeRes: 16,
      density: 0, extinction: 0,
      curl: [round(0.05 + 0.25 * p.flow), 1.6, 0.4, 0.4],
      drift: [0, 0.05, 0, 0.3],
      target: [4, 0, round(p.thickness), 0],
      target2: [0, presence, 0, 0],
      emit: [4, round(life * 0.8), round(life), 0.004],
      emitCenter: [fire, 0, 0, round((0.6 + 1.2 * p.shedReach) * scale * 5)],
      phys: [0, -1e3, 0, 2.2],
      palette: ageFade(mix(shed, [1, 1, 1], 0.15), life),
      sparkTint: 1,
      look: [1, round(p.shedGlow * p.brightness), 1, 0],
      look2: [0.22, 0.02, 0.9, 0],
      look3: [0, 0, 0, 0],
      modes: { grainSize: 0.001 },
      nuclei,
    });
  }

  // The stage camera frames the z = 0 plane to the output, at the chosen lens.
  const distance = (aspect * STAGE_H * p.lens) / 36;
  const az = (p.orbit * Math.PI) / 180;
  const target = [0, STAGE_Y, 0];
  const keyColor = mix([1, 0.97, 0.94], accent, 0.25 + 0.4 * glide);
  const lamp = (position: number[], color: number[], intensity: number, angle: number) => ({
    position: position.map(round), target: [round(chest[0]), round(chest[1]), round(chest[2])], color: color.map(round), intensity: round(intensity),
    angle, innerAngle: angle * 0.45, softness: 1.5, shadow: false,
  });
  return {
    forge: {
      camera: {
        position: [round(distance * Math.sin(az)), round(STAGE_Y + p.elevation * distance * 0.3), round(distance * Math.cos(az))],
        target,
        focalLength: p.lens,
        fStop: p.iris,
        focusDistance: round(Math.max(0.3, distance + p.focus)),
      },
      ambient: { sky: [0.0004, 0.0004, 0.0005], ground: [0, 0, 0], strips: 0 },
      lights: [
        lamp([-aspect * 1.4, STAGE_Y + 2.6, 2.6], keyColor, 160 * p.key * (1 + light * 0.4), 0.6),
        lamp([aspect * 0.7, STAGE_Y + 2.4, -4.5], rim, 240 * p.rim * (1 + light), 0.55),
        // A halo behind the dancer, through the haze.
        lamp([chest[0] * 0.8, chest[1] + 0.3, -4.5], mix(rim, shed, 0.5), 90 * p.rim * (1 + light), 0.5),
      ],
      fog: { density: round(p.haze * (1 + 0.6 * swell)), anisotropy: 0.7, noise: 0.8, heightFalloff: 0.05, ambient: 0, far: 30 },
      optics: {
        maxCoc: 14,
        taa: true,
        bloom: round(clamp(p.bloom * (1 + light * 0.8))),
        exposure: p.exposure,
        streak: p.streak,
        vignette: 0.25,
        background: { color: p.background.map((c: number) => round(c / 255)), fill: p.fill, glow: 2.5 },
      },
      // On a body model the fields are skinned to it (dancer/bodies.ts), else they keep the particle skeleton.
      producers: producers.map((f) => onBody(f as Record<string, unknown>, body?.joints ?? null, model, p.thickness)),
    },
  };
}
