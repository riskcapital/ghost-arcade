import { describe, expect, it, vi } from 'vitest';

vi.mock('./signalBusSources', () => ({ setPencilSignal: () => {} }));

import { receiveLiveInput } from './liveInput';
import { emittersFromInput, liveEmittersFor, LIVE_EMITTER_TIMEOUT_MS } from './liveEmitters';
import { buildSmoke3DNativeComputeGraph } from '../renderer/webgpu3DSmoke';

const decode = (b64: string) => new Float32Array(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);

describe('Touch Stage emitters', () => {
  it('turns the Pencil and fingers into points in the volume, and tilt into wind', () => {
    const set = emittersFromInput({
      tool: 'smoke', color: [1, 0, 0],
      pencil: { x: 1, y: 0, pressure: 0.7, alt: Math.PI / 2, az: 0, vx: 0.5, vy: 0, down: true, hover: false },
      touches: [{ id: 1, x: 0.5, y: 0.5, vx: 0, vy: -1, force: 0.5, radius: 0.02 }],
      imu: { roll: Math.PI / 2, pitch: 0, yaw: 0, ax: 0, ay: 0, az: 0, shake: 0 },
    });
    expect(set.emitters).toHaveLength(2);
    expect(set.emitters[0]).toMatchObject({ x: 1, y: 1, z: 1, vx: 1, force: 0.7, color: [1, 0, 0] });
    expect(set.emitters[1]).toMatchObject({ x: 0, y: 0, z: 0, vy: 2 });
    expect(set.wind![0]).toBeCloseTo(1.5);
    expect(emittersFromInput({ tool: 'smoke', touches: [], pencil: { x: 0, y: 0, pressure: 0, alt: 1, az: 0, vx: 0, vy: 0, down: false, hover: true } }).emitters).toHaveLength(0);
  });

  it('follows only the layer named, and lets go after a quiet moment', () => {
    const clock = performance.now();
    receiveLiveInput({ type: 'studio_live_input', tool: 'smoke', targetLayerId: 'L1', touches: [{ id: 1, x: 0.2, y: 0.2 }] });
    expect(liveEmittersFor('L1', clock)?.emitters).toHaveLength(1);
    expect(liveEmittersFor('L2', clock)).toBeNull();
    expect(liveEmittersFor('L1', clock + LIVE_EMITTER_TIMEOUT_MS + 1)).toBeNull();
  });

  it('puts the fingers into the smoke graph in place of the ring, and fires every frame', () => {
    const live = emittersFromInput({ tool: 'smoke', color: [0, 1, 0], touches: [{ id: 1, x: 0.25, y: 0.75, vx: 0, vy: 0, force: 1, radius: 0.02 }] });
    const graph = buildSmoke3DNativeComputeGraph({ sourceId: 's', width: 640, height: 360, time: 1, state: null, live });
    const emitters = decode(graph.config.buffers.find((b) => b.id.endsWith(':emitters'))!.initial_b64!);
    expect(emitters[0]).toBeCloseTo(0.25);
    expect(emitters[1]).toBeCloseTo(0.25);
    expect([emitters[4], emitters[5], emitters[6]]).toEqual([0, 1, 0]);
    expect(emitters[12 + 7]).toBe(0);
    const sim = graph.config.buffers.find((b) => b.id.endsWith(':sim-uniform'))!.initial_b64!;
    expect(new Uint32Array(Uint8Array.from(atob(sim), (c) => c.charCodeAt(0)).buffer)[3]).toBe(1);
  });
});

import { forgeMatterParams, liveMatterFields } from '../forge/forgeMatter';
describe('Touch Stage on the liquid', () => {
  const e = (x: number, y: number, force: number) => ({ x, y, z: 0, vx: 0, vy: 0, force, color: null });
  it('moves the spout under the Pencil, flows with pressure and stops when lifted', () => {
    expect(liveMatterFields({ tool: 'pour', wind: null, emitters: [e(0.5, 0.5, 1)] }, 1)).toEqual({ pourAt: [0.45, -0.45], pour: 1.7 });
    expect(liveMatterFields({ tool: 'pour', wind: null, emitters: [] }, 1)).toEqual({ pour: 0 });
  });
  it('pushes or spins the pool under each finger, and tilt sloshes it', () => {
    const push = liveMatterFields({ tool: 'sculpt', wind: [1.5, 0], emitters: [e(0, 0, 0.6), e(1, 1, 0)] }, 1);
    expect(push.forces).toHaveLength(2);
    expect((push.forces as any[])[0]).toMatchObject({ kind: 'attract', position: [0, 0.3, -0], strength: -120 });
    expect((push.tilt as number[])[0]).toBeCloseTo(9.8);
    const spin = liveMatterFields({ tool: 'vortex', wind: null, emitters: [e(0, 0, 0.5)] }, 1);
    expect((spin.forces as any[])[0]).toMatchObject({ kind: 'vortex', strength: 60 });
    const matter = (forgeMatterParams({ preset: 'gold-pour' }, null, null, { tool: 'pour', wind: null, emitters: [e(0, 0, 0.5)] }).forge.producers as any[]).find((p) => p.kind === 'matter');
    expect(matter.pourAt).toEqual([0, -0]);
    expect(forgeMatterParams({ preset: 'gold-pour' }, null, null, null).forge.producers).toEqual(forgeMatterParams({ preset: 'gold-pour' }).forge.producers);
  });
});

import { liveSplatPointer } from './liveEmitters';
import { liveSpotlight } from '../splat/splatForge';
describe('Touch Stage on a splat', () => {
  const e = (x: number, y: number) => ({ x, y, z: 0, vx: 0, vy: 0, force: 1, color: null });
  const own = { x: 0.5, y: 0.5, active: false, down: false };
  it('the first finger sculpts the cloud with the chosen interaction', () => {
    expect(liveSplatPointer({ tool: 'vortex', wind: null, emitters: [e(1, 1)] }, own)).toEqual({ pointer: { x: 1, y: 0, active: true, down: true }, pointerMode: 'swirl' });
    expect(liveSplatPointer({ tool: 'smoke', wind: null, emitters: [e(1, 1)] }, own)).toEqual({ pointer: own });
    expect(liveSplatPointer(null, own)).toEqual({ pointer: own });
  });
  it('the spotlight follows the finger round the subject', () => {
    expect(liveSpotlight({ tool: 'spotlight', wind: null, emitters: [e(-1, 1)] })).toEqual({ azimuth: -180, elevation: 85 });
    expect(liveSpotlight({ tool: 'attract', wind: null, emitters: [e(0, 0)] })).toBeNull();
  });
});
