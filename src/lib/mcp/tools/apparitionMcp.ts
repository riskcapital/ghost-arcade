import type { ApparitionBundle } from '../../apparition/schema';
import { liveStudio } from '../../apparition/studio/liveStudio';
import { INK_IDS } from '../../forge/inkIds';
import { inkDefs } from '../../forge/ink';
import { inkGraph } from '../../apparition/studio/templates';
import { get } from 'svelte/store';
import { project } from '../../stores/layers';
import { compileGraph, type CompileResult } from '../../apparition/compiler';
import { validateInCore } from '../../apparition/api';
import { installBundle, openStudio, playSystem, studioTarget, takenIds } from '../../apparition/actions';
import { apparitionShaderId, apparitionSystems, bundleProducer } from '../../apparition/registry';
import { apparitionParams } from '../../apparition/scene';
import { issueText, type BundleIssue } from '../../apparition/schema';
import { autoControls } from '../../apparition/studio/autoControls';
import { creationId, ensureWireIds } from '../../apparition/studio/document';
import { GRAPH_TEMPLATES, layoutGraph } from '../../apparition/studio/templates';
import { invoke } from '../../bridge';
import { NODE_BY_TYPE, defaultValues, inputPins } from '../../apparition/studio/nodes';
import type { ApparitionGraph, GraphNode, GraphWire, ParamValue } from '../../apparition/studio/graph';
import { instancesOf, stageLayer, stageable, commitInstances } from '../../apparition/stageEdit';
import {
  BUILT_INS, STAGE_SHADER_ID, cannotAdd, stageDef, uniqueInstanceId, writeInstances, type StageInstance,
} from '../../forge/apparitionStage';
import type { McpToolResult } from '../mcpTools';
import { UNKNOWN_LAYER, fail, finite, isObj, layerById, layerIds, newLayerIdSince, ok, oneStep } from './common';

/**
 * Apparition Studio and Stage for AI clients.
 *
 * The Studio's working graph lives inside its editor component, so an agent
 * gets a draft of its own here: built, patched and checked without touching
 * program output, previewed in a private core session (get_preview_frame
 * target studio), and saved through the same path as the Studio's Save
 * (autoControls, compile, core check with a test render, thumbnail,
 * installBundle). Putting a system on a layer, or changing a Stage's
 * objects, is one undo step.
 */

export const APPARITION_TOOL_NAMES = ['get_apparition_graph', 'write_apparition_graph', 'save_apparition_specter'] as const;

let draft: ApparitionGraph | null = null;

