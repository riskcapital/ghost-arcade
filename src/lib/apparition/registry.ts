import type { AudioMotion } from '../audio/audioMotion';
/**
 * The installed Apparition systems: every bundle in the user's
 * apparition-systems folder, checked, with a GPU shader definition for the
 * ones that load. A GPU layer plays one by shader id `apparition:<id>`;
 * the sync layer turns it into a Forge description (scene.ts).
 *
 * A bundle that fails its checks stays listed with its problems (the error
 * card in the picker) and draws nothing new: a layer already playing it
 * keeps its last good kernels in the core.
 */
import { writable } from 'svelte/store';
import { onElectronEvent } from '$lib/bridge';
import { deriveDefaults, type GpuShaderDef } from '$lib/renderer/gpuShaderTypes';
import type { LiveEmitterSet } from '$lib/control/liveEmitters';
import { checkFxInCore, listBundles, readBundle, validateInCore, type StoredBundle } from './api';
import { AUDIO_MOTION_PRODUCERS, setApparitionMotionCheck, setApparitionMusicDefault } from '$lib/audio/audioMotion';
import { allControls, apparitionParams } from './scene';
import { layerSignals } from './signals';
import { parseBundle, type ApparitionBundle, type BundleIssue } from './schema';
import type { ApparitionGraph } from './studio/graph';

export const APPARITION_SHADER_PREFIX = 'apparition:';
export const APPARITION_CATEGORY = 'Apparition 3D';

// Original factory bytes only. A saved edit, even just a new thumbnail,
// is a user copy. Keep the originals playable by ID in existing projects.
const RETIRED_V3 = new Map([
  ['living-canvas', '1657j6u'],
  ['baroque-reliquary', '16ziogq'],
  ['velvet-anemone', 'cjfxtw'],
]);

export function fingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export interface InstalledSystem {
  retired?: boolean;
  id: string;
  shaderId: string;
  bundle?: ApparitionBundle;
  def?: GpuShaderDef;
  issues: BundleIssue[];
  /** The Apparition Studio graph it was compiled from, when it was. */
  graph?: ApparitionGraph;
  /** Its library picture (thumbnail.jpg as a data URL), when it has one. */
  thumbnail?: string;
}

export const apparitionSystems = writable<InstalledSystem[]>([]);
export const apparitionFolder = writable<string>('');
const byShaderId = new Map<string, InstalledSystem>();

export function apparitionShaderId(id: string): string {
  return `${APPARITION_SHADER_PREFIX}${id}`;
}

export function isApparitionShaderId(id: string | null | undefined): boolean {
  return String(id ?? '').startsWith(APPARITION_SHADER_PREFIX);
}

export function getApparitionSystem(shaderId: string): InstalledSystem | undefined {
  return byShaderId.get(String(shaderId).toLowerCase());
}

const readsMotion = new WeakMap<ApparitionBundle, boolean>();

/** Whether a system has a producer that reads audio motion (a particle field), so Music motion can run it. */
export function apparitionReadsAudioMotion(shaderId: string): boolean {
  const bundle = getApparitionSystem(shaderId)?.bundle;
  if (!bundle) return false;
  let reads = readsMotion.get(bundle);
  if (reads === undefined) {
    const producers = (apparitionParams(bundle).forge as { producers?: Array<{ kind?: unknown }> }).producers ?? [];
    reads = !!bundle.manifest.stage.inkPlate?.music || producers.some((p) => typeof p?.kind === 'string' && AUDIO_MOTION_PRODUCERS.has(p.kind));
    readsMotion.set(bundle, reads);
  }
  return reads;
}
setApparitionMotionCheck(apparitionReadsAudioMotion, id => !!getApparitionSystem(id)?.bundle?.manifest.stage.inkPlate);

/** A system's Music motion until its layer sets its own (its hub's `music`). */
export function apparitionMusicDefault(shaderId: string): number | null {
  const stage = getApparitionSystem(shaderId)?.bundle?.manifest.stage;
  const field = stage?.inkPlate ?? stage?.field;
  const amount = Number(field?.music);
  return Number.isFinite(amount) && amount > 0 ? Math.min(1, amount) : null;
}
setApparitionMusicDefault(apparitionMusicDefault);

export function getApparitionDef(shaderId: string): GpuShaderDef | undefined {
  return getApparitionSystem(shaderId)?.def;
}

/** A layer's Forge description, or an empty scene while its bundle is missing. */
export function apparitionLayerParams(shaderId: string, values?: Record<string, unknown> | null, live?: LiveEmitterSet | null, motion?: AudioMotion | null, frame?: { key: string; time: number }): Record<string, unknown> {
  const bundle = getApparitionSystem(shaderId)?.bundle;
  if (!bundle) return { forge: { producers: [] } };
  // Its signal bus, evaluated once this frame from the layer's live inputs.
  const slots = bundle.manifest.signals;
  const signals = slots?.length && frame ? layerSignals(frame.key, slots, frame.time, motion ?? null, values ?? null) : null;
  return apparitionParams(bundle, values, live, motion, signals);
}

