// Look development: writes Particle Field and Gravity Wells scenes for the
// core's stills bench (ghost_forge/fx_stills.rs, GA_FX_FRAMES). Runs only
// with GA_FIELD_STILLS.
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GRAVITY_WELLS_LOOKS, PARTICLE_FIELD_LOOKS, gravityWellsDefaults, particleFieldDefaults, particleFieldSceneParams, type ParticleInstrument,
} from './particleFieldScene';
import { withAudioMotion } from '$lib/audio/audioMotion';

const dir = process.env.GA_FIELD_STILLS;

describe.skipIf(!dir)('particle field stills', () => {
  it('writes the frames', () => {
    const frames = join(dir!, 'frames');
    mkdirSync(frames, { recursive: true });
    const width = Number(process.env.GA_FIELD_WIDTH ?? 1920);
    const height = Math.round(width * 9 / 16);
    const settle = Number(process.env.GA_FIELD_SETTLE ?? 240);
    const sets: Array<{ name: string; id: ParticleInstrument; params: Record<string, unknown> }> = [
      { name: 'pf-a-default', id: 'particle-field', params: { ...particleFieldDefaults } },
      { name: 'gw-a-default', id: 'gravity-wells', params: { ...gravityWellsDefaults } },
      ...PARTICLE_FIELD_LOOKS.map((l) => ({ name: `pf-c-${l.id}`, id: 'particle-field' as const, params: { ...particleFieldDefaults, ...l.params } })),
      ...GRAVITY_WELLS_LOOKS.map((l) => ({ name: `gw-c-${l.id}`, id: 'gravity-wells' as const, params: { ...gravityWellsDefaults, ...l.params } })),
      { name: 'gw-f-small-glowing-cores', id: 'gravity-wells', params: { ...gravityWellsDefaults, gravityCoreSize: 0.01, gravityStrength: 0.57, gravityWells: 8, gravityMaxVelocity: 9.6, gravityChaos: 0.67, wellCores: 'glow' } },
      ...['atomic', 'swarm', 'lattice', 'field'].map((m) => ({ name: `pf-b-mode-${m}`, id: 'particle-field' as const, params: { ...particleFieldDefaults, mode: m } })),
    ];
    const only = process.env.GA_FIELD_ONLY;
    for (const set of sets) {
      if (only && !only.split(',').some((o) => set.name.includes(o))) continue;
      const scene = particleFieldSceneParams(set.params, set.id);
      const list = Array.from({ length: settle }, (_, i) => ({ t: 20 + i / 60, params: scene, shot: i === settle - 1 }));
      writeFileSync(join(frames, `${set.name}.json`), JSON.stringify({ name: set.name, width, height, frames: list }));
    }
    // A hit in the music: the wells swell, the dust is thrown out and the pulses brighten.
    for (const [name, id, params] of [['gw-d-music-hit', 'gravity-wells', gravityWellsDefaults], ['pf-d-music-hit', 'particle-field', particleFieldDefaults], ['gw-e-swell', 'gravity-wells', gravityWellsDefaults]] as const) {
      if (only && !only.split(',').some((o) => name.includes(o))) continue;
      const list = Array.from({ length: settle }, (_, i) => {
        const hit = i >= settle - 14 && !name.includes('swell') ? 1 : 0;
        const swell = 0.6 * Math.min(1, i / settle * 1.5) * (0.75 + 0.25 * Math.sin(i * 0.4));
        const scene = withAudioMotion(particleFieldSceneParams(params, id), { flow: i / 60, rate: 1, swell, pulse: hit, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
        return { t: 20 + i / 60, params: scene, shot: i === settle - 6 };
      });
      writeFileSync(join(frames, `${name}.json`), JSON.stringify({ name, width, height, frames: list }));
    }
  });
});