export function agentDraft(): ApparitionGraph | null {
  return draft;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// ── Checking a graph ────────────────────────────────────────────────────

interface GraphProblem { node?: string; problem: string }

function checkValue(nodeId: string, key: string, value: unknown, problems: GraphProblem[], type: string): ParamValue | undefined {
  const def = NODE_BY_TYPE.get(type)!.params.find((p) => p.key === key);
  if (!def) { problems.push({ node: nodeId, problem: `${type} has no setting "${key}"` }); return undefined; }
  const bad = (why: string) => { problems.push({ node: nodeId, problem: `${key}: ${why}` }); return undefined; };
  switch (def.kind) {
    case 'number':
    case 'int': {
      if (!finite(value)) return bad('expected a number');
      const lo = def.min ?? -Infinity;
      const hi = def.max ?? Infinity;
      if (value < lo || value > hi) return bad(`${value} is outside ${lo}..${hi}`);
      if (def.kind === 'int' && !Number.isInteger(value)) return bad('expected a whole number');
      return value;
    }
    case 'toggle':
      return typeof value === 'boolean' ? value : bad('expected true or false');
    case 'select': {
      const values = (def.options ?? []).map((o) => o.value);
      return typeof value === 'string' && values.includes(value) ? value : bad(`expected one of ${values.join(', ')}`);
    }
    case 'color':
      if (!Array.isArray(value) || value.length !== 3 || !value.every((c) => finite(c) && c >= 0 && c <= 255)) return bad('expected [r, g, b] with each 0..255');
      return [value[0], value[1], value[2]] as [number, number, number];
    default:
      return typeof value === 'string' ? value : bad('expected text');
  }
}

/** A wire end as "node.port" or { node, port }. */
function wireEnd(raw: unknown): { node: string; port: string } | null {
  if (typeof raw === 'string') {
    const at = raw.lastIndexOf('.');
    if (at < 0) return raw ? { node: raw, port: 'out' } : null;
    return at > 0 ? { node: raw.slice(0, at), port: raw.slice(at + 1) } : null;
  }
  if (isObj(raw) && typeof raw.node === 'string' && typeof raw.port === 'string') return { node: raw.node, port: raw.port };
  return null;
}

function checkWire(graph: ApparitionGraph, w: GraphWire, problems: GraphProblem[]): boolean {
  const from = graph.nodes.find((n) => n.id === w.from.node);
  const to = graph.nodes.find((n) => n.id === w.to.node);
  if (!from) { problems.push({ problem: `wire from unknown node "${w.from.node}"` }); return false; }
  if (!to) { problems.push({ problem: `wire to unknown node "${w.to.node}"` }); return false; }
  const out = NODE_BY_TYPE.get(from.type)?.outputs.find((p) => p.key === w.from.port);
  const pin = NODE_BY_TYPE.get(to.type) ? inputPins(NODE_BY_TYPE.get(to.type)!).find((p) => p.key === w.to.port) : undefined;
  if (!out) { problems.push({ node: from.id, problem: `${from.type} has no output "${w.from.port}" (outputs: ${NODE_BY_TYPE.get(from.type)?.outputs.map((o) => o.key).join(', ') || 'none'})` }); return false; }
  if (!pin) { problems.push({ node: to.id, problem: `${to.type} has no input "${w.to.port}"` }); return false; }
  return true;
}

/** A graph from an agent's JSON: known node types, settings in range, wires to real ports. */
function readGraph(raw: Record<string, unknown>, problems: GraphProblem[]): ApparitionGraph {
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 60) : 'Agent Apparition';
  const graph: ApparitionGraph = {
    version: 1,
    id: typeof raw.id === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(raw.id) ? raw.id : creationId(label, takenIds()),
    label,
    ...(typeof raw.description === 'string' ? { description: raw.description.slice(0, 400) } : {}),
    nodes: [],
    wires: [],
  };
  const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  if (!nodes.length) problems.push({ problem: 'graph.nodes is empty' });
  const seen = new Set<string>();
  nodes.forEach((n: unknown, i: number) => addNode(graph, n, problems, seen, i));
  for (const w of Array.isArray(raw.wires) ? raw.wires : []) addWire(graph, w, problems);
  return graph;
}

function addNode(graph: ApparitionGraph, raw: unknown, problems: GraphProblem[], seen = new Set(graph.nodes.map((n) => n.id)), index = graph.nodes.length): void {
  if (!isObj(raw)) { problems.push({ problem: `node ${index} must be { id, type, values }` }); return; }
  const type = String(raw.type ?? '');
  const def = NODE_BY_TYPE.get(type);
  const id = typeof raw.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(raw.id) ? raw.id : `${type.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'node'}${index + 1}`;
  if (!def) { problems.push({ node: id, problem: `unknown node type "${type}" (get_schema("apparition") lists them)` }); return; }
  if (seen.has(id)) { problems.push({ node: id, problem: 'duplicate node id' }); return; }
  seen.add(id);
  const values: Record<string, ParamValue> = defaultValues(def);
  if (raw.values !== undefined && !isObj(raw.values)) problems.push({ node: id, problem: 'values must be an object' });
  for (const [key, v] of Object.entries(isObj(raw.values) ? raw.values : {})) {
    const value = checkValue(id, key, v, problems, type);
    if (value !== undefined) values[key] = value;
  }
  graph.nodes.push({
    id, type, values,
    x: finite(raw.x) ? raw.x : 0,
    y: finite(raw.y) ? raw.y : 0,
  } as GraphNode);
}

