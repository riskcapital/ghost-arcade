import { describe, expect, it } from 'vitest';
import { STAGE_SHADER_ID, cannotAdd, duplicateInstance, migrateStage, placeUpdate, stageDef, stageInstances, stageParams, stageSystems, writeInstances } from './apparitionStage';
import { getShaderDef, isNativeReadyGpuShaderId } from '$lib/renderer/gpuShaderCatalog';
import { loomParams } from './cathedralLoom';

describe('Apparition Stage', () => {
  it('is a layer of its own, so every saved single-system layer is untouched', () => {
    expect(getShaderDef(STAGE_SHADER_ID)).toBe(stageDef);
    expect(isNativeReadyGpuShaderId(STAGE_SHADER_ID)).toBe(true);
    // A Loom layer's scene carries no stage keys.
    const loom = loomParams({}).forge;
    expect(loom.producers.some((p: Record<string, unknown>) => 'place' in p || 'heroLight' in p)).toBe(false);
    expect('rig' in loom.camera).toBe(false);
  });

  it('places each system, points it at its own lamp and merges the lights', () => {
    const { forge } = stageParams({ ...stageDef.defaultParams, stage2System: 'forge-loom' });
    const kinds = forge.producers.map((p: any) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(['orrery', 'tectonic', 'loom']));
    const orrery = forge.producers.find((p: any) => p.kind === 'orrery');
    const tectonic = forge.producers.find((p: any) => p.kind === 'tectonic');
    const loom = forge.producers.find((p: any) => p.kind === 'loom');
    // Each glass core follows its own mesh in the shared local frame.
    expect(orrery.place.position).toEqual([0, 0, 0]);
    expect(tectonic.place.position).toEqual([2.2, 0, -0.4]);
    expect(loom.place.position).toEqual([-2.2, 0, -0.4]);
    const cores = forge.producers.filter((p: any) => p.kind === 'matter');
    expect(cores.map((p: any) => p.place)).toEqual([orrery.place, tectonic.place, loom.place]);
    expect(new Set(cores.map((p: any) => p.stageCore)).size).toBe(3);
    expect(tectonic.heroLight).toBe(3);
    expect(loom.heroLight).toBe(6);
    expect(forge.lights).toHaveLength(9);
    // Placed lights move with their system.
    expect(forge.lights[4].position[0]).toBeCloseTo(-2.7 + 2.2, 4);
  });

  it('frames the stage with a rig: four switchable angles, rack focus, dolly points', () => {
    const { forge } = stageParams({ ...stageDef.defaultParams, rig: 'dolly', cameraAngle: 2.5 });
    expect(forge.camera.rig.angles).toHaveLength(4);
    expect(forge.camera.rig.angle).toBe(2.5);
    expect(forge.camera.rig.kind).toBe('dolly');
    expect(forge.camera.rig.points.length).toBeGreaterThanOrEqual(4);
    expect(forge.camera.rig.rackFocus).toBe(true);
  });

  it('reads Studio-authored systems before the slot controls, and drops unknown ones', () => {
    const systems = stageSystems({ systems: [{ system: 'forge-bloom', place: { position: [0, 0, 1], turn: 45, scale: 1.5 } }, { system: 'nope', place: { position: [0, 0, 0], turn: 0, scale: 1 } }] });
    expect(systems.map((s) => s.system)).toEqual(['forge-bloom']);
    expect(stageSystems({ stage0System: '', stage1System: '' })).toEqual([]);
  });
});

it('moves the glass owner in all three axes without moving its neighbor relative to the camera',()=>{
  const base=stageParams().forge;
  const moved=stageParams({stage0X:1,stage0Y:0.6,stage0Z:-0.5}).forge;
  const relative=(s:any)=>s.producers.find((p:any)=>p.kind==='tectonic').place.position.map((x:number,i:number)=>x-s.camera.position[i]);
  relative(moved).forEach((v:number,i:number)=>expect(v).toBeCloseTo(relative(base)[i]));
  expect(moved.camera.position[0]).toBeCloseTo(base.camera.position[0]-1);
  expect(moved.camera.position[1]).toBeCloseTo(base.camera.position[1]-0.6);
  expect(moved.camera.position[2]).toBeCloseTo(base.camera.position[2]+0.5);
});

it('previews a draft beside its siblings without mutating the live stage',()=>{
  const params={stage2System:'_draft',stage2Y:1.2};
  const draft={id:'_draft',scene:{forge:{producers:[{kind:'apparition'}]}}};
  const preview=stageParams(params,null,draft).forge;
  expect(preview.producers.find((p:any)=>p.kind==='apparition').place.position[1]).toBe(1.2);
  expect(preview.producers.some((p:any)=>p.kind==='orrery')).toBe(true);
  expect(stageParams(params).forge.producers.some((p:any)=>p.kind==='apparition')).toBe(false);
});

