import { get } from 'svelte/store';
import { project } from '../stores/layers';
import { parseISF } from '../isf/parser';
import type { ISFInputDef, WLEDController, WLEDEffect, WLEDPatternId } from '../types';
import { AUTO_SHOW_CATALOG, autoShowParams } from '../timeline/autoshow/catalogData';
import type { AutoShowMood } from '../timeline/autoshow/catalogTypes';
import { WLED_PATTERN_CATALOG, createWLEDEffect } from '../wled/effects';
import { runAsAutomation } from '../stores/historyHooks';
import { signalProvider, signalProviders, sourceReader, splitSourceId } from '../control/signalBus';
import { getDataHubState, setDataFeeds } from '../datahub/store';
import type { DataFeedSpec } from '../datahub/types';
import {
  agentBrightness, agentMayUsePattern, checkShaderValues, describeShaderInputs, normalizeHex,
  agentMayCast, safeIsfRef, shaderSourceFor, type ShaderValue,
} from './agentSurface';
import { AgentGlides, ChangePacer, OPACITY, type GlideTarget } from './agentGlides';
import { playAudioLab } from './agentAudio';
import type { McpToolResult } from './mcpTools';

/**
 * Tools for autonomous agents (programs that run an installation unattended).
 *
 * The control-path vocabulary (set_control) reaches what a hardware surface
 * reaches, which for mapping layers means "the selected layer". An agent that
 * owns one sculpture needs to address that sculpture by id, see which inputs
 * its shader has and their ranges, put new content on it, set colours, run
 * its LED strip, and read what the room's sensors say. Those are the tools
 * here.
 *
 * Every write is automation (no undo step, no live recording) and every value
 * is checked against what the target accepts: see agentSurface.ts. Changes to
 * one surface are spaced out: see ChangePacer.
 */

const LIVE = { history: false } as const;

/** Layers whose picture is their source. The others (text, lines, masks…) draw their own content. */
const CASTABLE: ReadonlySet<string> = new Set(['media', 'group']);

export const AGENT_TOOL_NAMES = [
  'list_surfaces',
  'list_content',
  'set_layer',
  'cast_content',
  'set_led',
  'get_signals',
  'ensure_feed',
  'play_audio_lab',
] as const;

export function isAgentTool(name: string): boolean {
  return (AGENT_TOOL_NAMES as readonly string[]).includes(name);
}

const ok = (data: unknown): McpToolResult => ({ text: JSON.stringify(data, null, 1) });
const fail = (text: string): McpToolResult => ({ text, isError: true });

function layerById(id: unknown) {
  if (typeof id !== 'string' || !id) return null;
  return get(project).layers.find((l) => l.id === id) ?? null;
}

// ── list_surfaces ───────────────────────────────────────────────────────

function listSurfaces(): McpToolResult {
  const p = get(project) as any;
  const layers = (p.layers ?? []).map((l: any) => ({
    id: l.id,
    name: l.name,
    type: l.type,
    visible: !!l.visible,
    castable: CASTABLE.has(l.type),
    opacity: l.opacity,
    content: l.source
      ? { kind: l.source.type, name: l.source.name, inputs: l.source.type === 'shader'
        ? describeShaderInputs(l.source.shaderInputs, l.source.shaderValues) : undefined }
      : null,
  }));
  const controllers = (p.wledControllers ?? []).map((c: WLEDController) => ({
    id: c.id, name: c.name, enabled: c.enabled, ledCount: c.ledCount,
    brightness: c.brightness ?? 1, ledSource: c.ledSource ?? 'picture',
  }));
  const effects = (p.wledEffects ?? []).map((e: WLEDEffect) => ({
    id: e.id, name: e.name, pattern: e.pattern, active: e.active, target: e.target,
    color: e.color, secondaryColor: e.secondaryColor, fallbackColor: e.fallbackColor ?? null,
    speed: e.speed, amount: e.amount,
  }));
  return ok({ layers, ledControllers: controllers, ledEffects: effects });
}

// ── list_content ────────────────────────────────────────────────────────

let manifestMemo: Array<{ file: string; category?: string; tags?: string[]; featured?: boolean }> | null = null;

