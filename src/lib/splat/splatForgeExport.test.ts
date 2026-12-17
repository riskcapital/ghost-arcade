import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createLayer, type SplatContent } from '../types';
import { splatForgeParams, type SplatForgeFields } from './splatForge';

/**
 * Review stills input (GA_PC_EXPORT=<dir>): the Apparition scene the app
 * builds for a point cloud with each effect part-way through, and the depth
 * of field looks, for ghost_forge's `pc_stills`.
 */
describe('point cloud Apparition export', () => {
  it('writes the scenes', () => {
    const dir = process.env.GA_PC_EXPORT;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const base = {
      ...createLayer('scan', 'scan', 'splat').splatContent!,
      filePath: '/scan.ply', forgeMode: true, cameraOrbitY: 28, cameraOrbitX: 6, cameraDistance: 4.6, cameraFov: 46,
    } as SplatContent;
    const scene = (extra: Partial<SplatContent & SplatForgeFields>) => splatForgeParams({ ...base, ...extra } as SplatContent, '/scan.ply');
    const fx = (name: string, amount: number, shape = 0) => scene({ forgeFx: name as SplatForgeFields['forgeFx'], forgeFxDrive: 'manual', forgeFxAmount: amount, forgeFxShape: shape, forgeAperture: 5.6 });
    const scenes: Record<string, unknown> = {
      'rest': scene({ forgeAperture: 5.6 }),
      'fx-shatter': fx('shatter', 0.7),
      'fx-dust': fx('dust', 0.55),
      'fx-explode': fx('explode', 0.45),
      'fx-slice': fx('slice', 0.45),
      'fx-melt': fx('melt', 0.6),
      'fx-vortex': fx('vortex', 0.6),
      'fx-pulse': fx('pulse', 1.0),
      'fx-magnet-torus': fx('magnet', 0.75, 1),
      'dof-shallow-on-scan': scene({ forgeFocus: 1, forgeAperture: 1.4 }),
      'dof-focus-behind': scene({ forgeFocus: 1.8, forgeAperture: 1.4 }),
    };
    // Point styles, unlit (the capture's colours) and relit on the stage.
    for (const style of ['points', 'gaussians', 'spheres', 'billboards', 'cubes'] as const) {
      scenes[`style-${style}-unlit`] = scene({ forgeMode: undefined, renderMode: style } as Partial<SplatContent>);
      scenes[`style-${style}-relit`] = scene({ forgeMode: undefined, renderMode: style, forgeRelight: 1, forgeStage: true, forgeHaze: 0.028, forgeAperture: 5.6 } as Partial<SplatContent>);
    }
    writeFileSync(join(dir, 'pc-scenes.json'), JSON.stringify({ scenes }));
  });
});