it('keeps all four cores on their meshes across owner rotation, scaling and hiding', () => {
  const params = {
    stage0Turn: 90, stage0Scale: 2, stage0X: 1,
    stage1Turn: 135, stage1Scale: 0.5,
    stage2System: 'forge-loom', stage3System: 'forge-bloom',
  };
  for (const hidden of [false, true]) {
    const { producers } = stageParams({ ...params, stage0Hidden: hidden }).forge;
    const cores = producers.filter((p: any) => p.kind === 'matter');
    expect(cores).toHaveLength(hidden ? 3 : 4);
    for (const core of cores) {
      const kind = core.stageCore.split('#')[0].replace('forge-', '');
      const mesh = producers.find((p: any) => p.kind === (kind === 'bloom' ? 'flora' : kind));
      expect(core.place).toEqual(mesh.place);
    }
    expect(cores[0].place.scale).toBe(1);
    if (!hidden) expect(cores[1].place).toMatchObject({ scale: 0.25, rotationY: 45 });
  }
});

it('keeps full glass resolution by default and forwards explicit budget choices', () => {
  expect(stageParams().forge.secondaryGlass).toBe('full');
  for (const secondaryGlass of ['medium', 'low', 'auto']) {
    expect(stageParams({ secondaryGlass }).forge.secondaryGlass).toBe(secondaryGlass);
  }
});

it('retains the glass response when Mill is a secondary stage object', () => {
  expect(stageParams({ stage1System: 'forge-mill' }).forge.optics.reactiveGlass).toBe(true);
  expect(stageParams({ stage1System: 'forge-mill', stage1Hidden: true }).forge.optics.reactiveGlass).toBe(false);
});

it('keeps stable core IDs for duplicate systems when slot 0 is hidden', () => {
  const both = stageParams({ stage0System: 'forge-mill', stage1System: 'forge-mill' }).forge;
  const bothCores = both.producers.filter((p: any) => p.kind === 'matter').map((p: any) => p.stageCore);
  expect(bothCores).toEqual(['forge-mill#slot-0', 'forge-mill#slot-1']);
  const hidden = stageParams({ stage0System: 'forge-mill', stage0Hidden: true, stage1System: 'forge-mill' }).forge;
  const hiddenCores = hidden.producers.filter((p: any) => p.kind === 'matter').map((p: any) => p.stageCore);
  expect(hiddenCores).toEqual(['forge-mill#slot-1']);
});