async function listContent(input: Record<string, unknown>): Promise<McpToolResult> {
  const catalog = AUTO_SHOW_CATALOG.filter((c) => c.kind === 'shader' && agentMayCast(c.ref)).map((c) => ({
    id: c.id, ref: c.ref, tiers: c.tiers, moods: c.moods, texture: c.texture, scale: c.scale, cost: c.cost ?? 'mid',
  }));
  const ledPatterns = WLED_PATTERN_CATALOG
    .filter((d) => agentMayUsePattern(d.id, [d.id]) === null)
    .map((d) => ({ id: d.id, label: d.label, category: d.category, description: d.description }));
  if (input.all !== true) return ok({ catalog, ledPatterns });
  if (!manifestMemo) {
    try {
      const res = await fetch('./ISF/manifest.json');
      const json = await res.json();
      manifestMemo = (json?.shaders ?? []).filter((s: any) => s?.enabled !== false && s?.retired !== true && agentMayCast(s?.file))
        .map((s: any) => ({ file: s.file, category: s.category, tags: s.tags, featured: !!s.featured }));
    } catch {
      manifestMemo = [];
    }
  }
  return ok({ catalog, ledPatterns, library: manifestMemo });
}

// ── set_layer ───────────────────────────────────────────────────────────

function setLayer(input: Record<string, unknown>): McpToolResult {
  const layer = layerById(input.layerId);
  if (!layer) return fail('Unknown layerId. Call list_surfaces for the ids.');
  const report: Record<string, unknown> = { layerId: layer.id };
  const glide = Math.min(120, Math.max(0, Number(input.glideSeconds) || 0));
  const targets: Record<string, GlideTarget> = {};

  // Check everything first, so a refused call changes nothing.
  let opacity: number | null = null;
  if (input.opacity !== undefined) {
    const o = Number(input.opacity);
    if (!Number.isFinite(o)) return fail('opacity must be a number 0..1.');
    opacity = Math.min(1, Math.max(0, o));
  }
  const wantsValues = !!input.values && typeof input.values === 'object';
  const source = layer.source;
  if (wantsValues && source?.type !== 'shader') return fail('This layer is not playing a shader; cast_content first.');

  if (opacity !== null) {
    if (glide > 0) targets[OPACITY] = { from: Number.isFinite(layer.opacity) ? layer.opacity : opacity, to: opacity };
    else { glides.stop(layer.id, [OPACITY]); project.setLayerOpacity(layer.id, opacity); }
    report.opacity = opacity;
  }
  if (input.visible !== undefined) {
    project.updateLayer(layer.id, { visible: !!input.visible }, LIVE);
    report.visible = !!input.visible;
  }
  if (wantsValues && source) {
    const inputs = (source.shaderInputs ?? []) as ISFInputDef[];
    const check = checkShaderValues(inputs, input.values as Record<string, unknown>);
    const names = Object.keys(check.applied);
    if (glide > 0) {
      const current = (source.shaderValues ?? {}) as Record<string, ShaderValue>;
      for (const name of names) {
        const def = inputs.find((i) => i.NAME === name);
        const to = check.applied[name];
        const fallback = def?.DEFAULT !== undefined && typeof def.DEFAULT !== 'string' ? def.DEFAULT as ShaderValue : to;
        targets[name] = { from: current[name] ?? fallback, to, step: def?.TYPE === 'bool' || def?.TYPE === 'long' };
      }
    } else if (names.length) {
      glides.stop(layer.id, names);
      writeShaderValues(layer.id, check.applied);
    }
    report.applied = check.applied;
    if (check.adjusted.length) report.adjusted = check.adjusted;
    if (Object.keys(check.rejected).length) report.rejected = check.rejected;
  }
  if (Object.keys(targets).length) {
    glides.start(layer.id, targets, glide, Date.now());
    glideTimer ??= setInterval(stepGlides, 33);
    report.glideSeconds = glide;
  }
  return ok(report);
}

// ── Glides (agentGlides.ts) ─────────────────────────────────────────────

const glides = new AgentGlides();
let glideTimer: ReturnType<typeof setInterval> | null = null;

function writeShaderValues(layerId: string, values: Record<string, ShaderValue>): void {
  const source = layerById(layerId)?.source;
  if (!source) return;
  project.setLayerSource(layerId, { ...source, shaderValues: { ...(source.shaderValues ?? {}), ...values } }, LIVE);
}

