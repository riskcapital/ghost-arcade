import { describe, expect, it } from 'vitest';
import { parseBundle, validateManifest, MAX_VERTICES } from './schema';
import { apparitionParams, packParams } from './scene';
import { SAMPLE_FILES } from './starterKit';

const manifest = (over: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  id: 'test-sculpture',
  label: 'Test',
  meshes: [{ kind: 'strip', maxStrips: 10, steps: 16, lanes: 6 }],
  controls: [
    { kind: 'slider', key: 'twist', label: 'Twist', min: 0, max: 2, default: 1 },
    { kind: 'color', key: 'tint', label: 'Tint', default: [255, 0, 0] },
    { kind: 'toggle', key: 'on', label: 'On', default: true },
    { kind: 'select', key: 'mode', label: 'Mode', default: 'b', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
  ],
  ...over,
});

describe('the .apparition manifest', () => {
  it('accepts both sample bundles', () => {
    for (const files of Object.values(SAMPLE_FILES)) {
      const { bundle, issues } = parseBundle(files);
      expect(issues).toEqual([]);
      expect(bundle?.manifest.meshes.length).toBeGreaterThan(0);
    }
  });

  it('reports every problem in the manifest', () => {
    const { manifest: m, issues } = validateManifest(manifest({
      schemaVersion: 2,
      id: 'Bad Id',
      meshes: [],
      controls: [{ kind: 'slider', key: 'orbit', min: 0, max: 1 }, { kind: 'knob', key: 'x' }],
      glass: { enabled: '$missing' },
    }));
    expect(m).toBeUndefined();
    const text = issues.map((i) => i.message).join('\n');
    expect(text).toContain('schemaVersion');
    expect(text).toContain('id must be');
    expect(text).toContain('declares no meshes');
    expect(text).toContain('used by the stage controls');
    expect(text).toContain('kind must be slider');
    expect(text).toContain('"$missing" names no control');
  });

  it('holds the vertex, mesh and control caps', () => {
    const big = validateManifest(manifest({ meshes: [{ kind: 'strip', maxStrips: 16384, steps: 192, lanes: 33 }] }));
    expect(big.issues[0].message).toContain(MAX_VERTICES.toLocaleString('en-US'));
    // Eight meshes and 64 controls: the caps the core holds.
    expect(validateManifest(manifest({ meshes: Array.from({ length: 8 }, () => ({})) })).issues).toEqual([]);
    const nine = validateManifest(manifest({ meshes: Array.from({ length: 9 }, () => ({})) }));
    expect(nine.issues.some((i) => i.message.includes('limit is 8'))).toBe(true);
    expect(validateManifest(manifest({ controls: Array.from({ length: 64 }, (_, i) => ({ kind: 'toggle', key: `t${i}` })) })).issues).toEqual([]);
    const many = validateManifest(manifest({ controls: Array.from({ length: 65 }, (_, i) => ({ kind: 'toggle', key: `t${i}` })) }));
    expect(many.issues.some((i) => i.message.includes('limit is 64'))).toBe(true);
  });

  it('points a JSON syntax error at its line', () => {
    const { issues } = parseBundle({ manifest: '{\n  "id": "x",\n  oops\n}', mesh: 'fn weave() {}' });
    expect(issues[0].file).toBe('manifest.json');
    expect(issues[0].line).toBe(3);
  });

  it('requires mesh.wgsl', () => {
    const { issues } = parseBundle({ manifest: JSON.stringify(manifest()), mesh: '  ' });
    expect(issues).toEqual([{ file: 'mesh.wgsl', line: 0, column: 0, message: 'is missing or empty' }]);
  });
});

describe('a bundle as a Forge scene', () => {
  const bundle = parseBundle({ manifest: JSON.stringify(manifest({
    meshes: [{ kind: 'strip', maxStrips: 10, steps: 16, lanes: 6, count: 'on', material: { albedo: '$tint', glow: '$twist' } }],
    glass: { enabled: '$on', core: 'blobs' },
  })), mesh: 'fn weave(strip: u32, t: f32) -> Strand { return Strand(vec3f(0.0), 0.0, vec3f(0.0), 0.0); }' }).bundle!;

  it('packs the controls into kernel slots in order', () => {
    const packed = packParams(bundle.manifest, { twist: 5, mode: 'a', on: false });
    expect(packed[0]).toBe(2);
    expect(packed[1]).toEqual([1, 0, 0]);
    expect(packed[2]).toBe(0);
    expect(packed[3]).toBe(0);
  });

  it('resolves control references and the glass core', () => {
    const { forge } = apparitionParams(bundle, { twist: 1.5, tint: [0, 255, 0] }) as { forge: any };
    const producer = forge.producers.find((p: any) => p.kind === 'apparition');
    expect(producer.meshes[0]).toMatchObject({ count: 10, material: { albedo: [0, 1, 0], glow: 1.5 } });
    expect(forge.producers[0]).toMatchObject({ kind: 'matter', millCore: 2 });
    const off = apparitionParams(bundle, { on: false }).forge as any;
    expect(off.producers.some((p: any) => p.kind === 'matter')).toBe(false);
    expect(off.producers[0].meshes[0].count).toBe(0);
  });

  it('adds the stage controls to the camera', () => {
    const { forge } = apparitionParams(bundle, { lens: 85, orbit: 0 }) as { forge: any };
    expect(forge.camera.focalLength).toBe(85);
    expect(forge.camera.position[0]).toBeCloseTo(0);
  });
});

describe('engine capabilities a bundle declares', () => {
  const bundleWith = (over: Record<string, unknown>) => {
    const { manifest: m, issues } = validateManifest(manifest(over));
    expect(issues).toEqual([]);
    return { manifest: m!, mesh: SAMPLE_FILES[Object.keys(SAMPLE_FILES)[0] as keyof typeof SAMPLE_FILES].mesh, field: '' } as any;
  };

  it('adds nothing for a bundle that declares none', () => {
    const { forge } = apparitionParams(bundleWith({}), {}) as { forge: any };
    expect(forge.smoke).toBeUndefined();
    expect(forge.producers.some((p: any) => p.kind === 'cloth')).toBe(false);
  });

  it('turns on the shared fluid, stirred by Conduct fingers, and hangs cloth', () => {
    const b = bundleWith({ capabilities: ['fluid', 'cloth'], stage: { smoke: { density: 1.2 }, cloth: [{ position: [0, 2, 0], pin: 'corners' }] } });
    const live = { emitters: [{ x: 0.5, y: 0, z: 0, vx: 1, vy: 0, force: 1, color: null }], shake: 0 } as any;
    const { forge } = apparitionParams(b, {}, live) as { forge: any };
    expect(forge.smoke).toMatchObject({ density: 1.2 });
    expect(forge.smoke.impulses).toHaveLength(1);
    expect(forge.smoke.impulses[0].velocity[0]).toBe(2);
    expect(forge.producers.find((p: any) => p.kind === 'cloth')).toMatchObject({ position: [0, 2, 0], pin: 'corners' });
  });

  it('reports an unknown capability and a sheet without a position', () => {
    const { issues } = validateManifest(manifest({ capabilities: ['teleport'], stage: { cloth: [{ size: [1, 1] }] } }));
    expect(issues.map((i) => i.message).join(' ')).toMatch(/teleport/);
    expect(issues.map((i) => i.message).join(' ')).toMatch(/stage.cloth\[0\]/);
  });
});
