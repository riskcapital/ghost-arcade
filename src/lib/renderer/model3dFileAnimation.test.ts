import { describe, expect, it } from 'vitest';
import { MODEL3D_VERTEX_VEC4S, loadModel3DNativeMesh } from './model3dNative';

/**
 * Model3D File Animation on the native renderer: the file's own clips are
 * posed on the CPU into the vertex buffer the core draws.
 */

// A one-triangle glTF with two clips: the node slides +X over 1 s, and a
// morph target lifts the top vertex over 1 s.
function animatedGltf(): string {
  const f32 = (values: number[]) => new Uint8Array(new Float32Array(values).buffer);
  const parts = [
    f32([0, 0, 0, 1, 0, 0, 0, 1, 0]), // positions
    f32([0, 0, 1, 0, 0, 1, 0, 0, 1]), // normals
    f32([0, 0, 0, 0, 0, 0, 0, 1, 0]), // morph: top vertex +1 y
    f32([0, 1]), // times
    f32([0, 0, 0, 2, 0, 0]), // translation keys
    f32([0, 1]), // morph weight keys
  ];
  const offsets: number[] = [];
  let length = 0;
  for (const part of parts) { offsets.push(length); length += part.byteLength; }
  const bin = new Uint8Array(length);
  parts.forEach((part, i) => bin.set(part, offsets[i]));
  const view = (i: number) => ({ buffer: 0, byteOffset: offsets[i], byteLength: parts[i].byteLength });
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, targets: [{ POSITION: 2 }] }], weights: [0] }],
    buffers: [{ byteLength: length, uri: `data:application/octet-stream;base64,${Buffer.from(bin).toString('base64')}` }],
    bufferViews: parts.map((_, i) => view(i)),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0, 1, 0] },
      { bufferView: 3, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 4, componentType: 5126, count: 2, type: 'VEC3' },
      { bufferView: 5, componentType: 5126, count: 2, type: 'SCALAR' },
    ],
    animations: [
      { name: 'slide', channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }], samplers: [{ input: 3, output: 4 }] },
      { name: 'lift', channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }], samplers: [{ input: 3, output: 5 }] },
    ],
  };
  return `data:model/gltf+json;base64,${Buffer.from(JSON.stringify(gltf)).toString('base64')}`;
}

// three's FileLoader reports progress with ProgressEvent, which Node lacks.
if (typeof (globalThis as { ProgressEvent?: unknown }).ProgressEvent === 'undefined') {
  (globalThis as { ProgressEvent?: unknown }).ProgressEvent = class extends Event {
    lengthComputable: boolean; loaded: number; total: number;
    constructor(type: string, init: { lengthComputable?: boolean; loaded?: number; total?: number } = {}) {
      super(type);
      this.lengthComputable = !!init.lengthComputable; this.loaded = init.loaded ?? 0; this.total = init.total ?? 0;
    }
  };
}

const stride = MODEL3D_VERTEX_VEC4S * 4;
const vertex = (buffer: Float32Array, i: number) => [buffer[i * stride], buffer[i * stride + 1], buffer[i * stride + 2]];

describe('Model3D file animation (native)', () => {
  it('poses the file clips into the vertex buffer', async () => {
    const mesh = await loadModel3DNativeMesh(animatedGltf(), 'glb');
    expect(mesh.animator?.clipCount).toBe(2);
    expect(mesh.animator?.duration).toBeCloseTo(1);
    const rest = [0, 1, 2].map((i) => vertex(mesh.buffer, i));

    const half = mesh.animator!.pose(0.5);
    const posed = [0, 1, 2].map((i) => vertex(half, i));
    // The node slid +1 unit (rest bounds were 1 unit wide → 4 normalized units per unit).
    expect(posed[0][0] - rest[0][0]).toBeCloseTo(4, 3);
    expect(posed[1][0] - rest[1][0]).toBeCloseTo(4, 3);
    // The morph lifted the top vertex half a unit; the others stay level.
    expect(posed[2][1] - rest[2][1]).toBeCloseTo(2, 3);
    expect(posed[0][1] - rest[0][1]).toBeCloseTo(0, 3);
    // Normals stay unit length after the rebuild.
    const nz = half[4 + 2];
    expect(Math.hypot(half[4], half[5], nz)).toBeCloseTo(1, 4);

    // Back to the start pose.
    const start = [0, 1, 2].map((i) => vertex(mesh.animator!.pose(0), i));
    for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) expect(start[i][k]).toBeCloseTo(rest[i][k], 4);
  });

  it('leaves models without clips static', async () => {
    const plain = animatedGltf().replace(/^data:model\/gltf\+json;base64,/, '');
    const json = JSON.parse(Buffer.from(plain, 'base64').toString());
    delete json.animations;
    const mesh = await loadModel3DNativeMesh(`data:model/gltf+json;base64,${Buffer.from(JSON.stringify(json)).toString('base64')}`, 'glb');
    expect(mesh.animator).toBeNull();
  });
});
