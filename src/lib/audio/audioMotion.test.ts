import { describe, expect, it, vi } from 'vitest';

// The show's audio as it is playing: a glide under way.
vi.mock('./visualAudio', async (original) => ({
  ...(await original<typeof import('./visualAudio')>()),
  getVisualAudioSnapshot: () => ({ isActive: true, flow: 12.5, swell: 0.8, surge: 0.5, morph: 3.2, glide: 0.4, musicRate: 1.6, musicLevel: 1.2 }),
}));
import {
  audioMotionFromDriven,
  audioMotionPayload,
  isAudioMotionSpecter,
  musicBandSignals,
  showAudioMotion,
  specterAudioMotion,
  withAudioMotion,
} from './audioMotion';
import { glideFromMorph } from './visualAudio';

const visual = { isActive: true, flow: 12.5, swell: 0.8, surge: 0.5, morph: 3.2, glide: 0.4, musicRate: 1.6, musicLevel: 1.2 };

describe('audio motion', () => {
  it('scales the show signals by Amount, and runs at normal speed with no music', () => {
    const full = showAudioMotion(visual, 1);
    expect(full.rate).toBeCloseTo(1.6);
    expect(full.swell).toBeCloseTo(0.8);
    const half = showAudioMotion(visual, 0.5);
    expect(half.rate).toBeCloseTo(1.3);
    expect(half.pulse).toBeCloseTo(0.25);
    expect(showAudioMotion({ ...visual, isActive: false }, 1).rate).toBe(1);
    expect(showAudioMotion(visual, 0).rate).toBe(1);
  });

  it('reads an Audio Lab voice: swell, surge, morph, melody and the sounding notes', () => {
    const m = audioMotionFromDriven({ vxSwell: 0.6, vxPulse: 0.3, vxMorph: 7.5, vxGlide: 0.55, vxLevel: 1.1, vxPresence: 0.5, vxNote0: 60 / 127, vxNoteE0: 0.9, vxNote1: 64 / 127, vxNoteE1: 0 });
    expect(m.swell).toBe(0.6);
    expect(m.morph).toBe(7.5);
    expect(m.presence).toBe(0.5);
    expect(m.notes[0]).toEqual([60 / 127, 0.9]);
    // A silent slot carries no pitch.
    expect(m.notes[1]).toEqual([0, 0]);
    // Silence still drifts forward, slowly; a swelling part runs faster.
    expect(audioMotionFromDriven({}).rate).toBeGreaterThan(0);
    expect(m.rate).toBeGreaterThan(audioMotionFromDriven({}).rate);
  });

  it('only Specters with a smooth-music path take it', () => {
    expect(isAudioMotionSpecter('forge-loom')).toBe(true);
    expect(isAudioMotionSpecter('forge-matter')).toBe(true);
    expect(isAudioMotionSpecter('smoke-riders')).toBe(true);
    expect(isAudioMotionSpecter('forge-room')).toBe(false);
    expect(isAudioMotionSpecter('planet')).toBe(true);
    expect(isAudioMotionSpecter('depth-fx')).toBe(false);
    expect(specterAudioMotion({ shaderId: 'forge-loom' })).toBeNull();
    expect(specterAudioMotion({ shaderId: 'forge-loom', musicMotion: { on: false, amount: 1 } })).toBeNull();
    expect(specterAudioMotion({ shaderId: 'forge-loom', musicMotion: { on: true, amount: 1 } })).not.toBeNull();
    const voice = audioMotionFromDriven({ vxSwell: 0.2 });
    expect(specterAudioMotion({ shaderId: 'forge-mill', audioMotion: voice })).toBe(voice);
  });

  it('a Particle Specter keeps its glide setting whatever the id’s case', () => {
    const lower = specterAudioMotion({ shaderId: 'forge-pulse-foundry', musicMotion: { on: true, amount: 0.5 } })!;
    const upper = specterAudioMotion({ shaderId: 'Forge-Pulse-Foundry', musicMotion: { on: true, amount: 0.5 } })!;
    expect(lower.glide).toBeGreaterThan(0);
    expect(upper.glide).toBeCloseTo(lower.glide, 6);
  });

  it('puts the payload on the producers that read it, and nowhere else', () => {
    const params = { forge: { camera: {}, producers: [{ kind: 'primitive' }, { kind: 'loom', speed: 1 }, { kind: 'blocks', speed: 0.5 }, { kind: 'particleField', count: 1000 }] } };
    const out = withAudioMotion(params, showAudioMotion(visual, 1));
    expect(out.forge.producers[0]).toEqual({ kind: 'primitive' });
    // Riders take it on their own params.
    expect((withAudioMotion({ quality: 'balanced' }, showAudioMotion(visual, 1), 'smoke-riders') as any).audioMotion.swell).toBeCloseTo(0.8);
    expect((out.forge.producers[1] as any).audioMotion).toMatchObject({ active: true, swell: 0.8, rate: 1.6 });
    expect((out.forge.producers[2] as any).audioMotion).toMatchObject({ active: true, swell: 0.8, rate: 1.6 });
    // An Apparition particle field reads it too (Audio Shock, swell, glide).
    expect((out.forge.producers[3] as any).audioMotion).toMatchObject({ active: true, swell: 0.8 });
    expect(params.forge.producers[1]).toEqual({ kind: 'loom', speed: 1 });
    expect(withAudioMotion(params, null)).toBe(params);
  });

  it('the payload is bounded and short', () => {
    const p = audioMotionPayload({ ...showAudioMotion(visual, 1), swell: 7, rate: 99, notes: [[2, -1], [0.5, 0.5], [0, 0], [0, 0], [1, 1]] });
    expect(p.swell).toBe(1);
    expect(p.rate).toBe(3);
    expect((p.notes as number[][]).length).toBe(4);
    expect((p.notes as number[][])[0]).toEqual([1, 0]);
  });
});

describe('hit glide', () => {
  it('steps a quarter per hit along a triangle, never snapping back', () => {
    expect(glideFromMorph(0)).toBe(0);
    expect(glideFromMorph(2)).toBeCloseTo(0.5);
    expect(glideFromMorph(4)).toBeCloseTo(1);
    expect(glideFromMorph(6)).toBeCloseTo(0.5);
    let prev = glideFromMorph(0);
    for (let m = 0.01; m < 16; m += 0.01) {
      const g = glideFromMorph(m);
      expect(Math.abs(g - prev)).toBeLessThan(0.01);
      prev = g;
    }
  });
});

describe('music band for models and splats', () => {
  it('is the swell as level and the surge as beat', () => {
    expect(musicBandSignals(0.4, 0.7)).toEqual({ level: 0.4, beat: 0.7 });
    expect(musicBandSignals(3, -1)).toEqual({ level: 1, beat: 0 });
  });
});
