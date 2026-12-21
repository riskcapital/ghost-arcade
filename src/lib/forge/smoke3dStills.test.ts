// Look development: writes 3D Smoke scenes for the core's stills bench
// (ghost_forge/fx_stills.rs, GA_FX_FRAMES). Runs only with GA_SMOKE_STILLS.
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SMOKE_3D_LOOKS, smoke3dDefaults, smoke3dSceneParams } from './smoke3dScene';
import { withAudioMotion } from '$lib/audio/audioMotion';

const dir = process.env.GA_SMOKE_STILLS;

describe.skipIf(!dir)('smoke 3d stills', () => {
  it('writes the frames', () => {
    const frames = join(dir!, 'frames');
    mkdirSync(frames, { recursive: true });
    const width = Number(process.env.GA_SMOKE_WIDTH ?? 1920);
    const height = Math.round(width * 9 / 16);
    const settle = Number(process.env.GA_SMOKE_SETTLE ?? 300);
    const sets: Array<{ name: string; params: Record<string, unknown> }> = [
      { name: 'smoke-a-default', params: { ...smoke3dDefaults } },
      ...SMOKE_3D_LOOKS.map((l) => ({ name: `smoke-c-${l.id}`, params: { ...smoke3dDefaults, ...l.params } })),
    ];
    const only = process.env.GA_SMOKE_ONLY;
    for (const set of sets) {
      if (only && !only.split(',').some((o) => set.name.includes(o))) continue;
      const scene = smoke3dSceneParams(set.params);
      const list = Array.from({ length: settle }, (_, i) => ({ t: 20 + i / 60, params: scene, shot: i === settle - 1 }));
      writeFileSync(join(frames, `${set.name}.json`), JSON.stringify({ name: set.name, width, height, frames: list }));
    }
    // A hit in the music: the emitters flare and puff harder.
    for (const name of ['smoke-d-music-hit']) {
      if (only && !only.split(',').some((o) => name.includes(o))) continue;
      const list = Array.from({ length: settle }, (_, i) => {
        const hit = i >= settle - 30 ? 1 : 0;
        const swell = 0.5 * (0.75 + 0.25 * Math.sin(i * 0.4));
        const scene = withAudioMotion(smoke3dSceneParams(smoke3dDefaults), { flow: i / 60, rate: 1, swell, pulse: hit, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
        return { t: 20 + i / 60, params: scene, shot: i === settle - 12 };
      });
      writeFileSync(join(frames, `${name}.json`), JSON.stringify({ name, width, height, frames: list }));
    }
  });
});