function addWire(graph: ApparitionGraph, rawWire: unknown, problems: GraphProblem[]): void {
  const raw = Array.isArray(rawWire) ? { from: rawWire[0], to: rawWire[1] } : rawWire;
  const from = isObj(raw) ? wireEnd(raw.from) : null;
  const to = isObj(raw) ? wireEnd(raw.to) : null;
  if (!from || !to) { problems.push({ problem: 'each wire is { from: "node.port", to: "node.port" }' }); return; }
  const wire: GraphWire = { from, to };
  const range = isObj(raw) ? raw.range : undefined;
  if (range !== undefined) {
    if (Array.isArray(range) && range.length === 2 && range.every((x) => finite(x) && Math.abs(x as number) <= 1e6)) wire.range = [range[0] as number, range[1] as number];
    else problems.push({ node: to.node, problem: 'range must be [low, high]' });
  }
  if (checkWire(graph, wire, problems)) graph.wires.push(wire);
}

function applyPatch(base: ApparitionGraph, patch: Record<string, unknown>, problems: GraphProblem[]): ApparitionGraph {
  const graph = clone(base);
  if (typeof patch.label === 'string' && patch.label.trim()) graph.label = patch.label.trim().slice(0, 60);
  for (const id of Array.isArray(patch.removeNodes) ? patch.removeNodes.map(String) : []) {
    if (!graph.nodes.some((n) => n.id === id)) { problems.push({ node: id, problem: 'removeNodes: no such node' }); continue; }
    graph.nodes = graph.nodes.filter((n) => n.id !== id);
    graph.wires = graph.wires.filter((w) => w.from.node !== id && w.to.node !== id);
  }
  for (const raw of Array.isArray(patch.removeWires) ? patch.removeWires : []) {
    const from = isObj(raw) ? wireEnd(raw.from) : null;
    const to = isObj(raw) ? wireEnd(raw.to) : null;
    const before = graph.wires.length;
    graph.wires = graph.wires.filter((w) => !(from && to && w.from.node === from.node && w.from.port === from.port && w.to.node === to.node && w.to.port === to.port));
    if (graph.wires.length === before) problems.push({ problem: `removeWires: no wire ${JSON.stringify(raw)}` });
  }
  for (const n of Array.isArray(patch.addNodes) ? patch.addNodes : []) addNode(graph, n, problems);
  if (isObj(patch.setValues)) {
    for (const [nodeId, values] of Object.entries(patch.setValues)) {
      const node = graph.nodes.find((n) => n.id === nodeId);
      if (!node) { problems.push({ node: nodeId, problem: 'setValues: no such node' }); continue; }
      if (!isObj(values)) { problems.push({ node: nodeId, problem: 'setValues: expected { key: value }' }); continue; }
      for (const [key, v] of Object.entries(values)) {
        const value = checkValue(nodeId, key, v, problems, node.type);
        if (value !== undefined) node.values[key] = value;
      }
    }
  }
  for (const w of Array.isArray(patch.addWires) ? patch.addWires : []) addWire(graph, w, problems);
  return graph;
}

/** Lay out nodes that came without positions, so the graph opens readable in the Studio. */
function placed(graph: ApparitionGraph): ApparitionGraph {
  const unplaced = graph.nodes.filter((n) => !n.x && !n.y).length;
  return ensureWireIds(unplaced > 1 ? layoutGraph(graph) : graph);
}

function compileProblems(result: CompileResult): GraphProblem[] {
  return result.issues.map((i) => ({ ...(i.node ? { node: i.node } : {}), problem: i.message }));
}

async function coreCheck(result: CompileResult, test: boolean): Promise<{ ok: boolean; issues: string[]; offline?: boolean }> {
  if (!result.bundle) return { ok: false, issues: ['compile produced no bundle'] };
  const core = await validateInCore(bundleProducer(result.bundle), test).catch(() => null);
  if (!core) return { ok: true, issues: [], offline: true };
  return { ok: core.ok, issues: (core.diagnostics ?? []).map((d: BundleIssue) => issueText(d)) };
}

function describeGraph(graph: ApparitionGraph) {
  return {
    id: graph.id,
    label: graph.label,
    ...(graph.description ? { description: graph.description } : {}),
    nodes: graph.nodes.map((n) => ({ id: n.id, type: n.type, values: n.values })),
    wires: graph.wires.map((w) => ({ from: `${w.from.node}.${w.from.port}`, to: `${w.to.node}.${w.to.port}`, ...(w.range ? { range: w.range } : {}) })),
  };
}

