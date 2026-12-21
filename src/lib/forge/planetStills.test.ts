// Look development: writes the Planet's scenes for the core's stills bench
// (ghost_forge/fx_stills.rs, GA_FX_FRAMES) and the old shader with the same
// settings (visuals/planet.rs legacy stills). Runs only with GA_PLANET_STILLS.
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLANET_LOOKS, planetDefaults, planetSceneParams } from './planetScene';
import { getPlanetNativeShaderSource } from '$lib/renderer/shaders/webgpuPlanet';
import { withAudioMotion } from '$lib/audio/audioMotion';

const dir = process.env.GA_PLANET_STILLS;

describe.skipIf(!dir)('planet stills', () => {
  it('writes the frames', () => {
    const frames = join(dir!, 'frames');
    mkdirSync(frames, { recursive: true });
    const sets: Array<{ name: string; params: Record<string, unknown> }> = [
      { name: 'a-default-earth', params: { ...planetDefaults } },
      { name: 'b-default-saturn', params: { ...planetDefaults, planet: 'saturn', cameraPitch: 12, cameraDistance: 6 } },
      ...PLANET_LOOKS.map((l) => ({ name: `c-${l.id}`, params: { ...planetDefaults, ...l.params } })),
    ];
    const only = process.env.GA_PLANET_ONLY;
    for (const set of sets) {
      if (only && !only.split(',').some((o) => set.name.includes(o))) continue;
      const list = Array.from({ length: 32 }, (_, i) => ({ t: 20 + i / 60, params: planetSceneParams(set.params), shot: i === 31 }));
      writeFileSync(join(frames, `${set.name}.json`), JSON.stringify({ name: set.name, width: 1920, height: 1080, frames: list }));
    }
    // A hit in the music: lightning in the storms and an aurora surge.
    const hit = { ...planetDefaults, ...PLANET_LOOKS.find((l) => l.id === 'night-lights')!.params, storms: 1.4, lightning: 2 };
    if (!only || 'd-music-hit'.includes(only)) {
      const list = Array.from({ length: 26 }, (_, i) => {
        const scene = withAudioMotion(planetSceneParams(hit), { flow: i / 60, rate: 1, swell: 0.8, pulse: i >= 22 ? 1 : 0, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
        return { t: 20 + i / 60, params: scene, shot: i === 24 };
      });
      writeFileSync(join(frames, 'd-music-hit.json'), JSON.stringify({ name: 'd-music-hit', width: 1920, height: 1080, frames: list }));
    }
    writeFileSync(join(dir!, 'legacy.json'), JSON.stringify({
      wgsl: getPlanetNativeShaderSource().source,
      sets: sets.slice(0, 2).map((s) => ({ name: s.name, params: s.params })),
    }));
  });
});
