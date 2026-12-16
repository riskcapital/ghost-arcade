import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { apparitionFinish } from '../forge/apparitionLook';
import { apparitionParams } from './scene';
import { parseBundle } from './schema';

const FIXTURES = join(__dirname, '../../../native-renderer/src/ghost_forge/apparition/fixtures');
const load = (id: string) => ({
  manifest: readFileSync(join(FIXTURES, `${id}.manifest.json`), 'utf8'),
  mesh: readFileSync(join(FIXTURES, `${id}.mesh.wgsl`), 'utf8'),
  field: readFileSync(join(FIXTURES, `${id}.field.wgsl`), 'utf8'),
});
const material = (forge: Record<string, unknown>, i = 0) =>
  ((forge.producers as any[]).find((p) => p.kind === 'apparition').meshes[i].material) as Record<string, unknown>;

describe('mesh finishes', () => {
  it('renders a finish object as it is', () => {
    const files = load('specter-kit-2');
    const raw = JSON.parse(files.manifest);
    raw.meshes[0].material.finish = { microPattern: 'brushed', microStrength: 0.4, anisotropy: 0.5, coatTint: [0.9, 0.9, 1] };
    const { bundle, issues } = parseBundle({ ...files, manifest: JSON.stringify(raw) });
    expect(issues).toEqual([]);
    expect(material(apparitionParams(bundle!).forge)).toMatchObject({ microPattern: 'brushed', microStrength: 0.4, anisotropy: 0.5, coatTint: [0.9, 0.9, 1] });
  });

  it('still loads the named finishes earlier bundles stored, converting them when rendered', () => {
    const files = load('specter-kit-2');
    for (const name of ['iridescent', 'mercury', 'brushed', 'wet-rock']) {
      const raw = JSON.parse(files.manifest);
      Object.assign(raw.meshes[0].material, { finish: name, finishAmount: 0.8, coatingColor: [1, 0.9, 0.8], lightReach: 0.4 });
      const { bundle, issues } = parseBundle({ ...files, manifest: JSON.stringify(raw) });
      expect(issues, name).toEqual([]);
      const got = material(apparitionParams(bundle!).forge);
      const want = apparitionFinish({ finish: name, finishAmount: 0.8, coatingColor: [255, 243, 230], lightReach: 0.4 })!;
      for (const key of Object.keys(want)) expect(got[key], `${name}.${key}`).toBeDefined();
      expect(got.finish, name).toBeUndefined();
    }
  });

  it('refuses an unknown finish name', () => {
    const files = load('specter-kit-2');
    const raw = JSON.parse(files.manifest);
    raw.meshes[0].material.finish = 'glitter';
    expect(parseBundle({ ...files, manifest: JSON.stringify(raw) }).issues.length).toBeGreaterThan(0);
  });

  it('keeps the test-build world fixtures that use named finishes loading', () => {
    for (const id of ['alchemical-sanctuary', 'strange-attractor', 'wild-archetype-0']) {
      const { bundle, issues } = parseBundle(load(id));
      expect(issues, id).toEqual([]);
      expect(() => apparitionParams(bundle!)).not.toThrow();
    }
  });
});