// ── get_apparition_graph ────────────────────────────────────────────────

/** Built-in Specters that fork into an editable graph: the ink worlds and the Studio's own looks. */
function builtinIds(): string[] {
  return [...INK_IDS, ...GRAPH_TEMPLATES.map((t) => t.id)];
}
function builtinGraph(id: string): ApparitionGraph | null {
  if ((INK_IDS as readonly string[]).includes(id)) {
    const def = inkDefs.find((d) => d.id === id);
    return def ? ensureWireIds(inkGraph(id, def.defaultParams)) : null;
  }
  const t = GRAPH_TEMPLATES.find((g) => g.id === id);
  return t ? ensureWireIds(t.make()) : null;
}

function systemOfLayer(layerId: unknown) {
  const layer = layerById(layerId);
  if (!layer) return { error: UNKNOWN_LAYER };
  const shaderId = layer.gpuLayerContent?.shaderId ?? '';
  if (layer.type !== 'apparition') return { error: `That is a ${layer.type} layer, not an Apparition layer.` };
  return { layer, shaderId, system: get(apparitionSystems).find((s) => s.shaderId === shaderId) };
}

function getGraph(input: Record<string, unknown>): McpToolResult {
  const target = String(input.target ?? '');
  if (target === 'studio') {
    const open = liveStudio();
    const current = open ? open.get() : draft;
    if (!current) return fail('No studio draft yet. Start one with write_apparition_graph target studio (graph, template or patch).');
    return ok({ target, ...(open ? { live: true, note: 'This is the Studio open on screen: the person may be editing it too.' } : {}), graph: describeGraph(current) });
  }
  if (target === 'builtin') {
    const id = String(input.specterId ?? '');
    const graph = builtinGraph(id);
    if (!graph) return fail('Unknown built-in Specter.', { builtins: builtinIds() });
    return ok({ target, specterId: id, graph: describeGraph(graph), next: 'write_apparition_graph target studio with builtin to fork it into the studio and edit it.' });
  }
  if (target === 'template') {
    const t = GRAPH_TEMPLATES.find((g) => g.id === input.templateId);
    if (!t) return fail('Unknown templateId.', { templates: GRAPH_TEMPLATES.map((g) => g.id) });
    return ok({ target, graph: describeGraph(t.make()) });
  }
  if (target === 'layer') {
    const found = systemOfLayer(input.layerId);
    if ('error' in found) return fail(found.error!);
    if (found.shaderId === STAGE_SHADER_ID) {
      return ok({
        target, layerId: found.layer.id, stage: true,
        objects: instancesOf(found.layer.id).map((s) => ({ id: s.id, system: s.system, label: s.label, place: s.place, hidden: !!s.hidden })),
      });
    }
    if (!found.system?.graph) {
      return fail(`"${found.shaderId}" is a built-in system without an editable graph. Start from a template instead.`);
    }
    return ok({ target, layerId: found.layer.id, system: found.system.id, graph: describeGraph(found.system.graph) });
  }
  return fail('target must be studio, layer, template or builtin.');
}

// ── write_apparition_graph ──────────────────────────────────────────────

