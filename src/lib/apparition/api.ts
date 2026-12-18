/**
 * The main process's bundle store (electron/ipc/apparition.cjs) and the
 * render core's validator (`apparition_validate`), as typed calls.
 */
import { invoke } from '$lib/bridge';
import type { BundleIssue } from './schema';

export interface BundleFiles {
  manifest: string;
  mesh: string;
  field?: string;
  /** The Apparition Studio graph the bundle was compiled from. */
  graph?: string;
  thumbnail?: string;
}

export interface StoredBundle {
  id: string;
  files?: BundleFiles;
  /** The folder could not be read. */
  error?: string;
}

export interface MeshReport {
  vertices: number;
  finite: boolean;
  min: [number, number, number];
  max: [number, number, number];
  at_origin: number;
}

export interface CoreValidation {
  ok: boolean;
  diagnostics: BundleIssue[];
  /** The kernels ran on the GPU and their vertices were read back. */
  tested?: boolean;
  meshes?: MeshReport[];
}

export async function listBundles(): Promise<{ root: string; bundles: StoredBundle[] }> {
  return invoke('apparition_list');
}

export async function readBundle(id: string): Promise<StoredBundle> {
  return invoke('apparition_read', { id });
}

/** Writes the whole bundle at once. `exclusive` refuses to replace an existing id. */
export async function saveBundle(id: string, files: BundleFiles, options: { exclusive?: boolean } = {}): Promise<void> {
  await invoke('apparition_save', { id, files, exclusive: options.exclusive === true });
}

export async function deleteBundle(id: string): Promise<boolean> {
  return invoke('apparition_delete', { id });
}

export async function openBundlesFolder(): Promise<void> {
  await invoke('apparition_open_folder');
}

/** A dropped `.apparition` file or bundle folder's files. */
export async function readArchive(path: string): Promise<BundleFiles> {
  return invoke('apparition_read_archive', { path });
}

/** Ask for a `.apparition` file; null when the dialog is cancelled. */
export async function pickArchive(): Promise<BundleFiles | null> {
  return invoke('apparition_pick_import');
}

export async function exportBundle(id: string): Promise<string | null> {
  return invoke('apparition_export', { id });
}

/**
 * Check a producer's kernels in the render core. With `test`, the core
 * also runs them on its GPU and reads the geometry back. Null when the
 * core is not running.
 */
/** A Custom Magic block's 2D effect code, checked by the core the way the effects chain compiles it. */
export async function checkFxInCore(code: string): Promise<CoreValidation | null> {
  const result = await invoke<CoreValidation | null>('native_renderer_apparition_validate', { fxCheck: code }).catch(() => null);
  return result && typeof result === 'object' && Array.isArray(result.diagnostics) ? result : null;
}

export async function validateInCore(producer: Record<string, unknown>, test = false): Promise<CoreValidation | null> {
  const result = await invoke<CoreValidation | null>('native_renderer_apparition_validate', { ...producer, test });
  return result && typeof result === 'object' && Array.isArray(result.diagnostics) ? result : null;
}
