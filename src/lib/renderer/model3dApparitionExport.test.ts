import { describe, it } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadModel3DNativeMesh } from './model3dNative';
import { createDefaultModel3DContent, createLayer, type Layer } from '../types';
import { model3dApparitionParams } from './model3dApparition';

/**
 * Review stills input (GA_AU_EXPORT=<dir> <file.glb>): the mesh exactly as
 * the app sends it (`upload_forge_model`) and the scene for each finish, for
 * ghost_forge's `au_stills`.
 */
describe('Apparition model export', () => {
  it('writes the mesh and scenes', async () => {
    const dir = process.env.GA_AU_EXPORT;
    const file = process.env.GA_AU_GLB;
    if (!dir || !file) return;
    mkdirSync(dir, { recursive: true });
    // three's FileLoader reports progress with the DOM's ProgressEvent.
    const g = globalThis as { ProgressEvent?: unknown };
    g.ProgressEvent ??= class extends Event {
      lengthComputable: boolean; loaded: number; total: number;
      constructor(type: string, init: { lengthComputable?: boolean; loaded?: number; total?: number } = {}) {
        super(type); this.lengthComputable = !!init.lengthComputable; this.loaded = init.loaded ?? 0; this.total = init.total ?? 0;
      }
    };
    const bytes = readFileSync(file);
    const url = `data:model/gltf-binary;base64,${bytes.toString('base64')}`;
    const mesh = await loadModel3DNativeMesh(url, 'glb');
    writeFileSync(join(dir, 'model-vertices.bin'), Buffer.from(mesh.buffer.buffer, mesh.buffer.byteOffset, mesh.buffer.byteLength));
    writeFileSync(join(dir, 'model-indices.bin'), Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength));
    const layer = createLayer('model', 'model', 'model3d') as Layer;
    layer.model3dContent = {
      ...createDefaultModel3DContent(),
      modelData: url.slice(0, 32),
      camera: { ...createDefaultModel3DContent().camera, orbitY: 28, orbitX: 6, distance: 8.2, fov: 38 },
      keyLightAzimuth: 50, keyLightElevation: 42, rimIntensity: 1.2, apparitionStage: true, apparitionHaze: 0.45, apparitionFocus: 0.35,
    };
    const scenes: Record<string, unknown> = {};
    for (const finish of ['own', 'chrome', 'glass', 'coat-metal', 'brass', 'porcelain'] as const) {
      scenes[finish] = model3dApparitionParams({ ...layer, model3dContent: { ...layer.model3dContent!, apparitionFinish: finish } } as Layer);
    }
    writeFileSync(join(dir, 'model-scenes.json'), JSON.stringify({ vertexCount: mesh.vertexCount, indexCount: mesh.indexCount, parts: Array.from(mesh.parts ?? []), sourceId: 'gpu:model:model3d', scenes }));
  }, 120_000);
});
