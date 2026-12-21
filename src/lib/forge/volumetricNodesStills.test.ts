// Look development: writes Volumetric Nodes' scenes for the core's stills
// bench (ghost_forge/fx_stills.rs, GA_FX_FRAMES). Runs only with GA_NODES_STILLS.
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VOLUMETRIC_NODES_LOOKS, volumetricNodesDefaults, volumetricNodesSceneParams } from './volumetricNodesScene';
import { withAudioMotion } from '$lib/audio/audioMotion';

const dir = process.env.GA_NODES_STILLS;

describe.skipIf(!dir)('volumetric nodes stills', () => {
  it('writes the frames', () => {
    const frames = join(dir!, 'frames');
    mkdirSync(frames, { recursive: true });
    const width = Number(process.env.GA_NODES_WIDTH ?? 1920);
    const height = Math.round(width * 9 / 16);
    const sets: Array<{ name: string; params: Record<string, unknown> }> = [
      { name: 'a-default', params: { ...volumetricNodesDefaults } },
      ...VOLUMETRIC_NODES_LOOKS.map((l) => ({ name: `c-${l.id}`, params: { ...volumetricNodesDefaults, ...l.params } })),
    ];
    const only = process.env.GA_NODES_ONLY;
    for (const set of sets) {
      if (only && !only.split(',').some((o) => set.name.includes(o))) continue;
      const list = Array.from({ length: 40 }, (_, i) => ({ t: 20 + i / 60, params: volumetricNodesSceneParams(set.params), shot: i === 39 }));
      writeFileSync(join(frames, `${set.name}.json`), JSON.stringify({ name: set.name, width, height, frames: list }));
    }
    // A hit in the music: the field breathes out, lanterns flare and pulses run the filaments.
    const hit = { ...volumetricNodesDefaults, ...VOLUMETRIC_NODES_LOOKS.find((l) => l.id === 'neural-bloom')!.params };
    if (!only || 'd-music-hit'.includes(only)) {
      const list = Array.from({ length: 40 }, (_, i) => {
        const scene = withAudioMotion(volumetricNodesSceneParams(hit), { flow: i / 60, rate: 1, swell: 0.9, pulse: i >= 30 ? 1 : 0, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
        return { t: 20 + i / 60, params: scene, shot: i === 36 };
      });
      writeFileSync(join(frames, 'd-music-hit.json'), JSON.stringify({ name: 'd-music-hit', width, height, frames: list }));
    }
  });
});