function stepGlides(): void {
  runAsAutomation(() => glides.step(Date.now(), (layerId) => {
    const layer = layerById(layerId);
    if (!layer) return null;
    // Only a shader's inputs; each still has to be one of this shader's.
    const values: Record<string, ShaderValue | undefined> = { [OPACITY]: layer.opacity };
    if (layer.source?.type === 'shader') {
      for (const i of layer.source.shaderInputs ?? []) values[i.NAME] = layer.source.shaderValues?.[i.NAME];
    }
    return values;
  }, (layerId, { [OPACITY]: opacity, ...values }) => {
    if (opacity !== undefined) project.setLayerOpacity(layerId, opacity as number);
    if (Object.keys(values).length) writeShaderValues(layerId, values);
  }));
  if (!glides.size && glideTimer) { clearInterval(glideTimer); glideTimer = null; }
}

// ── cast_content ────────────────────────────────────────────────────────

const shaderCache = new Map<string, string>();

async function shaderCode(ref: string): Promise<string | null> {
  if (shaderCache.has(ref)) return shaderCache.get(ref)!;
  try {
    const res = await fetch(`./ISF/${ref.split('/').map(encodeURIComponent).join('/')}`);
    if (!res.ok) return null;
    const code = await res.text();
    shaderCache.set(ref, code);
    return code;
  } catch {
    return null;
  }
}

async function castContent(input: Record<string, unknown>): Promise<McpToolResult> {
  const layer = layerById(input.layerId);
  if (!layer) return fail('Unknown layerId. Call list_surfaces for the ids.');
  if (!CASTABLE.has(layer.type)) return fail(`A ${layer.type} layer draws its own content; cast onto a castable layer (list_surfaces).`);

  let ref: string | null;
  let starting: Record<string, ShaderValue> = {};
  if (typeof input.catalogId === 'string') {
    const entry = AUTO_SHOW_CATALOG.find((c) => c.id === input.catalogId);
    if (!entry) return fail(`No catalog entry "${input.catalogId}". Call list_content.`);
    if (entry.kind !== 'shader') return fail('Only shader entries can be cast onto a layer.');
    ref = entry.ref;
    starting = autoShowParams(entry, typeof input.mood === 'string' ? input.mood as AutoShowMood : undefined);
  } else {
    ref = safeIsfRef(input.ref);
    if (!ref) return fail('Give catalogId, or ref as an ISF file name from list_content (e.g. "GA2-Eclipse.fs").');
  }

  if (!agentMayCast(ref)) return fail(`"${ref}" strobes and is not available to agents.`);

  const code = await shaderCode(ref);
  if (!code) return fail(`Could not load ISF "${ref}".`);
  const inputs = parseISF(code).metadata.INPUTS as ISFInputDef[];
  const values: Record<string, ShaderValue> = {};
  for (const i of inputs) {
    if (i.DEFAULT !== undefined && typeof i.DEFAULT !== 'string') values[i.NAME] = i.DEFAULT as ShaderValue;
  }
  const startCheck = checkShaderValues(inputs, starting);
  const askCheck = checkShaderValues(inputs, (input.values as Record<string, unknown>) ?? {});
  Object.assign(values, startCheck.applied, askCheck.applied);

  if (!layerById(layer.id)) return fail('The layer was removed meanwhile.');

  runAsAutomation(() => {
    glides.stop(layer.id);
    project.setLayerSource(layer.id, shaderSourceFor(ref, code, inputs, values, Date.now().toString(36)), LIVE);
    if (input.opacity !== undefined && Number.isFinite(Number(input.opacity))) {
      project.setLayerOpacity(layer.id, Math.min(1, Math.max(0, Number(input.opacity))));
    }
  });
  return ok({
    layerId: layer.id,
    cast: ref,
    inputs: describeShaderInputs(inputs, values),
    ...(Object.keys(askCheck.rejected).length ? { rejected: askCheck.rejected } : {}),
  });
}

// ── set_led ─────────────────────────────────────────────────────────────

const KNOWN_PATTERNS = WLED_PATTERN_CATALOG.map((d) => d.id as string);

/** The effect an agent drives on one controller: made on first use, reused after. */
function agentEffectId(controllerId: string): string {
  return `agent-fx-${controllerId}`;
}

