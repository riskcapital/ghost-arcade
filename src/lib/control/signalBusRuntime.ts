/**
 * The signal bus at show time: the project's routes (Project.signalRoutes)
 * compiled into a patch, evaluated once per frame, and their values handed
 * to the paths the other modulation engines already use:
 *   - mapping layer keys: live values (audio/liveParams.ts, producer 'bus'),
 *     which the frame sync puts on over the stored values
 *     (nativeRendererSync applyTimelineOverrides), as Auto and audio / LFO
 *     modulation do
 *   - Stage FX params: live composition values (the composite chain's
 *     withLiveCompositionValues), as modulation of a Stage FX param does
 *   - LED keys: under the Timeline lines' LED overrides
 *     (lineRuntime.lineLedOverrides), which the WLED sender reads
 * Nothing is written to the project and nothing is an undo step. The routes
 * themselves are project data with undo (stores/layers.ts).
 */
import { project } from '../stores/layers';
import type { Project } from '../types';
import { engineNowMs } from '../recording/renderClock';
import { launchClockPosition } from '../stores/launchClock';
import { LiveFrameWriter, clearLiveValues } from '../audio/liveParams';
import { setBusLedOverrides } from '../timeline/lines/lineRuntime';
import { findParam, readParam, type ParamTarget, type RegistrySource } from '../timeline/lines/paramRegistry';
import type { OverrideRecord } from '../timeline/lines/lineEvaluator';
import {
  compileSignalBus, evaluateSignalBus, onSignalProvidersChange, refreshSignalTargets, relinkSignalSources,
  signalProvider, splitSourceId,
  type CompiledSignalBus, type SignalRoute, type SignalTargetInfo, type SignalTargetScope,
} from './signalBus';
import { installSignalSources, setSignalBusBeat } from './signalBusSources';

/** A target's stored value and range, read from the project as the line registry reads it. */
export function projectTargetResolver(p: Pick<Project, 'layers' | 'mappingComposition' | 'wledControllers' | 'wledEffects'>) {
  const source: RegistrySource = {
    layers: p.layers ?? [],
    mappingComposition: p.mappingComposition,
    wledControllers: p.wledControllers,
    wledEffects: p.wledEffects,
  };
  return (scope: SignalTargetScope, layerId: string, key: string): SignalTargetInfo | null => {
    if (scope === 'stage') {
      // Live composition values set an effect's params: not its switch, mix or colours.
      const param = stageParam(key);
      if (!param || param.param === 'enabled' || param.param === 'opacity' || param.param === 'rgb') return null;
    }
    const target: ParamTarget = scope === 'layer' ? { scope: 'layer', id: layerId } : { scope };
    const entry = findParam(source, target, key);
    if (!entry) return null;
    const stored = readParam(source, target, key);
    const base = typeof stored === 'boolean' ? (stored ? 1 : 0) : typeof stored === 'number' ? stored : Number(entry.default) || 0;
    const sourceId = scope === 'layer' ? source.layers.find((l) => l.id === layerId)?.source?.id : undefined;
    return { min: entry.min, max: entry.max, step: entry.step, base, kind: entry.kind, sourceId };
  };
}

/** `stage:fx:<effectId>:<param>` → its parts. */
function stageParam(key: string): { effectId: string; param: string } | null {
  const parts = key.split(':');
  if (parts[0] !== 'stage' || parts[1] !== 'fx' || !parts[2] || !parts[3]) return null;
  return { effectId: parts[2], param: parts[3] };
}

const writer = new LiveFrameWriter('bus');

interface Patch {
  bus: CompiledSignalBus;
  routes: readonly SignalRoute[];
  /** Stage targets' effect and param, by target. */
  stage: Array<{ effectId: string; param: string } | null>;
  releases: Array<() => void>;
}

let patch: Patch | null = null;

function retainProviders(routes: readonly SignalRoute[]): Array<() => void> {
  const prefixes = new Set<string>();
  for (const r of routes) {
    if (r.enabled === false) continue;
    const parts = splitSourceId(r.source);
    if (parts) prefixes.add(parts.prefix);
  }
  const out: Array<() => void> = [];
  for (const prefix of prefixes) {
    const release = signalProvider(prefix as never)?.retain?.();
    if (release) out.push(release);
  }
  return out;
}