async function writeGraph(input: Record<string, unknown>): Promise<McpToolResult> {
  const target = String(input.target ?? '');
  if (target !== 'studio' && target !== 'layer') return fail('target must be studio or layer.');

  if (Array.isArray(input.stageInstances)) return writeStage(input);

  const problems: GraphProblem[] = [];
  let base: ApparitionGraph | null = null;
  let layer = null as ReturnType<typeof layerById>;
  if (target === 'layer') {
    layer = layerById(input.layerId);
    if (!layer) return fail(UNKNOWN_LAYER);
    if (layer.type !== 'apparition') return fail(`That is a ${layer.type} layer. Create one with create_layer type apparition.`);
    if (layer.gpuLayerContent?.shaderId === STAGE_SHADER_ID) return fail('That layer is a Stage: give stageInstances to change its objects.');
  }
  if (isObj(input.graph)) base = readGraph(input.graph, problems);
  else if (typeof input.template === 'string') {
    const t = GRAPH_TEMPLATES.find((g) => g.id === input.template);
    if (!t) return fail(`Unknown template "${input.template}".`, { templates: GRAPH_TEMPLATES.map((g) => g.id) });
    base = t.make();
  } else if (typeof input.builtin === 'string') {
    base = builtinGraph(input.builtin);
    if (!base) return fail(`Unknown built-in Specter "${input.builtin}".`, { builtins: builtinIds() });
  } else if (target === 'studio') base = liveStudio()?.get() ?? draft;
  else {
    const found = systemOfLayer(layer!.id);
    base = 'system' in found && found.system?.graph ? clone(found.system.graph) : null;
  }
  if (!base) return fail(target === 'studio'
    ? 'No draft yet: give graph or template to start one.'
    : 'This layer\'s system has no editable graph: give graph or template.');
  const graph = placed(isObj(input.patch) ? applyPatch(base, input.patch, problems) : base);
  if (problems.length) return fail('The graph was not applied: fix these and try again.', problems);

  const compiled = compileGraph(graph);
  if (compiled.issues.length || !compiled.bundle) return fail('The graph does not compile; nothing was applied.', compileProblems(compiled));
  // On a layer the save below runs the full core check (with a test render) itself.
  const core = target === 'studio' ? await coreCheck(compiled, false) : { ok: true, issues: [] as string[], offline: false };
  if (!core.ok) return fail('The render core rejected the graph; nothing was applied.', core.issues);

  if (target === 'studio') {
    draft = graph;
    // The Studio open on screen shows the change at once, as one undo step.
    const open = liveStudio();
    if (open) open.set(graph, 'AI control changed the graph');
    if (input.openInStudio === true && !open) {
      studioTarget.set(null);
      setTimeout(() => openStudio(clone(graph)), 0);
    }
    return ok({
      target, graph: describeGraph(graph), compiled: { ms: Math.round(compiled.ms), controls: compiled.settings?.length ?? 0 },
      ...(core.offline ? { note: 'The render core is not running, so only the compiler checked it.' } : {}),
      next: 'get_preview_frame target studio to see it; save_apparition_specter to keep it.',
    });
  }

  // On a layer: a new library creation (sources stay immutable, as the Studio does), then the layer shows it.
  const saved = await saveGraph(graph, { name: graph.label });
  if ('error' in saved) return fail(saved.error, saved.details as unknown[] | undefined);
  if (!layerById(layer!.id)) return fail('The layer was removed meanwhile; the system is saved in the library as ' + saved.id + '.');
  const def = get(apparitionSystems).find((s) => s.id === saved.id)?.def;
  oneStep(() => project.updateGPULayerContent(layer!.id, { shaderId: apparitionShaderId(saved.id), params: { ...(def?.defaultParams ?? {}) } }));
  return ok({ target, layerId: layer!.id, system: saved.id, graph: describeGraph(graph) });
}