export function bundleDef(bundle: ApparitionBundle): GpuShaderDef {
  const m = bundle.manifest;
  const controls = allControls(m);
  return {
    id: apparitionShaderId(m.id),
    label: m.label,
    description: m.description || `${m.label}${m.author ? ` by ${m.author}` : ''}`,
    category: APPARITION_CATEGORY,
    paramSchema: controls,
    defaultParams: deriveDefaults(controls),
    looks: m.looks.map((l) => ({ id: l.id, label: l.label, params: l.params })),
    nativeOnly: true,
    needsSource: false,
    // Studio systems on loop-safe time export an exact Perfect Loop.
    ...(m.loop === 'exact' ? { exactLoop: true } : {}),
    create: () => { throw new Error(`${m.label} is drawn by the native render core`); },
  };
}

/** The producer the core validates: the same one a layer sends. */
export function bundleProducer(bundle: ApparitionBundle, values?: Record<string, unknown>): Record<string, unknown> {
  const scene = apparitionParams(bundle, values);
  if (scene.forge.inkPlate) return { kind: 'inkPlate', ...scene.forge.inkPlate as object };
  const producers = (scene.forge.producers as Record<string, unknown>[]) ?? [];
  return producers.find((p) => p.kind === 'apparition') ?? producers.find((p) => p.kind === 'mercurial') ?? producers[0] ?? {};
}

async function check(stored: StoredBundle): Promise<InstalledSystem> {
  const shaderId = apparitionShaderId(stored.id);
  if (stored.error || !stored.files) {
    return { id: stored.id, shaderId, issues: [{ file: stored.id, line: 0, column: 0, message: stored.error ?? 'could not be read' }] };
  }
  const { bundle, issues } = parseBundle(stored.files);
  let graph: ApparitionGraph | undefined;
  try {
    const raw = stored.files.graph ? JSON.parse(stored.files.graph) : null;
    if (raw && raw.version === 1 && Array.isArray(raw.nodes) && Array.isArray(raw.wires)) graph = raw;
  } catch { /* a broken graph.json only loses Edit in Studio */ }
  if (bundle && bundle.manifest.id !== stored.id) {
    issues.push({ file: 'manifest.json', line: 0, column: 0, message: `id "${bundle.manifest.id}" does not match its folder "${stored.id}"` });
  }
  if (!bundle || issues.length) return { id: stored.id, shaderId, issues };
  // The WGSL, checked by the core's compiler (skipped while the core is not running).
  const core = await validateInCore(bundleProducer(bundle)).catch(() => null);
  const wgslIssues = core && !core.ok ? [...core.diagnostics] : [];
  // Custom picture-effect code, checked the way the effects chain compiles it.
  for (const pass of bundle.manifest.stage.post?.passes ?? []) {
    if (pass.kind !== 'custom' || !pass.code) continue;
    const fx = await checkFxInCore(pass.code);
    if (fx && !fx.ok) wgslIssues.push(...fx.diagnostics);
  }
  // A layer playing a bundle that now fails keeps its last good kernels in
  // the core, which reports the error; the card shows it here.
  const original = RETIRED_V3.get(stored.id);
  const { manifest, graph: source, mesh, field, thumbnail } = stored.files;
  const retired = !!original && !field && fingerprint([manifest, source, mesh, thumbnail]) === original;
  return { id: stored.id, shaderId, bundle, retired, issues: wgslIssues, def: bundleDef(bundle), graph, thumbnail };
}

function publish(list: InstalledSystem[]): void {
  byShaderId.clear();
  for (const s of list) byShaderId.set(s.shaderId.toLowerCase(), s);
  apparitionSystems.set(list.filter(s => !s.retired).sort((a, b) => (a.bundle?.manifest.label ?? a.id).localeCompare(b.bundle?.manifest.label ?? b.id)));
}

let nudge: (() => void) | null = null;
/** Called after a bundle reloads, so playing layers pick up the new kernels. */
export function onApparitionReload(fn: () => void): void {
  nudge = fn;
}

export async function refreshApparitionSystems(): Promise<void> {
  const { root, bundles } = await listBundles();
  apparitionFolder.set(root);
  publish(await Promise.all(bundles.map(check)));
  nudge?.();
}

/** Reload one bundle after its files changed. */
export async function reloadApparitionSystem(id: string): Promise<InstalledSystem> {
  const stored = await readBundle(id).catch((err) => ({ id, error: String(err?.message ?? err) }) as StoredBundle);
  const next = await check(stored);
  const others = [...byShaderId.values()].filter((s) => s.id !== id);
  // A folder that is gone (deleted, renamed) leaves the list.
  publish(stored.error && /ENOENT|no such file/i.test(stored.error) ? others : [...others, next]);
  nudge?.();
  return next;
}

let watching = false;
/** Load the folder once and follow changes to it. */
export function startApparitionSystems(): void {
  if (watching) return;
  watching = true;
  void refreshApparitionSystems().catch(() => { /* no desktop bridge */ });
  onElectronEvent('apparition-changed', (payload: { id?: string }) => {
    if (payload?.id) void reloadApparitionSystem(payload.id);
  });
}
