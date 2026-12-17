import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GHOSTFX_APPARITION_SCENES,
  HANDFX_APPARITION_LOOKS,
  createApparitionFxState,
  ghostFxApparitionParams,
  handFxApparitionParams,
  handJoints,
  trackHands,
} from './apparitionFx';
import { apparitionFxKind, apparitionFxLayerCount, apparitionFxLayerParams, setApparitionFxOutputSize } from './apparitionFxLayer';
import { handFxDemoHands } from '$lib/renderer/nativePluginGraphs';
import { getPluginByEffectType } from '$lib/plugins/registry';
import { handFxTrackingNeeds } from '$lib/renderer/nativeHandFxField';

const input = (time: number, hands = handFxDemoHands(time)) => ({ width: 1920, height: 1080, time, dt: 1 / 60, mirror: false, hands });
type Producer = Record<string, any>;
const producers = (scene: { forge: Record<string, any> }) => scene.forge.producers as Producer[];

afterEach(() => vi.unstubAllEnvs());

describe('apparitionFxKind', () => {
  it('routes only the Apparition looks', () => {
    expect(apparitionFxKind({ effectType: 'handfx', handfxMode: 'phantom' })).toBe('handfx');
    expect(apparitionFxKind({ effectType: 'handfx', handfxMode: 'bridge' })).toBeNull();
    expect(apparitionFxKind({ effectType: 'ghostfx', ghostfxScenePreset: 'nebula' })).toBe('ghostfx');
    expect(apparitionFxKind({ effectType: 'ghostfx', ghostfxScenePreset: 'drift' })).toBeNull();
    expect(apparitionFxKind(null)).toBeNull();
  });

  it('falls back to the classic graphs without the engine', () => {
    vi.stubEnv('VITE_APPARITION', '0');
    expect(apparitionFxKind({ effectType: 'handfx', handfxMode: 'phantom' })).toBeNull();
  });
});

describe('registry', () => {
  it('lists every Apparition look in the existing mode lists, tagged with its engine', () => {
    const hand = getPluginByEffectType('handfx')!.paramDefs.find((d) => d.param === 'handfxMode')!.options!;
    const ghost = getPluginByEffectType('ghostfx')!.paramDefs.find((d) => d.param === 'ghostfxScenePreset')!.options!;
    for (const look of HANDFX_APPARITION_LOOKS) expect(hand.find((o) => o.value === look.value)?.engine).toBe('apparition');
    for (const scene of GHOSTFX_APPARITION_SCENES) expect(ghost.find((o) => o.value === scene.value)?.engine).toBe('apparition');
    // The classic looks stay, untagged.
    expect(hand.find((o) => o.value === 'bridge')?.engine).toBeUndefined();
    expect(ghost.find((o) => o.value === 'drift')?.engine).toBeUndefined();
  });

  it('turns on body tracking for the body look', () => {
    expect(handFxTrackingNeeds({ handfxMode: 'phantombody' }).trackBody).toBe(true);
    expect(handFxTrackingNeeds({ handfxMode: 'phantom' }).trackBody).toBe(false);
  });
});

