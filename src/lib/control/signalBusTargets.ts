/**
 * The signal bus's UI side, kept free of the DOM so it can be tested:
 *   - which bus target a panel control drives, addressed as the Timeline's
 *     ◆ addresses it
 *   - target and signal names for menus and the patch matrix
 *   - the signal list, grouped for the "Modulate from…" menu
 */
import type { Project } from '../types';
import { findParam, type ParamTarget, type RegistrySource } from '../timeline/lines/paramRegistry';
import {
  signalProviders, splitSourceId, targetScopeOf,
  type SignalPrefix, type SignalRoute, type SignalSourceId, type SignalTargetScope,
} from './signalBus';
import { projectTargetResolver } from './signalBusRuntime';
import { resolveControlTarget, type ControlAddress } from '../components/show/timeline/lineDiamond';

type ProjectLike = Pick<Project, 'layers' | 'mappingComposition' | 'wledControllers' | 'wledEffects'>;

export interface BusTarget {
  scope: SignalTargetScope;
  /** The mapping layer a layer key belongs to ('' for stage and LED keys). */
  layerId: string;
  key: string;
}

/** The same target, as one string (map keys, comparisons). */
export function busTargetId(t: Pick<BusTarget, 'layerId' | 'key'>): string {
  return `${t.layerId}|${t.key}`;
}

export function routeTargetId(r: Pick<SignalRoute, 'layerId' | 'targetPath'>): string {
  return `${targetScopeOf(r.targetPath) === 'layer' ? r.layerId ?? '' : ''}|${r.targetPath}`;
}

/**
 * The bus target a panel control stands for. Controls are addressed the
 * way the Timeline's ◆ addresses them (lineDiamond.ts controlAddressOf:
 * an explicit `data-line-key`, else the MIDI-learn path), on the selected
 * piece or the Stage. Look and Timeline-block targets are not the bus's.
 */
export function busTargetForAddress(
  address: ControlAddress,
  ctx: { selectedLayerId: string | null; activeBlockClipId: string | null },
  p: ProjectLike,
): BusTarget | null {
  const where = resolveControlTarget(address, ctx);
  if (!where) return null;
  let target: BusTarget;
  if (where.scope === 'layer') target = { scope: 'layer', layerId: where.id, key: address.key };
  else if (where.scope === 'stage') target = { scope: 'stage', layerId: '', key: address.key };
  else return null;
  return isBusTarget(target, p) ? target : null;
}

/** The bus can drive it: it is in the registry with a range, and not a colour. */
export function isBusTarget(t: BusTarget, p: ProjectLike): boolean {
  return projectTargetResolver(p)(t.scope, t.layerId, t.key) !== null;
}

function registrySource(p: ProjectLike): RegistrySource {
  return { layers: p.layers ?? [], mappingComposition: p.mappingComposition, wledControllers: p.wledControllers, wledEffects: p.wledEffects };
}

function paramTarget(t: Pick<BusTarget, 'scope' | 'layerId'>): ParamTarget {
  return t.scope === 'layer' ? { scope: 'layer', id: t.layerId } : { scope: t.scope };
}

export interface BusTargetLabel {
  /** What it belongs to: the layer's name, the Stage FX effect, the LED controller. */
  owner: string;
  /** The parameter. */
  name: string;
}

/** A target's name, as the Timeline's line picker names it. */
export function busTargetLabel(t: Pick<BusTarget, 'scope' | 'layerId' | 'key'>, p: ProjectLike): BusTargetLabel {
  const entry = findParam(registrySource(p), paramTarget(t), t.key);
  const name = entry?.label ?? t.key.split(':').pop() ?? t.key;
  if (t.scope === 'layer') {
    const layer = p.layers?.find((l) => l.id === t.layerId);
    return { owner: layer?.name ?? 'Missing layer', name: entry && entry.group && !/^(Layer|Shader|Transform)$/.test(entry.group) && !name.includes(entry.group) ? `${entry.group} ${name}` : name };
  }
  return { owner: entry?.group ?? (t.scope === 'stage' ? 'Stage FX' : 'LEDs'), name };
}

/** The target a route drives. */
export function routeTarget(r: Pick<SignalRoute, 'layerId' | 'targetPath'>): BusTarget {
  const scope = targetScopeOf(r.targetPath);
  return { scope, layerId: scope === 'layer' ? r.layerId ?? '' : '', key: r.targetPath };
}

// ── Signals ────────────────────────────────────────────────────────────

/** The menu's group order (the mock-up's): sound first, then the body, data, time. */
const GROUP_ORDER: SignalPrefix[] = ['audio', 'cv', 'sensor', 'data', 'lfo', 'stem', 'pencil'];

export interface SignalGroup {
  prefix: SignalPrefix;
  label: string;
  items: Array<{ id: SignalSourceId; label: string }>;
}

/** Every signal the installed providers offer now, grouped. */
export function signalCatalog(): SignalGroup[] {
  const groups: SignalGroup[] = [];
  for (const provider of signalProviders()) {
    let items: SignalGroup['items'] = [];
    try { items = provider.list?.() ?? []; } catch (err) { console.warn(`[signalBus] ${provider.prefix} list failed:`, err); }
    if (items.length) groups.push({ prefix: provider.prefix, label: provider.label, items });
  }
  const rank = (prefix: SignalPrefix) => { const i = GROUP_ORDER.indexOf(prefix); return i < 0 ? GROUP_ORDER.length : i; };
  return groups.sort((a, b) => rank(a.prefix) - rank(b.prefix));
}

/** Only the signals whose name or group holds every word of the query. */
export function filterSignalCatalog(groups: readonly SignalGroup[], query: string): SignalGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return groups.slice();
  const out: SignalGroup[] = [];
  for (const g of groups) {
    const items = g.items.filter((item) => {
      const text = `${g.label} ${item.label} ${item.id}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    if (items.length) out.push({ ...g, items });
  }
  return out;
}

export interface SignalLabel {
  group: string;
  name: string;
}

/** A signal's name and group; a signal this build does not offer keeps its id. */
export function signalLabel(id: string, catalog: readonly SignalGroup[] = signalCatalog()): SignalLabel {
  for (const g of catalog) {
    const item = g.items.find((i) => i.id === id);
    if (item) return { group: g.label, name: item.label };
  }
  const parts = splitSourceId(id);
  if (!parts) return { group: '', name: id };
  const group = catalog.find((g) => g.prefix === parts.prefix)?.label ?? parts.prefix;
  return { group, name: parts.name };
}