function setLed(input: Record<string, unknown>): McpToolResult {
  const p = get(project) as any;
  const controllerId = typeof input.controllerId === 'string' ? input.controllerId : '';
  const controller = (p.wledControllers ?? []).find((c: WLEDController) => c.id === controllerId);
  if (!controller) return fail('Unknown controllerId. Call list_surfaces for the ids.');
  const report: Record<string, unknown> = { controllerId };

  const fields: Partial<WLEDController> = {};
  if (input.brightness !== undefined) {
    const b = agentBrightness(Number(input.brightness));
    if (b === null) return fail('brightness must be a number 0..1.');
    fields.brightness = b;
    report.brightness = b;
  }
  if (input.source !== undefined) {
    if (!['picture', 'fx', 'auto'].includes(String(input.source))) return fail('source is picture, fx or auto.');
    fields.ledSource = String(input.source) as WLEDController['ledSource'];
    report.source = fields.ledSource;
  }
  const wantsEffect = ['pattern', 'color', 'secondaryColor', 'fallbackColor', 'speed', 'amount', 'active']
    .some((k) => input[k] !== undefined);
  if (!wantsEffect) {
    if (Object.keys(fields).length) project.updateWLEDController(controller.id, fields);
    return ok(report);
  }

  const id = agentEffectId(controller.id);
  const existing: WLEDEffect | undefined = (p.wledEffects ?? []).find((e: WLEDEffect) => e.id === id);
  const pattern = (input.pattern !== undefined ? String(input.pattern) : existing?.pattern ?? 'breathing');
  const refusal = agentMayUsePattern(pattern, KNOWN_PATTERNS);
  if (refusal) return fail(refusal);

  const changes: Partial<WLEDEffect> = { pattern: pattern as WLEDPatternId, agent: true };
  for (const key of ['color', 'secondaryColor'] as const) {
    if (input[key] !== undefined) {
      const hex = normalizeHex(input[key]);
      if (!hex) return fail(`${key} must be "#rrggbb".`);
      changes[key] = hex;
      // Its own colours, not the ones sampled from the picture.
      changes.colorSource = 'custom';
    }
  }
  if (input.fallbackColor !== undefined) {
    const hex = input.fallbackColor === null ? null : normalizeHex(input.fallbackColor);
    if (input.fallbackColor !== null && !hex) return fail('fallbackColor must be "#rrggbb" or null.');
    changes.fallbackColor = hex;
  }
  for (const key of ['speed', 'amount'] as const) {
    if (input[key] !== undefined) {
      const v = Number(input[key]);
      if (!Number.isFinite(v)) return fail(`${key} must be a number 0..1.`);
      changes[key] = Math.min(1, Math.max(0, v));
    }
  }
  changes.active = input.active === undefined ? true : !!input.active;
  if (Object.keys(fields).length) project.updateWLEDController(controller.id, fields);

  if (existing) {
    if (input.pattern !== undefined && existing.pattern !== pattern) {
      // A new pattern brings its own default params.
      const fresh = createWLEDEffect(pattern as WLEDPatternId);
      changes.params = fresh.params;
      changes.name = `Agent · ${fresh.name}`;
    }
    project.updateWLEDEffect(id, changes);
  } else {
    const fresh = createWLEDEffect(pattern as WLEDPatternId);
    project.addWLEDEffect({
      ...fresh,
      ...changes,
      id,
      name: `Agent · ${fresh.name}`,
      enabled: false, // never part of the automatic sequence
      target: { mode: 'controller', controllerId: controller.id },
    } as WLEDEffect);
  }
  report.effect = { id, ...changes };
  return ok(report);
}

// ── get_signals ─────────────────────────────────────────────────────────

/** Sensors poll only while something holds them; hold what an agent reads for a while. */
const HOLD_MS = 120_000;
const holds = new Map<string, { release: () => void; timer: ReturnType<typeof setTimeout> }>();

function holdProvider(prefix: string): void {
  const held = holds.get(prefix);
  const release = held?.release ?? signalProvider(prefix as never)?.retain?.();
  if (!release) return;
  if (held) clearTimeout(held.timer);
  // On a timer, not on the next read: an agent that stops must not leave a
  // sensor running.
  holds.set(prefix, { release, timer: setTimeout(() => { holds.delete(prefix); release(); }, HOLD_MS) });
}

function getSignals(input: Record<string, unknown>): McpToolResult {
  const names = Array.isArray(input.names) ? input.names.filter((n): n is string => typeof n === 'string').slice(0, 64) : null;
  const round = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
  if (names) {
    const values: Record<string, number | null> = {};
    for (const n of names) {
      const parts = splitSourceId(n);
      if (!parts) { values[n] = null; continue; }
      holdProvider(parts.prefix);
      values[n] = round(sourceReader(n)());
    }
    return ok(values);
  }
  const available: Record<string, Array<{ id: string; label: string }>> = {};
  for (const p of signalProviders()) {
    available[p.prefix] = (p.list?.() ?? []).slice(0, 60).map((s) => ({ id: s.id, label: s.label }));
  }
  return ok({ note: 'Pass names to read values (0..1). Sensors start polling when first read.', available });
}