describe('HandFX in Apparition', () => {
  it('builds every look with the Background opacity as its keyed background', () => {
    for (const look of HANDFX_APPARITION_LOOKS) {
      const state = createApparitionFxState(look.value);
      const scene = handFxApparitionParams({ handfxMode: look.value, handfxBgAlpha: 0.4 }, input(1), state);
      expect(scene.forge.optics).toMatchObject({ background: { fill: 0.4 } });
      expect(JSON.stringify(scene)).not.toMatch(/NaN|null/);
    }
  });

  it('defaults to a see-through background over the layers below', () => {
    const scene = handFxApparitionParams({ handfxMode: 'phantom' }, input(1), createApparitionFxState('phantom'));
    expect(scene.forge.optics).toMatchObject({ background: { fill: 0 } });
  });

  it('puts the hands on the particle field as a two-hand skeleton', () => {
    const state = createApparitionFxState('phantom');
    let scene = handFxApparitionParams({ handfxMode: 'phantom', handfxQuality: 'medium' }, input(0), state);
    for (let f = 1; f < 30; f += 1) scene = handFxApparitionParams({ handfxMode: 'phantom', handfxQuality: 'medium' }, input(f / 60), state);
    const field = producers(scene)[0];
    expect(field.kind).toBe('particleField');
    expect(field.count).toBe(131_072);
    expect(field.target[0]).toBe(4);
    expect(field.target[3]).toBe(1);
    expect(field.nuclei).toHaveLength(44);
    // Both hands seen and fully faded in: every joint has a thickness.
    expect(field.target2[1]).toBe(1);
    expect(field.target2[3]).toBe(1);
    expect(field.nuclei.every((n: number[]) => n[3] > 0)).toBe(true);
  });

  it('fades a lost hand out over several frames instead of popping', () => {
    const state = createApparitionFxState('phantom');
    for (let f = 0; f < 30; f += 1) handFxApparitionParams({ handfxMode: 'phantom' }, input(f / 60), state);
    const presences: number[] = [];
    for (let f = 30; f < 80; f += 1) {
      const scene = handFxApparitionParams({ handfxMode: 'phantom' }, input(f / 60, []), state);
      presences.push(producers(scene)[0].target2[1]);
    }
    expect(presences[0]).toBeGreaterThan(0.9);
    expect(presences[presences.length - 1]).toBe(0);
    for (let i = 1; i < presences.length; i += 1) expect(presences[i - 1] - presences[i]).toBeLessThan(0.1);
  });

  it('mirrors the hands with a mirrored camera picture', () => {
    const hands = handFxDemoHands(1);
    const a = trackHands(createApparitionFxState('phantom'), { ...input(1, hands), mirror: false }, {});
    const b = trackHands(createApparitionFxState('phantom'), { ...input(1, hands), mirror: true }, {});
    expect(b[0].points[0][0]).toBeCloseTo(-a[0].points[0][0], 4);
  });

  it('lays the joints out palms first, then 21 landmarks a hand', () => {
    const hands = trackHands(createApparitionFxState('phantom'), input(1), {});
    const { nuclei } = handJoints(hands);
    const left = hands.find((h) => h.side === 'Left')!;
    expect(nuclei[0].slice(0, 3)).toEqual(left.palm.map((v) => Math.round(v * 10000) / 10000));
    expect(nuclei[2].slice(0, 3)).toEqual(left.points[0].map((v) => Math.round(v * 10000) / 10000));
  });

  it('follows the Smoothing setting (smoother lags a fast move more)', () => {
    const run = (smoothing: number) => {
      const state = createApparitionFxState('phantom');
      let last = 0;
      for (let f = 0; f < 40; f += 1) {
        const t = f / 60;
        const hands = handFxDemoHands(0).map((h) => ({ ...h, landmarks: h.landmarks.map((p) => ({ ...p, x: p.x + t * 0.6 })) }));
        last = trackHands(state, input(t, hands), { handfxSmoothing: smoothing, handfxPredictMs: 0 })[0].points[0][0];
      }
      return last;
    };
    expect(run(0)).toBeGreaterThan(run(1));
  });

  it('keeps the singularity disc when the hands leave, unseen, at the chosen quality', () => {
    const state = createApparitionFxState('singularity');
    const params = { handfxMode: 'singularity', handfxQuality: 'low' };
    for (let f = 0; f < 30; f += 1) handFxApparitionParams(params, input(f / 60), state);
    const seen = producers(handFxApparitionParams(params, input(0.5), state));
    expect(seen).toHaveLength(2);
    expect(seen[0].count).toBe(98_304);
    expect(seen[0].look2[0]).toBeGreaterThan(0);
    let gone = seen;
    for (let f = 31; f < 200; f += 1) gone = producers(handFxApparitionParams(params, input(f / 60, []), state));
    expect(gone).toHaveLength(2);
    expect(gone.map((p) => p.count)).toEqual(seen.map((p) => p.count));
    expect(gone.every((p) => p.look2[0] === 0 && p.look[1] === 0)).toBe(true);
  });

  it('passes the moving hands as settings, never in what the core rebuilds on', () => {
    // particle_field_scene.rs `structure()`: count, start (shape for a tracked
    // field), target mode, seed, and the picture plane only for a picture field.
    const structure = (p: Producer) => JSON.stringify([p.count, p.start?.shape, p.start?.size, p.seed, p.target?.[0], p.target?.[0] === 3 ? [p.layer, p.layer2?.[0]] : null]);
    const frames: { look: string; producers: Producer[] }[] = [];
    for (const look of HANDFX_APPARITION_LOOKS) {
      const state = createApparitionFxState(look.value);
      const keys = new Set<string>();
      for (let f = 0; f < 240; f += 1) {
        // Hands in, moving; out; back in.
        const hands = f > 120 && f < 160 ? [] : handFxDemoHands(f / 60);
        const ps = producers(handFxApparitionParams({ handfxMode: look.value }, input(f / 60, hands), state));
        frames.push({ look: look.value, producers: ps });
        keys.add(ps.filter((p) => p.kind === 'particleField').map(structure).join('/'));
      }
      expect(keys.size, look.value).toBe(1);
    }
    // For the core's own check (handfx_frames_keep_one_structure).
    const out = process.env.GA_FX_FRAMES_OUT;
    if (out) writeFileSync(out, JSON.stringify(frames));
  });

  it('Comet silk starts a new stroke when a hand comes back, instead of a slash across', () => {
    const state = createApparitionFxState('comet');
    const at = (dx: number) => handFxDemoHands(0).map((h) => ({ ...h, landmarks: h.landmarks.map((p) => ({ ...p, x: p.x + dx })) }));
    const strokes = (scene: { forge: Record<string, any> }) => producers(scene).find((p) => p.kind === 'creative')!.strokes as { p: number[] }[];
    for (let f = 0; f < 30; f += 1) handFxApparitionParams({ handfxMode: 'comet' }, { ...input(f / 60, at(0)), dt: 1 / 60 }, state);
    // Lost long enough to fade out, while its tail is still drawn.
    for (let f = 30; f < 64; f += 1) handFxApparitionParams({ handfxMode: 'comet' }, input(f / 60, []), state);
    let scene = handFxApparitionParams({ handfxMode: 'comet' }, input(64 / 60, at(0.35)), state);
    for (let f = 65; f < 70; f += 1) scene = handFxApparitionParams({ handfxMode: 'comet' }, input(f / 60, at(0.35)), state);
    for (const st of strokes(scene)) {
      for (let i = 5; i < st.p.length; i += 5) expect(Math.abs(st.p[i] - st.p[i - 5])).toBeLessThan(0.1);
    }
  });

  it('Comet silk keeps its tail length in seconds at any frame rate', () => {
    const points = (fps: number) => {
      const state = createApparitionFxState('comet');
      let scene = handFxApparitionParams({ handfxMode: 'comet' }, input(0), state);
      for (let f = 1; f <= fps * 4; f += 1) scene = handFxApparitionParams({ handfxMode: 'comet' }, { ...input(f / fps), dt: 1 / fps }, state);
      return (producers(scene).find((p) => p.kind === 'creative')!.strokes as { p: number[] }[])[0].p.length / 5;
    };
    expect(points(60) / points(30)).toBeCloseTo(2, 0);
  });

  it('Singularity eases between two hands and one, never jumping', () => {
    const state = createApparitionFxState('singularity');
    const centre = (scene: { forge: Record<string, any> }) => producers(scene)[0].nuclei[0] as number[];
    let last: number[] | null = null;
    let jump = 0;
    for (let f = 0; f < 120; f += 1) {
      const hands = handFxDemoHands(1).filter((h) => f < 40 || h.handedness === 'Left');
      const c = centre(handFxApparitionParams({ handfxMode: 'singularity' }, input(1 + f / 60, hands), state));
      if (last && f > 5) jump = Math.max(jump, Math.hypot(c[0] - last[0], c[1] - last[1], c[2] - last[2]));
      last = c;
    }
    // An ease over the fade (about 0.45 s), not the jump to the remaining palm.
    expect(jump).toBeLessThan(0.15);
  });

  it('forgets the tracking of layers no longer drawn', () => {
    const effect = { effectType: 'handfx', handfxMode: 'phantom', handfxInput: 'demo' };
    for (let i = 0; i < 5; i += 1) apparitionFxLayerParams(`gone-${i}`, effect, { time: 100 });
    apparitionFxLayerParams('kept', effect, { time: 100 });
    apparitionFxLayerParams('kept', effect, { time: 115 });
    expect(apparitionFxLayerCount()).toBe(1);
  });

  it('keeps tracking per layer and rehearses without a camera', () => {
    const a = apparitionFxLayerParams('layer-a', { effectType: 'handfx', handfxMode: 'arcs', handfxInput: 'demo' }, { time: 1 });
    const lines = producers(a).find((p) => p.kind === 'creative')!.lines as unknown[];
    expect(lines.length).toBeGreaterThan(0);
  });
});