async function writeStage(input: Record<string, unknown>): Promise<McpToolResult> {
  const list = input.stageInstances as unknown[];
  let layer = layerById(input.layerId);
  if (input.layerId !== undefined && !layer) return fail(UNKNOWN_LAYER);
  if (layer && !stageLayer(layer.id)) return fail('That layer is not a Stage. Leave layerId out to make a new Stage layer.');
  const problems: string[] = [];
  const out: StageInstance[] = [];
  const installed = new Set(get(apparitionSystems).map((s) => apparitionShaderId(s.id)));
  list.forEach((raw, i) => {
    if (!isObj(raw)) { problems.push(`stageInstances[${i}] must be an object`); return; }
    let system = String(raw.system ?? '');
    if (!system.includes(':') && !Object.hasOwn(BUILT_INS, system)) system = apparitionShaderId(system);
    if (!stageable(system)) { problems.push(`stageInstances[${i}]: "${raw.system}" cannot stand on a Stage`); return; }
    if (system.startsWith('apparition:') && !installed.has(system)) { problems.push(`stageInstances[${i}]: no installed system "${raw.system}"`); return; }
    const why = cannotAdd(out, system);
    if (why) { problems.push(`stageInstances[${i}]: ${why}`); return; }
    const place = isObj(raw.place) ? raw.place : {};
    const pos = Array.isArray(place.position) && place.position.length === 3 && place.position.every((c) => finite(c) && Math.abs(c) <= 20)
      ? place.position as [number, number, number]
      : place.position === undefined ? [out.length * 1.4 - 1.4, 0, 0] as [number, number, number] : null;
    if (!pos) { problems.push(`stageInstances[${i}].place.position must be [x, y, z], each -20..20`); return; }
    const scale = place.scale === undefined ? 1 : Number(place.scale);
    if (!(scale >= 0.05 && scale <= 10)) { problems.push(`stageInstances[${i}].place.scale must be 0.05..10`); return; }
    const turn = place.turn === undefined ? 0 : Number(place.turn);
    if (!Number.isFinite(turn)) { problems.push(`stageInstances[${i}].place.turn must be degrees`); return; }
    out.push({
      id: uniqueInstanceId(out),
      system,
      ...(typeof raw.label === 'string' ? { label: raw.label.slice(0, 60) } : {}),
      ...(isObj(raw.params) ? { params: raw.params } : {}),
      place: { position: pos, turn, scale },
    });
  });
  if (!out.length && !problems.length) problems.push('stageInstances is empty');
  if (problems.length) return fail('The Stage was not changed.', problems);

  let layerId = layer?.id ?? '';
  oneStep(() => {
    if (!layerId) {
      const before = layerIds();
      project.addLayer('Agent Stage', 'apparition');
      layerId = newLayerIdSince(before) ?? '';
      if (!layerId) return;
      project.updateGPULayerContent(layerId, {
        shaderId: STAGE_SHADER_ID,
        params: { ...stageDef.defaultParams, stage0System: '', stage1System: '', ...writeInstances(out) },
      });
    } else {
      commitInstances(layerId, out);
    }
  });
  if (!layerId) return fail('The app did not add a Stage layer (the layer limit may be reached).');
  return ok({ layerId, stage: true, objects: out.map((s) => ({ id: s.id, system: s.system, place: s.place })) });
}

// ── save_apparition_specter ─────────────────────────────────────────────

/**
 * One frame of a scene from a private Studio preview session (never program
 * output), after it has settled. The reason comes back when there is none.
 */
export async function previewJpeg(scene: unknown, { settle = 1200, limit = 15000 } = {}): Promise<{ jpeg?: string; reason?: string }> {
  const session = 'mcp-' + Math.random().toString(36).slice(2);
  const ask = (data: Record<string, unknown>) =>
    invoke<{ accepted?: boolean; restart?: boolean; jpeg?: string; error?: string } | null>('native_renderer_apparition_validate', { studioPreview: { session, ...data } });
  const start = performance.now();
  let sent = false;
  let last: string | undefined;
  let replies = 0;
  try {
    while (performance.now() - start < limit) {
      const reply = await ask({ revision: 1, ...(sent ? {} : { scene }) }).catch(() => null);
      if (reply) replies += 1;
      if (reply?.accepted) sent = true;
      if (reply?.restart) sent = false;
      if (reply?.error) return { reason: reply.error };
      if (reply?.jpeg) {
        last = reply.jpeg;
        if (performance.now() - start > settle) return { jpeg: last };
      }
      await new Promise((r) => setTimeout(r, 35));
    }
  } finally {
    await ask({ close: true }).catch(() => {});
  }
  if (last) return { jpeg: last };
  return { reason: replies ? 'the render core drew no frame in time' : 'the render core is not answering' };
}

async function thumbnail(result: CompileResult): Promise<{ dataUrl?: string; reason?: string }> {
  if (!result.bundle) return { reason: 'no bundle' };
  const shot = await previewJpeg(apparitionParams(result.bundle));
  return shot.jpeg ? { dataUrl: 'data:image/jpeg;base64,' + shot.jpeg } : { reason: shot.reason };
}

