/**
 * What the Apparition UI does: install a bundle (checked and test-rendered
 * first), put a system on a layer, open the studio or the generator.
 */
import { get, writable } from 'svelte/store';
import { project } from '$lib/stores/layers';
import { settings } from '$lib/stores/settings';
import { saveBundle, validateInCore, type BundleFiles } from './api';
import { apparitionShaderId, apparitionSystems, bundleProducer, reloadApparitionSystem } from './registry';
import { parseBundle, type BundleIssue } from './schema';
import { SAMPLE_FILES } from './starterKit';
import type { ApparitionGraph } from './studio/graph';
import type { GeneratorSettings } from './generator';

/**
 * The open Apparition Studio, or null. `graph` starts it on a graph;
 * otherwise a template picker. `edit` names the Stage object it edits in
 * context (layer, instance id, and the system it showed when opened).
 */
export interface StudioEdit {
  layerId: string;
  instance: string;
  shader: string;
}
export const studioTarget = writable<{
  graph?: ApparitionGraph;
  edit?: StudioEdit;
  stage?: string;
  mode?: 'nodes' | 'creator';
  creatorScene?: unknown;
} | null>(null);
/** The open generator dialog, or null. */
export const generatorOpen = writable<boolean>(false);

/**
 * Central entitlement hook for payment-gating Pro 3D Stage & Specter Studio.
 * Wire license/subscription checks here to gate every 3D Studio entry point uniformly.
 */
export function canOpenPro3DStudio(): boolean {
  return true;
}

export function openStudio(graph?: ApparitionGraph): void {
  if (!canOpenPro3DStudio()) return;
  studioTarget.set({ graph, mode: 'nodes' });
}

export function openSpecterCreator(options: { creatorScene?: unknown; stage?: string; edit?: StudioEdit } = {}): void {
  if (!canOpenPro3DStudio()) return;
  studioTarget.set({ mode: 'creator', ...options });
}

/** The model chosen in Settings > AI, as the shader generator uses it. */
export function aiSettings(): GeneratorSettings & { ready: boolean } {
  const ai = get(settings).ai;
  const provider = ai.shaderProvider;
  const apiKey = provider === 'claude' ? ai.claudeApiKey : ai.geminiApiKey;
  return { provider, apiKey, model: provider === 'claude' ? ai.claudeModel : ai.geminiModel, ready: !!apiKey };
}

export function takenIds(): string[] {
  return get(apparitionSystems).map((s) => s.id);
}

/**
 * Check a bundle (manifest, then the core's compiler and a test render)
 * and save it into the systems folder. Nothing is written if a check fails.
 */
export async function installBundle(files: BundleFiles, options: { test?: boolean; exclusive?: boolean } = {}): Promise<{ id?: string; issues: BundleIssue[] }> {
  const { bundle, issues } = parseBundle(files);
  if (!bundle) return { issues };
  const core = await validateInCore(bundleProducer(bundle), options.test !== false).catch(() => null);
  if (!core) return { issues: [{ file: 'engine', line: 0, column: 0, message: 'The native render core is not running, so the system could not be checked. Turn on the native output and try again.' }] };
  if (!core.ok) return { issues: core.diagnostics };
  await saveBundle(bundle.manifest.id, files, { exclusive: options.exclusive });
  await reloadApparitionSystem(bundle.manifest.id);
  return { id: bundle.manifest.id, issues: [] };
}

/** Install the two shipped examples (skipping ones already there). */
export async function installSamples(): Promise<BundleIssue[]> {
  const have = new Set(takenIds());
  const problems: BundleIssue[] = [];
  for (const [id, files] of Object.entries(SAMPLE_FILES)) {
    if (have.has(id)) continue;
    const { issues } = await installBundle({ ...files }, { test: false });
    problems.push(...issues);
  }
  return problems;
}

/** Show a system on the selected Apparition 3D layer, or on a new one. Returns the layer id. */
export function playSystem(id: string, label: string, options: { newLayer?: boolean } = {}): string | undefined {
  const shaderId = apparitionShaderId(id);
  const def = get(apparitionSystems).find((s) => s.id === id)?.def;
  const p = get(project);
  const selected = p.layers.find((l) => l.id === p.selectedLayerId);
  let layerId = !options.newLayer && selected?.gpuLayerContent?.shaderId !== "apparition-stage" && selected?.type === 'apparition' ? selected.id : undefined;
  if (!layerId) layerId = project.addLayer(label, 'apparition');
  if (!layerId) return undefined;
  project.updateGPULayerContent(layerId, { shaderId, params: { ...(def?.defaultParams ?? {}) } });
  return layerId;
}