describe('GhostFX in Apparition', () => {
  it('builds every scene, opaque by default, see-through at Background opacity 0', () => {
    for (const scene of GHOSTFX_APPARITION_SCENES) {
      const on = ghostFxApparitionParams({ ghostfxScenePreset: scene.value }, { width: 1920, height: 1080, time: 1, dt: 1 / 60 });
      const off = ghostFxApparitionParams({ ghostfxScenePreset: scene.value, ghostfxBgAlpha: 0 }, { width: 1920, height: 1080, time: 1, dt: 1 / 60 });
      expect(on.forge.optics).toMatchObject({ background: { fill: 1 } });
      expect(off.forge.optics).toMatchObject({ background: { fill: 0 } });
      expect(producers(on).length).toBeGreaterThan(0);
    }
  });

  it('pulses the nebula cores with the bass', () => {
    const quiet = ghostFxApparitionParams({ ghostfxScenePreset: 'nebula' }, { width: 1920, height: 1080, time: 1, dt: 1 / 60, audio: { bass: 0 } });
    const loud = ghostFxApparitionParams({ ghostfxScenePreset: 'nebula' }, { width: 1920, height: 1080, time: 1, dt: 1 / 60, audio: { bass: 1 } });
    expect(producers(loud)[0].coreIntensity).toBeGreaterThan(producers(quiet)[0].coreIntensity);
  });

  it('reads its own controls (Vortex strength, Colour story)', () => {
    const a = ghostFxApparitionParams({ ghostfxScenePreset: 'nebula', ghostfxVortexStrength: 0 }, { width: 1920, height: 1080, time: 1, dt: 1 / 60 });
    const b = ghostFxApparitionParams({ ghostfxScenePreset: 'nebula', ghostfxVortexStrength: 6 }, { width: 1920, height: 1080, time: 1, dt: 1 / 60 });
    expect(producers(b)[0].swirl[3]).toBeGreaterThan(producers(a)[0].swirl[3]);
    const ember = ghostFxApparitionParams({ ghostfxScenePreset: 'nebula', ghostfxVoyagePalette: 1, ghostfxHueDriftSpeed: 0 }, { width: 1920, height: 1080, time: 1, dt: 1 / 60 });
    const ocean = ghostFxApparitionParams({ ghostfxScenePreset: 'nebula', ghostfxVoyagePalette: 0, ghostfxHueDriftSpeed: 0 }, { width: 1920, height: 1080, time: 1, dt: 1 / 60 });
    expect(producers(ember)[0].coreColor).not.toEqual(producers(ocean)[0].coreColor);
  });
});