// ── ensure_feed ─────────────────────────────────────────────────────────
//
// An agent service on this machine streams its intentions (0..1 values) as a
// DataHub WebSocket feed, so they arrive as data:<id>.<field> signals the
// signal bus can route to any parameter with smoothing. This registers (or
// updates) that feed without anyone typing field selectors into the panel.
// Loopback URLs only, and only feeds an agent made (config.agentFeed), so it
// cannot rewrite the operator's. Feeds the operator turned off stay off.

async function ensureFeed(input: Record<string, unknown>): Promise<McpToolResult> {
  const id = String(input.id ?? '');
  if (!/^[a-z][a-z0-9]{1,15}$/.test(id)) return fail('id must be 2-16 lowercase letters/digits, starting with a letter.');
  const url = String(input.url ?? '');
  const loopback = /^wss?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url);
  if (!loopback) return fail('url must be a ws:// address on this machine (127.0.0.1 or localhost).');
  const rawFields = input.fields;
  if (!Array.isArray(rawFields) || !rawFields.length) return fail('fields must be a non-empty list of names.');
  const names = rawFields.map(String);
  if (names.length > 64) return fail('at most 64 fields per feed.');
  if (names.some((n) => !/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(n))) return fail('field names are identifiers (letters, digits, _).');
  const tauMs = Math.min(20000, Math.max(0, Number(input.smoothingMs ?? 800)));

  const selectors: Record<string, string> = {};
  const domains: Record<string, [number, number]> = {};
  const fields: DataFeedSpec['fields'] = {};
  for (const n of names) {
    selectors[n] = `$.${n}`;
    domains[n] = [0, 1];
    fields[n] = { domain: [0, 1], smoothing: tauMs > 0 ? { mode: 'slew', tauMs, maxRate: 0.5 } : { mode: 'none' } };
  }
  const state = await getDataHubState();
  if (!state || !Array.isArray(state.config)) return fail('The data feeds are not available right now.');
  const existing = state.config.find((f) => f.id === id);
  // The same stream, registered before feeds were marked: an agent's too.
  const sameStream = existing?.type === 'ws:stream' && existing.config?.url === url;
  if (existing && existing.config?.agentFeed !== true && !sameStream) {
    return fail(`"${id}" is one of the operator's feeds. Pick another id.`);
  }
  const hubOn = state.enabled !== false;
  const spec: DataFeedSpec = {
    id,
    type: 'ws:stream',
    label: String(input.label ?? `Agents · ${id}`).slice(0, 60),
    enabled: existing?.enabled !== false,
    config: { agentFeed: true, url, subscribe: '', fields: selectors, domains, throttleMs: 50 },
    fields,
    staleAfterMs: 60_000,
  };
  const others = state.config.filter((f) => f.id !== id);
  const res = await setDataFeeds([...others, spec], hubOn);
  return ok({ feed: id, signals: names.map((n) => `data:${id}.${n}`), hub: res,
    ...(hubOn && spec.enabled !== false ? {} : { note: 'The operator has this feed, or all data feeds, switched off; no values arrive until they turn it on.' }) });
}

const pacer = new ChangePacer();

/** Wait for this surface's turn; false when too many changes already wait. */
async function paced(surface: unknown): Promise<boolean> {
  const wait = pacer.reserve(String(surface ?? ''), Date.now());
  if (wait === null) return false;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return true;
}
const TOO_FAST = 'Too many changes to this surface at once. Send fewer, larger changes.';

export async function executeAgentTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  switch (name) {
    case 'list_surfaces': return listSurfaces();
    case 'list_content': return listContent(input);
    case 'set_layer': return await paced(input.layerId) ? runAsAutomation(() => setLayer(input)) : fail(TOO_FAST);
    case 'cast_content': return await paced(input.layerId) ? castContent(input) : fail(TOO_FAST);
    case 'set_led': return await paced(input.controllerId) ? runAsAutomation(() => setLed(input)) : fail(TOO_FAST);
    case 'get_signals': return getSignals(input);
    case 'ensure_feed': return ensureFeed(input);
    case 'play_audio_lab': return input.stop === true || await paced(`sound:${input.slot ?? 0}`) ? playAudioLab(input) : fail(TOO_FAST);
    default: return fail(`Unknown tool: ${name}`);
  }
}