/** The Studio's Save: layer controls picked automatically, a new id, a core check with a test render, a thumbnail. */
async function saveGraph(graph: ApparitionGraph, meta: { name: string; description?: string }): Promise<{ id: string; thumbnail: boolean; thumbnailNote?: string } | { error: string; details?: unknown }> {
  const label = meta.name.trim().slice(0, 60) || graph.label;
  const id = creationId(label, takenIds());
  let draftToSave: ApparitionGraph = autoControls({ ...clone(graph), label, ...(meta.description ? { description: meta.description.slice(0, 400) } : {}) });
  draftToSave.id = id;
  let compiled = compileGraph(draftToSave);
  if (!compiled.files || !compiled.bundle || compiled.issues.length) {
    draftToSave = { ...clone(graph), id, label };
    compiled = compileGraph(draftToSave);
  }
  if (!compiled.files || !compiled.bundle) return { error: 'The graph does not compile; nothing was saved.', details: compileProblems(compiled) };
  const thumb = await thumbnail(compiled);
  const saved = await installBundle({ ...compiled.files, graph: JSON.stringify(draftToSave), ...(thumb.dataUrl ? { thumbnail: thumb.dataUrl } : {}) }, { exclusive: true });
  if (!saved.id) return { error: 'The render core rejected it; nothing was saved.', details: saved.issues.map(issueText) };
  return { id: saved.id, thumbnail: !!thumb.dataUrl, ...(thumb.reason ? { thumbnailNote: `No thumbnail: ${thumb.reason}.` } : {}) };
}

async function saveSpecter(input: Record<string, unknown>): Promise<McpToolResult> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) return fail('name is required.');
  const target = input.target === 'layer' ? 'layer' : 'studio';
  let graph: ApparitionGraph | null = null;
  if (target === 'studio') graph = draft;
  else {
    const found = systemOfLayer(input.layerId);
    if ('error' in found) return fail(found.error!);
    graph = found.system?.graph ? clone(found.system.graph) : null;
  }
  if (!graph) return fail(target === 'studio' ? 'No studio draft to save: write_apparition_graph target studio first.' : 'That layer\'s system has no editable graph to save.');

  const assign = typeof input.assignToLayerId === 'string' ? input.assignToLayerId : '';
  const assignLayer = assign && assign !== 'new' ? layerById(assign) : null;
  if (assign && assign !== 'new' && (!assignLayer || assignLayer.type !== 'apparition')) {
    return fail('assignToLayerId must be an Apparition layer id, or "new".');
  }
  const saved = await saveGraph(graph, { name, description: typeof input.description === 'string' ? input.description : undefined });
  if ('error' in saved) return fail(saved.error, saved.details as unknown[] | undefined);

  let layerId: string | undefined;
  if (assign) {
    const def = get(apparitionSystems).find((s) => s.id === saved.id)?.def;
    oneStep(() => {
      if (assign === 'new') layerId = playSystem(saved.id, name, { newLayer: true });
      else if (layerById(assign)) {
        layerId = assign;
        project.updateGPULayerContent(assign, { shaderId: apparitionShaderId(saved.id), params: { ...(def?.defaultParams ?? {}) } });
      }
    });
    if (!layerId) return ok({ id: saved.id, saved: true, assigned: false, note: 'Saved, but the layer could not be made (the layer limit may be reached).' });
  }
  return ok({ id: saved.id, shaderId: apparitionShaderId(saved.id), thumbnail: saved.thumbnail, ...(saved.thumbnailNote ? { note: saved.thumbnailNote } : {}), ...(layerId ? { layerId } : {}) });
}

export function isApparitionTool(name: string): boolean {
  return (APPARITION_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeApparitionTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  switch (name) {
    case 'get_apparition_graph': return getGraph(input);
    case 'write_apparition_graph': return writeGraph(input);
    case 'save_apparition_specter': return saveSpecter(input);
    default: return fail(`Unknown tool: ${name}`);
  }
}

/** The compiled draft's scene, for get_preview_frame target studio (with the signal bus at `signals` when given). */
export function draftScene(signals?: (bundle: ApparitionBundle) => ArrayLike<number> | null): { scene?: unknown; bundle?: ApparitionBundle; error?: string } {
  const current = liveStudio()?.get() ?? draft;
  if (!current) return { error: 'No studio draft yet: write_apparition_graph target studio first.' };
  const compiled = compileGraph(current);
  if (!compiled.bundle) return { error: 'The draft does not compile.' };
  return { scene: apparitionParams(compiled.bundle, null, null, null, signals?.(compiled.bundle) ?? null), bundle: compiled.bundle };
}