describe('HandFX layer plumbing', () => {
  const frame = { handedness: 'Left', landmarks: Array.from({ length: 21 }, () => ({ x: 1, y: 0.5, z: 0 })) };

  it('shows the camera under the scene, mirrored, at Camera opacity', () => {
    const live = apparitionFxLayerParams('cam-a', { effectType: 'handfx', handfxMode: 'phantom', handfxCameraOpacity: 0.6 }, { time: 1, mirror: true });
    expect(live.forge.underlay).toEqual({ opacity: 0.6, mirror: true });
    const off = apparitionFxLayerParams('cam-b', { effectType: 'handfx', handfxMode: 'phantom', handfxCameraOn: false }, { time: 1 });
    expect(off.forge.underlay).toBeUndefined();
    const demo = apparitionFxLayerParams('cam-c', { effectType: 'handfx', handfxMode: 'phantom', handfxInput: 'demo' }, { time: 1 });
    expect(demo.forge.underlay).toBeUndefined();
  });

  it('frames the stage to the output, so a hand at the picture edge lands at the frame edge', () => {
    const edge = (w: number, h: number) => trackHands(createApparitionFxState('phantom'), { width: w, height: h, time: 1, dt: 1 / 60, mirror: false, hands: [frame] }, {})[0].points[0][0];
    // The stage is 2 m tall; its half width is the aspect.
    expect(edge(1920, 1080)).toBeCloseTo(16 / 9, 3);
    expect(edge(1440, 1080)).toBeCloseTo(4 / 3, 3);
    expect(edge(1080, 1920)).toBeCloseTo(9 / 16, 3);
  });

  it('uses the output size the render sync reports', () => {
    setApparitionFxOutputSize(1080, 1080);
    const scene = apparitionFxLayerParams('square', { effectType: 'handfx', handfxMode: 'phantom', handfxInput: 'demo' }, { time: 1 });
    const cam = scene.forge.camera as { position: number[] };
    // Square output: the camera stands back 2 m * 85 / 36 from the stage.
    expect(cam.position[2]).toBeCloseTo((2 * 85) / 36, 3);
    setApparitionFxOutputSize(1920, 1080);
  });
});

