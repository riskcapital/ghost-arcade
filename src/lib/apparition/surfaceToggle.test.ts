import { describe, expect, it } from 'vitest';
import { parseBundle } from './schema';
import { apparitionParams } from './scene';

const manifest = {
  schemaVersion: 1, id: 'toggle-floor', label: 'Toggle floor', author: 'test', description: 'A floor a layer can switch off',
  category: 'Sculpture', tags: [], meshes: [{ name: 'Block', kind: 'blocks', maxStrips: 1, steps: 1, lanes: 1, count: 1 }], motion: {},
  controls: [{ kind: 'toggle', key: 'showFloor', label: 'Floor', default: true }],
  looks: [],
  stage: { surfaces: [{ shape: 'plane', position: [0, 0, 0], scale: [10, 1, 10], enabled: '$showFloor' }] },
};
const mesh = `fn mesh0(index: u32) -> BlockState { var b: BlockState; return b; }`;

describe('a stage surface a toggle control switches off', () => {
  it('validates and follows the toggle', () => {
    const r = parseBundle({ manifest: JSON.stringify(manifest), mesh });
    expect(r.issues.filter((i) => /enabled/.test(JSON.stringify(i)))).toEqual([]);
    expect(r.bundle, JSON.stringify(r.issues)).toBeTruthy();
    const planes = (v: Record<string, unknown>) => (JSON.stringify(apparitionParams(r.bundle!, v).forge).match(/"shape":"plane"/g) ?? []).length;
    expect(planes({})).toBe(1);
    expect(planes({ showFloor: false })).toBe(0);
  });
  it('rejects an enabled ref to no control', () => {
    const bad = { ...manifest, stage: { surfaces: [{ shape: 'plane', position: [0, 0, 0], enabled: '$missing' }] } };
    expect(JSON.stringify(parseBundle({ manifest: JSON.stringify(bad), mesh }).issues)).toMatch(/enabled/);
  });
});
