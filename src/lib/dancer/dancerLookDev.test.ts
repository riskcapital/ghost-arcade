/**
 * Look development (skipped unless GA_DANCER_FRAMES is set): writes the
 * HandFX body looks on dancer loops, frame by frame, as the app sends them,
 * for the core's `apparition_fx_stills` (fx_stills.rs) to render.
 *
 *   GA_DANCER_FRAMES=<dir> npx vitest run src/lib/dancer/dancerLookDev.test.ts
 */
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { apparitionFxLayerParams } from '$lib/forge/apparitionFxLayer';
import { loadDancerClip } from './library';

const out = process.env.GA_DANCER_FRAMES;
const looks = (process.env.GA_DANCER_LOOKS ?? 'bodywaves,bodyribbons,bodyecho,bodydust,phantombody,comet').split(',');
const dancers = (process.env.GA_DANCER_IDS ?? 'aist-house,cmu-05-02,aist-waack').split(',');
const width = Number(process.env.GA_DANCER_W ?? 1920);
const height = Number(process.env.GA_DANCER_H ?? 1080);
const shots = (process.env.GA_DANCER_SHOTS ?? '2,2.6,3.2').split(',').map(Number);

describe.skipIf(!out)('dancer look development', () => {
  it('writes frames', async () => {
    mkdirSync(out!, { recursive: true });
    for (const id of dancers) await loadDancerClip(id);
    for (const look of looks) {
      for (const id of dancers) {
        const extra = JSON.parse(process.env.GA_DANCER_EXTRA ?? '{}');
        const effect = { effectType: 'handfx', handfxMode: look, handfxInput: 'dancer', handfxDancer: id, handfxDancerTempo: 'free', handfxQuality: 'high', ...extra };
        const frames: unknown[] = [];
        const end = Math.max(...shots);
        const layer = `dev-${look}-${id}`;
        for (let f = 0; f <= Math.round(end * 60); f += 1) {
          const t = f / 60;
          const params = apparitionFxLayerParams(layer, effect, { time: t, width, height });
          frames.push({ t, params, shot: shots.some((s) => Math.abs(s - t) < 1e-6) });
        }
        const tag = process.env.GA_DANCER_TAG ? `${process.env.GA_DANCER_TAG}-` : '';
        writeFileSync(join(out!, `${tag}${look}--${id}.json`), JSON.stringify({ name: `${tag}${look}--${id}`, width, height, frames }));
      }
    }
  }, 120_000);
});
