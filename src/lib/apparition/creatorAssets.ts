/**
 * Standalone 3D Asset Registry for the 3D Specter Creator:
 * lets artists load `.glb`/`.gltf`/`.obj`/`.fbx` models and `.ply`/`.splat`
 * Gaussian Splats directly inside the Creator (no dummy project layers needed!).
 *
 * Models parse through `loadModel3DNativeMesh` and upload directly to the
 * native core's shared `forge_models::STORE` via `upload_forge_model`, so they
 * render immediately in both the live Creator preview and any saved Specter.
 * Splats pass their disk path straight to Forge's native `splat` producer.
 */
import { get, writable } from 'svelte/store';
import { getPathForFile } from '$lib/bridge';
import { submitNativeRendererCommands, type RendererCommand } from '$lib/api/native-renderer';
import { loadModel3DNativeMesh, type Model3DNativeMesh } from '$lib/renderer/model3dNative';
import type { Model3DFormat } from '$lib/types';

export interface CreatorAsset {
  id: string;
  kind: 'model' | 'splat';
  name: string;
  /** `forge_models` source_id for models, or disk path for splats. */
  sourceId: string;
  filePath?: string;
  format?: Model3DFormat;
  diagonal?: number;
  uploaded?: boolean;
}

const STORAGE_KEY = 'ga.apparition.creatorAssets.v1';
const uploadedIds = new Set<string>();
const uploadingIds = new Set<string>();
const textureSeqs = new Map<string, number>();

function loadPersisted(): CreatorAsset[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.id === 'string' && typeof x.kind === 'string') : [];
  } catch {
    return [];
  }
}

function savePersisted(list: CreatorAsset[]) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(-32)));
    }
  } catch {
    /* ignore storage quota errors */
  }
}

export const creatorAssets = writable<CreatorAsset[]>(loadPersisted());

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function inferModelFormat(fileName: string): Model3DFormat {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.gltf')) return 'gltf';
  if (lower.endsWith('.obj')) return 'obj';
  if (lower.endsWith('.fbx')) return 'fbx';
  return 'glb';
}

async function uploadMeshToForge(sourceId: string, mesh: Model3DNativeMesh): Promise<void> {
  const commands: RendererCommand[] = [
    {
      type: 'upload_forge_model',
      source_id: sourceId,
      vertices_b64: bytesToBase64(new Uint8Array(mesh.buffer.buffer, mesh.buffer.byteOffset, mesh.buffer.byteLength)),
      indices_b64: bytesToBase64(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength)),
      parts: Array.from(mesh.parts ?? []),
    } as unknown as RendererCommand,
  ];
  if (mesh.texture) {
    const seq = (textureSeqs.get(sourceId) ?? 0) + 1;
    textureSeqs.set(sourceId, seq);
    commands.push({
      type: 'upload_source_frame',
      source_id: `${sourceId}:model3d-texture`,
      seq,
      width: mesh.texture.width,
      height: mesh.texture.height,
      rgba_b64: bytesToBase64(mesh.texture.rgba),
    } as unknown as RendererCommand);
  }
  await submitNativeRendererCommands(commands);
  uploadedIds.add(sourceId);
}

/** Load a `.glb`/`.gltf`/`.obj`/`.fbx` File, upload it to Ghost Forge, and register it. */
export async function loadCreatorModelFile(file: File): Promise<CreatorAsset> {
  const format = inferModelFormat(file.name);
  const filePath = getPathForFile(file) || undefined;
  const id = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const sourceId = `creator-model:${id}`;
  const blobUrl = URL.createObjectURL(file);
  try {
    const mesh = await loadModel3DNativeMesh(blobUrl, format);
    await uploadMeshToForge(sourceId, mesh);
    const asset: CreatorAsset = {
      id,
      kind: 'model',
      name: file.name.replace(/\.[^.]+$/, '') || '3D Model',
      sourceId,
      filePath,
      format,
      diagonal: mesh.diagonal,
      uploaded: true,
    };
    creatorAssets.update((list) => {
      const next = [asset, ...list.filter((a) => a.id !== id && (!filePath || a.filePath !== filePath))].slice(0, 32);
      savePersisted(next);
      return next;
    });
    return asset;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/** Register a `.ply` or `.splat` File by its filesystem path for Forge's native splat producer. */
export function loadCreatorSplatFile(file: File): CreatorAsset {
  const filePath = getPathForFile(file);
  if (!filePath) {
    throw new Error('Could not read disk path for this splat file. Open from the desktop app.');
  }
  const id = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const asset: CreatorAsset = {
    id,
    kind: 'splat',
    name: file.name.replace(/\.[^.]+$/, '') || 'Gaussian Splat',
    sourceId: `creator-splat:${id}`,
    filePath,
  };
  creatorAssets.update((list) => {
    const next = [asset, ...list.filter((a) => a.filePath !== filePath)].slice(0, 32);
    savePersisted(next);
    return next;
  });
  return asset;
}

/** Re-upload a persisted 3D model from disk if the native core restarted. */
export function ensureCreatorModelUploaded(asset: CreatorAsset): void {
  if (asset.kind !== 'model' || !asset.filePath) return;
  if (uploadedIds.has(asset.sourceId) || uploadingIds.has(asset.sourceId)) return;
  uploadingIds.add(asset.sourceId);
  const url = asset.filePath.startsWith('file://') ? asset.filePath : `file://${encodeURI(asset.filePath)}`;
  const fmt = asset.format ?? inferModelFormat(asset.filePath);
  void loadModel3DNativeMesh(url, fmt)
    .then((mesh) => uploadMeshToForge(asset.sourceId, mesh))
    .catch(() => { /* file may have been moved; keep entry harmless */ })
    .finally(() => { uploadingIds.delete(asset.sourceId); });
}

/** Resolve `asset:<id>` or `file:<path>` references for `mediaSources.ts`. */
export function resolveCreatorAsset(
  source: string,
  kind: string,
): { id: string; sourceId?: string; diagonal?: number; path?: string } | null {
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('file:')) {
    const path = trimmed.slice(5).trim();
    if (!path) return null;
    return kind === 'splat' ? { id: path.slice(-24), path } : null;
  }
  if (trimmed.startsWith('asset:')) {
    const id = trimmed.slice(6).trim();
    const found = get(creatorAssets).find((a) => a.id === id);
    if (!found) return null;
    if (kind === 'model' && found.kind === 'model') {
      ensureCreatorModelUploaded(found);
      return { id: found.id, sourceId: found.sourceId, diagonal: found.diagonal };
    }
    if (kind === 'splat' && found.kind === 'splat' && found.filePath) {
      return { id: found.id, path: found.filePath };
    }
  }
  return null;
}

export function creatorAssetRef(asset: CreatorAsset): string {
  return `asset:${asset.id}`;
}