describe('Stage instances', () => {
  const at = (m: number[], v: number[]) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r]);

  it('migrates legacy slots once into ordered records without moving anything', () => {
    const legacy = { stage0X: 1, stage0Y: 0.6, stage1System: 'forge-loom', stage1Hidden: true, stage2System: 'forge-bloom' };
    const migrated = migrateStage(legacy)!;
    expect(migrated.systems.map((s) => [s.id, s.system, s.slot, !!s.hidden])).toEqual([
      ['slot-0', 'forge-orrery', 0, false],
      ['slot-1', 'forge-loom', 1, true],
      ['slot-2', 'forge-bloom', 2, false],
    ]);
    const after = { ...legacy, ...writeInstances(migrated.systems) };
    expect(migrateStage(after)).toBeNull();
    expect(stageParams(after).forge).toEqual(stageParams(legacy).forge);
    // Automation on the old slot keys still drives the migrated object.
    const automated = stageParams({ ...after, stage0Y: 2 }).forge;
    const orrery = automated.producers.find((p: any) => p.kind === 'orrery');
    expect(orrery.place.position[1]).toBe(0);
    expect(automated.camera.position[1]).toBeCloseTo(stageParams(after).forge.camera.position[1] - 1.4);
  });

  it('writes a slot-bound move to its slot keys and a free object to its record', () => {
    const p = { ...writeInstances(migrateStage({})!.systems) };
    const moved = placeUpdate(p, 'slot-0', { position: [1, 0.6, -0.5], pitch: 20 });
    expect(moved).toMatchObject({ stage0X: 1, stage0Y: 0.6, stage0Z: -0.5 });
    const list = stageInstances({ ...p, ...moved });
    expect(list[0].place).toMatchObject({ position: [1, 0.6, -0.5], pitch: 20 });
    const dup = duplicateInstance(list, 'slot-1')!;
    expect(dup.map((s) => s.id)).toEqual(['slot-0', 'slot-1', 'obj-3']);
    expect(dup[2].slot).toBeUndefined();
    const free = { ...p, ...moved, ...writeInstances(dup) };
    const freeMove = placeUpdate(free, 'obj-3', { position: [0, 2, 0] });
    expect(Object.keys(freeMove)).toEqual(['systems']);
    expect(stageInstances({ ...free, ...freeMove })[2].place.position).toEqual([0, 2, 0]);
  });

  it('keeps a duplicate independent of its original', () => {
    const list = stageInstances({ systems: [{ id: 'a', system: 'forge-bloom', params: { petals: 3 }, place: { position: [0, 0, 0], turn: 0, scale: 1 } }] });
    const dup = duplicateInstance(list, 'a')!;
    (dup[1].params as Record<string, unknown>).petals = 9;
    expect(list[0].params).toEqual({ petals: 3 });
    expect(dup[1].place.position[0]).toBe(1.5);
  });

  it('keeps unreadable records as recoverable placeholders and never renders them', () => {
    const p = { systems: [{ id: 'x', system: 'forge-bloom', place: { position: ['a'] } }, { system: 'forge-loom', place: { position: [0, 0, 0], turn: 0, scale: 1 } }] };
    const list = stageInstances(p);
    expect(list[0].broken).toBe('Unreadable placement');
    expect(list[1].id).toBe('sys-1');
    expect(stageSystems(p).map((s) => s.system)).toEqual(['forge-loom']);
  });

  it('refuses a ninth object, a second single-instance built-in, and a nested stage while allowing multiple Optical Lenses', () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({
      id: `o-${i}`,
      system: 'forge-lens',
      place: { position: [i * 0.5, 0, 0] as [number, number, number], turn: 0, scale: 1 },
    }));
    expect(cannotAdd(eight, 'apparition:x')).toMatch(/already holds 8/);
    expect(cannotAdd(eight.slice(0, 2), 'forge-lens')).toBeNull();
    const list = stageInstances({ stage2System: 'forge-loom', stage3System: 'forge-bloom' });
    expect(cannotAdd(list.slice(0, 2), 'forge-orrery')).toMatch(/once per Stage/);
    expect(cannotAdd([], STAGE_SHADER_ID)).toMatch(/another Stage/);
  });

  it('keeps glass, lamp and mesh attached at X=1, Y=0.6, Z=-0.5, turn 45°, scale 1.5 and with pitch and roll', () => {
    const place = { position: [1, 0.6, -0.5], turn: 45, scale: 1.5, pitch: 30, roll: -15 };
    const p = { systems: [
      { id: 'a', system: 'forge-tectonic', place: { position: [0, 0, 0], turn: 0, scale: 1 } },
      { id: 'b', system: 'forge-loom', place },
    ] };
    const { producers, lights } = stageParams(p).forge;
    const loom = producers.find((q: any) => q.kind === 'loom');
    const core = producers.find((q: any) => q.stageCore === 'forge-loom#b');
    expect(core.place).toEqual(loom.place);
    expect(loom.place.matrix).toHaveLength(16);
    const own = loomParams({}).forge;
    const lamp = own.lights[0].position;
    const placed = lights[loom.heroLight].position;
    at(loom.place.matrix, lamp).forEach((c: number, i: number) => expect(placed[i]).toBeCloseTo(c, 4));
    // Same answer when the stage owner itself is placed: everything moves together.
    const moved = stageParams({ systems: [{ ...p.systems[0], place: { position: [2, 0, 1], turn: 30, scale: 1 } }, p.systems[1]] }).forge;
    const rel = (f: any) => {
      const q = f.producers.find((x: any) => x.kind === 'loom').place.matrix;
      return at(q, [0, 1, 0]).map((c: number, i: number) => c - f.camera.position[i]);
    };
    const d = (v: number[]) => Math.hypot(...v);
    expect(d(rel(moved))).toBeCloseTo(d(rel(stageParams(p).forge)), 4);
  });

  it('keeps sibling objects frozen in camera view space when the volume owner pitches, turns, and rolls', () => {
    // Replicate native-renderer/src/ghost_forge/camera.rs::Camera::view verbatim:
    // rotation_z(-roll) * look_at(position, target, [0, 1, 0])
    const viewPoint = (cam: { position: number[]; target: number[]; roll: number }, pt: number[]) => {
      const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
      const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const norm = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]); return v.map((x) => x / l); };
      const f = norm(sub(cam.target, cam.position));
      const s = norm(cross(f, [0, 1, 0]));
      const u = cross(s, f);
      const rel = sub(pt, cam.position);
      const vx0 = dot(s, rel);
      const vy0 = dot(u, rel);
      const vz = -dot(f, rel);
      const r = (cam.roll * Math.PI) / 180;
      const c = Math.cos(r);
      const sn = Math.sin(r);
      // rotation_z(-r) on (vx0, vy0): (c*vx0 + sn*vy0, -sn*vx0 + c*vy0)
      return [c * vx0 + sn * vy0, -sn * vx0 + c * vy0, vz];
    };

    const sibling = { id: 'sib', system: 'forge-tectonic', place: { position: [2.2, 0.3, -0.4], turn: 15, scale: 1 } };
    const baseline = stageParams({
      systems: [
        { id: 'own', system: 'forge-orrery', place: { position: [0, 0, 0], turn: 0, pitch: 0, roll: 0, scale: 1 } },
        sibling,
      ],
    }).forge;
    const rotated = stageParams({
      systems: [
        { id: 'own', system: 'forge-orrery', place: { position: [0.4, -0.2, 0.5], turn: 55, pitch: 38, roll: -47, scale: 1 } },
        sibling,
      ],
    }).forge;

    const sibMatA = baseline.producers.find((q: any) => q.kind === 'tectonic').place.matrix;
    const sibMatB = rotated.producers.find((q: any) => q.kind === 'tectonic').place.matrix;
    for (const localPt of [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
      const a = viewPoint(baseline.camera, at(sibMatA, localPt));
      const b = viewPoint(rotated.camera, at(sibMatB, localPt));
      for (let i = 0; i < 3; i++) expect(b[i]).toBeCloseTo(a[i], 3);
    }
  });
});