/** Follow the project: recompile when the routes change, re-read targets when anything else does. */
export function syncSignalBusProject(p: Project): void {
  const routes = p.signalRoutes ?? [];
  if (patch && patch.routes === routes) {
    refreshSignalTargets(patch.bus, projectTargetResolver(p));
    return;
  }
  const previous = patch;
  if (!routes.some((r) => r.enabled !== false)) {
    patch = null;
    for (const release of previous?.releases ?? []) release();
    stopEmitting();
    return;
  }
  const bus = compileSignalBus(routes, projectTargetResolver(p), undefined, previous?.bus);
  patch = {
    bus,
    routes,
    stage: bus.targets.map((t) => (t.scope === 'stage' ? stageParam(t.key) : null)),
    releases: retainProviders(routes),
  };
  for (const release of previous?.releases ?? []) release();
}

function stopEmitting(): void {
  clearLiveValues('bus');
  setBusLedOverrides(null);
}

/** One frame: evaluate the patch over `dt` seconds and hand its values on. Returns false with no patch. */
export function stepSignalBus(dt: number, beat?: number): boolean {
  const p = patch;
  if (!p) return false;
  setSignalBusBeat(beat ?? launchClockPosition().beat);
  const bus = p.bus;
  evaluateSignalBus(bus, dt);
  let leds: OverrideRecord | null = null;
  for (let t = 0; t < bus.targetCount; t++) {
    if (!bus.targetLive[t]) continue;
    const target = bus.targets[t]!;
    const value = bus.out[t]!;
    if (target.scope === 'layer') writer.layer(target.layerId, target.sourceId, target.key, value);
    else if (target.scope === 'stage') {
      const s = p.stage[t];
      if (s) writer.composition('map', s.effectId, s.param, value);
    } else (leds ??= {})[target.key] = value;
  }
  writer.commit();
  setBusLedOverrides(leds);
  return true;
}

/** The patch now (tests, the patch matrix's meters). */
export function currentSignalBus(): CompiledSignalBus | null {
  return patch?.bus ?? null;
}

let raf: number | null = null;
let lastAt = 0;
/** What a frame of the bus costs in JS, ms, smoothed (the patch matrix shows it). */
let frameMs = 0;

/** The bus's JS time a frame, ms, smoothed over about a second. 0 with no patch. */
export function signalBusFrameMs(): number {
  return patch ? frameMs : 0;
}

function frame(): void {
  raf = null;
  if (!patch) return;
  const now = engineNowMs();
  // A hitch or a hidden window does not dump seconds of release into one frame.
  const dt = lastAt > 0 ? Math.min(0.1, Math.max(0, (now - lastAt) / 1000)) : 1 / 60;
  lastAt = now;
  try {
    const t0 = performance.now();
    stepSignalBus(dt);
    frameMs += (performance.now() - t0 - frameMs) * 0.05;
  } catch (err) {
    console.warn('[signalBus] frame failed:', err);
  }
  raf = requestAnimationFrame(frame);
}

function ensureLoop(): void {
  if (patch && raf === null && typeof requestAnimationFrame === 'function') {
    lastAt = 0;
    raf = requestAnimationFrame(frame);
  }
  if (!patch && raf !== null) {
    cancelAnimationFrame(raf);
    raf = null;
  }
}

/** Start the bus (App.svelte, once). Returns its teardown. */
export function installSignalBus(): () => void {
  const offSources = installSignalSources();
  const offProject = project.subscribe((p) => {
    syncSignalBusProject(p);
    ensureLoop();
  });
  const offProviders = onSignalProvidersChange(() => {
    if (patch) relinkSignalSources(patch.bus);
  });
  return () => {
    offProject();
    offProviders();
    offSources();
    resetSignalBus();
  };
}

/** Drop the patch and its values. */
export function resetSignalBus(): void {
  if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
  raf = null;
  for (const release of patch?.releases ?? []) release();
  patch = null;
  stopEmitting();
}
