// Look development: writes Flythrough scenes for the core's stills bench
// (ghost_forge/fx_stills.rs, GA_FX_FRAMES, with GA_FX_PICTURE as the source).
// Runs only with GA_FLY_STILLS.
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FLYTHROUGH_LOOKS, flythroughDefaults, flythroughSceneParams } from './flythroughScene';
import { withAudioMotion } from '$lib/audio/audioMotion';

const dir = process.env.GA_FLY_STILLS;
const source = { type: 'file', name: 'picture.png' };

describe.skipIf(!dir)('flythrough stills', () => {
  it('writes the frames', () => {
    const frames = join(dir!, 'frames');
    mkdirSync(frames, { recursive: true });
    const width = Number(process.env.GA_FLY_WIDTH ?? 1920);
    const height = Math.round(width * 9 / 16);
    const settle = Number(process.env.GA_FLY_SETTLE ?? 180);
    const sets: Array<{ name: string; params: Record<string, unknown> }> = [
      { name: 'fly-a-default', params: { ...flythroughDefaults, source } },
      { name: 'fly-b-points', params: { ...flythroughDefaults, source, topology: 'points' } },
      ...FLYTHROUGH_LOOKS.map((l) => ({ name: `fly-c-${l.id}`, params: { ...flythroughDefaults, ...l.params, source } })),
    ];
    const only = process.env.GA_FLY_ONLY;
    for (const set of sets) {
      if (only && !only.split(',').some((o) => set.name.includes(o))) continue;
      const scene = flythroughSceneParams(set.params);
      const list = Array.from({ length: settle }, (_, i) => ({ t: 20 + i / 60, params: scene, shot: i === settle - 1 }));
      writeFileSync(join(frames, `${set.name}.json`), JSON.stringify({ name: set.name, width, height, frames: list }));
    }
    // A hit in the music: the flight surges and the haze glows.
    for (const name of ['fly-d-music-hit']) {
      if (only && !only.split(',').some((o) => name.includes(o))) continue;
      const list = Array.from({ length: settle }, (_, i) => {
        const hit = i >= settle - 30 ? 1 : 0;
        const swell = hit ? 1 : 0.3;
        const scene = withAudioMotion(flythroughSceneParams({ ...flythroughDefaults, source, audioReactive: true }), { flow: i / 60, rate: 1, swell, pulse: hit, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
        return { t: 20 + i / 60, params: scene, shot: i === settle - 12 };
      });
      writeFileSync(join(frames, `${name}.json`), JSON.stringify({ name, width, height, frames: list }));
    }
  });
});
