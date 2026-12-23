/**
 * Apparition Studio's graph-to-bundle compiler.
 *
 * Checks the graph (known nodes, wires of matching types, one wire per
 * input, no cycles, one output), then writes the same three files a person
 * would: manifest.json, mesh.wgsl and, when the graph uses its own field,
 * field.wgsl. The mesh code is a readable chain of per-node steps; signals
 * wired into settings become inline expressions, so the graph runs as one
 * GPU kernel with no per-frame work in JavaScript.
 *
 * The render core then validates and compiles the result like any bundle.
 */
import { inkDefs } from '../forge/ink';
import type { ParamControl } from '$lib/renderer/gpuShaderTypes';
import type { BundleFiles } from './api';
import { STAGE_CONTROL_KEYS, PARAM_SLOTS, MAX_MESHES, MAX_MESH_VERTICES, MAX_VERTICES, meshVertices, parseBundle, type ApparitionBundle, type ApparitionCapability, type MeshMaterial } from './schema';
import { PARTICLE_BUDGET, mergeField } from './studio/particleNodes';
import { flattenGraph } from './studio/graphPasses';
import { compatible, type ApparitionGraph, type GraphNode, type ParamValue, type PortType } from './studio/graph';
import { exactLoopGraph } from './studio/loopSafe';
import { CONTROL_NODE_TYPES, NODE_BY_TYPE, inputPins, type EmitContext, type FieldAccess, type HostContext, type MeshShape, type NodeDef } from './studio/nodes';
import { SIGNAL_SLOTS, type SigArg, type SigRef, type SignalSlot } from './signals';

export interface CompileIssue {
  node?: string;
  message: string;
}

export interface LayerSetting {
  node: string;
  param: string;
  control: ParamControl;
  slot?: number;
}

export interface CompileResult {
  settings?: LayerSetting[];
  files?: BundleFiles;
  bundle?: ApparitionBundle;
  issues: CompileIssue[];
  /** Milliseconds the compile took. */
  ms: number;
  /** For the Studio's live view: every signal output and wire as a bus slot (sparklines, living wires). Not saved. */
  monitor?: SignalMonitor;
}

export interface SignalMonitor {
  slots: SignalSlot[];
  /** `node:port` → slot. */
  outputs: Record<string, number>;
  /** wire id → the slot the setting it drives follows. */
  wires: Record<string, number>;
}

/** A number as a WGSL f32 literal. */
export function lit(n: number): string {
  if (!Number.isFinite(n)) return '0.0';
  const s = String(Math.round(n * 1e6) / 1e6);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

const linear = (c: number[]) => c.slice(0, 3).map((x) => Math.round(Math.pow(Math.min(255, Math.max(0, Number(x) || 0)) / 255, 2.2) * 1e4) / 1e4) as [number, number, number];
const safeId = (id: string) => id.replace(/[^A-Za-z0-9]/g, '_');

function controlKey(name: string, taken: Set<string>): string {
  const words = String(name).replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let base = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('') || 'control';
  if (!/^[A-Za-z]/.test(base)) base = `c${base}`;
  base = base.slice(0, 28);
  let key = base;
  for (let n = 2; taken.has(key) || (STAGE_CONTROL_KEYS as readonly string[]).includes(key); n++) key = `${base}${n}`;
  taken.add(key);
  return key;
}

export function compileGraph(graph: ApparitionGraph): CompileResult {
  return emitGraph(flattenGraph(graph));
}

// First discover settings actually read by the active mesh/field variant.
// Emit again only if a literal becomes a live uniform or manifest reference.
function emitGraph(graph: ApparitionGraph, plan?: LayerSetting[]): CompileResult {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const done = (r: Omit<CompileResult, 'ms'>): CompileResult => ({ ...r, ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started });
  const issues: CompileIssue[] = [];
  const nodes = new Map<string, GraphNode>();
  const defs = new Map<string, NodeDef>();
  for (const node of graph.nodes) {
    const def = NODE_BY_TYPE.get(node.type);
    if (!def) {
      issues.push({ node: node.id, message: `unknown node type "${node.type}"` });
      continue;
    }
    if (nodes.has(node.id)) issues.push({ node: node.id, message: 'two nodes share this id' });
    nodes.set(node.id, node);
    defs.set(node.id, def);
  }

  // Wires: real ports, matching types, one wire per input (except multi inputs).
  const into = new Map<string, { node: string; port: string }[]>();
  for (const w of graph.wires) {
    const fromDef = defs.get(w.from.node);
    const toDef = defs.get(w.to.node);
    if (!fromDef || !toDef) {
      issues.push({ message: 'a wire connects a missing node' });
      continue;
    }
    const out = fromDef.outputs.find((p) => p.key === w.from.port);
    const pin = inputPins(toDef).find((p) => p.key === w.to.port);
    if (!out || !pin) {
      issues.push({ node: w.to.node, message: `a wire uses a port that does not exist (${w.from.port} → ${w.to.port})` });
      continue;
    }
    if (!compatible(out.type, pin.type)) {
      issues.push({ node: w.to.node, message: `${toDef.label}: ${pin.label} takes ${pin.type}, not ${out.type}` });
      continue;
    }
    const key = `${w.to.node}:${w.to.port}`;
    const list = into.get(key) ?? [];
    if (list.length && !pin.multi) {
      issues.push({ node: w.to.node, message: `${toDef.label}: ${pin.label} has more than one wire` });
      continue;
    }
    list.push(w.from);
    into.set(key, list);
  }
  const source = (node: string, port: string) => into.get(`${node}:${port}`)?.[0];

  // No cycles.
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 2) return true;
    if (state.get(id) === 1) return false;
    state.set(id, 1);
    for (const w of graph.wires) if (w.to.node === id && !visit(w.from.node)) return false;
    state.set(id, 2);
    return true;
  };
  for (const id of nodes.keys()) {
    if (!visit(id)) {
      issues.push({ node: id, message: 'the graph has a loop: a node feeds back into itself' });
      break;
    }
  }

  const outputs = graph.nodes.filter((n) => n.type === 'output');
  if (outputs.length !== 1) issues.push({ message: outputs.length ? 'use one Apparition Output node' : 'add an Apparition Output node' });
  if (issues.length) return done({ issues });
  const out = outputs[0];

  // Parameter slots for control nodes, in graph order.
  const slots = new Map<string, number>();
  const controlKeys = new Map<string, string>();
  const controls: ParamControl[] = [];
  const taken = new Set<string>();
  for (const node of graph.nodes) {
    if (!CONTROL_NODE_TYPES.has(node.type)) continue;
    const v = node.values;
    const name = String(v.name ?? (node.type === 'phaseGeometry' ? 'Geometry' : 'Control')).slice(0, 40) || 'Control';
    const group = String(v.group ?? 'Controls').slice(0, 24) || 'Controls';
    const key = controlKey(name, taken);
    slots.set(node.id, controls.length);
    controlKeys.set(node.id, key);
    if (node.type === 'phaseGeometry') {
      const menu = NODE_BY_TYPE.get(node.type)!.params.find(p => p.key === 'default')!;
      const options = menu.options!;
      const value = options.find(o => o.value === v.default)?.value ?? String(menu.default);
      controls.push({ kind: 'select', key, label: name, group, options, default: value });
    } else if (node.type === 'menuControl') {
      const options = String(v.options ?? '').split('|').map((e) => e.split('=')).filter((e) => e[0]?.trim())
        .map(([value, label]) => ({ value: value.trim(), label: (label ?? value).trim() })).slice(0, 32);
      if (!options.length) options.push({ value: 'a', label: 'A' });
      const value = options.find((o) => o.value === String(v.default))?.value ?? options[0].value;
      controls.push({ kind: 'select', key, label: name, group, options, default: value });
    } else if (node.type === 'toggleControl' || node.type === 'layerSwitch') {
      controls.push({ kind: 'toggle', key, label: name, group, default: v.default !== false });
    } else if (node.type === 'colorControl') {
      const c = Array.isArray(v.default) ? (v.default as number[]) : [255, 160, 60];
      controls.push({ kind: 'color', key, label: name, group, default: [c[0], c[1], c[2]].map((x) => Math.round(Math.min(255, Math.max(0, x)))) as [number, number, number] });
    } else {
      let min = Number(v.min ?? 0);
      let max = Number(v.max ?? 1);
      if (!(max > min)) [min, max] = [Math.min(min, max), Math.max(min, max) + 1];
      const def = Math.min(max, Math.max(min, Number(v.default ?? min)));
      // A graph may explicitly step a count in whole items. Keep continuous
      // controls at the usual 200 divisions if no increment was supplied.
      const step = typeof v.step === 'number' && Number.isFinite(v.step) && v.step > 0
        ? Math.min(max - min, v.step)
        : Math.max((max - min) / 200, 0.0001);
      controls.push({ kind: 'slider', key, label: name, group, min, max, step, default: def });
    }
  }
  if (controls.length > PARAM_SLOTS) issues.push({ message: `${controls.length} controls; a system can expose ${PARAM_SLOTS}` });

  // The signal bus: live signals evaluated once a frame on the host, for
  // settings the kernels do not compute (a Goo's glow, a light's power, a
  // particle field's speed) and for Sound & Motion blocks everywhere.
  const hostSlots: SignalSlot[] = [];
  const hostMemo = new Map<string, number | null>();
  const normOf = new Map<number, number>();
  const pushSlot = (slot: SignalSlot) => {
    if (hostSlots.length >= SIGNAL_SLOTS) {
      issues.push({ message: `more than ${SIGNAL_SLOTS} live signals; simplify the wiring` });
      return SIGNAL_SLOTS - 1;
    }
    hostSlots.push(slot);
    return hostSlots.length - 1;
  };
  const hostVisiting = new Set<string>();
  const slotBlocks = new Map<string, number>();
  function hostSignal(nodeId: string, port: string): number | null {
    const memo = `${nodeId}:${port}`;
    if (hostMemo.has(memo)) return hostMemo.get(memo)!;
    const node = nodes.get(nodeId);
    const def = defs.get(nodeId);
    if (!node || !def || hostVisiting.has(memo)) return null;
    hostVisiting.add(memo);
    let slot: number | null = null;
    if (controlKeys.has(nodeId) && node.type !== 'colorControl') {
      slot = pushSlot({ kind: 'source', source: `param:${controlKeys.get(nodeId)}`, raw: true });
    } else if (def.host) {
      const hc: HostContext = {
        v: (key) => valueOf(node, def, key),
        arg: (key): SigArg => {
          const from = source(nodeId, key);
          if (from) {
            const at = hostSignal(from.node, from.port);
            if (at === null) throw new HostUnavailable();
            return { s: at };
          }
          return Number(valueOf(node, def, key)) || 0;
        },
        push: pushSlot,
        out: (norm, range) => {
          const n = pushSlot(norm);
          const mapped = pushSlot({ kind: 'map', of: n, range });
          normOf.set(mapped, n);
          return mapped;
        },
      };
      try {
        slot = def.host(hc, port);
      } catch (e) {
        if (!(e instanceof HostUnavailable)) throw e;
        slot = null;
      }
    }
    hostVisiting.delete(memo);
    hostMemo.set(memo, slot);
    return slot;
  }
  /** The slot a wire into `node.key` follows: its own sweep when the wire has a range. */
  function wireSlot(node: GraphNode, key: string, from: { node: string; port: string }): number | null {
    const slot = hostSignal(from.node, from.port);
    if (slot === null) return null;
    const wire = graph.wires.find((w) => w.to.node === node.id && w.to.port === key && w.from.node === from.node && w.from.port === from.port);
    const norm = normOf.get(slot);
    if (wire?.range && norm !== undefined && wire.range.every(Number.isFinite)) {
      const memo = `${slot}>${wire.range[0]},${wire.range[1]}`;
      if (!hostMemo.has(memo)) hostMemo.set(memo, pushSlot({ kind: 'map', of: norm, range: [wire.range[0], wire.range[1]] }));
      return hostMemo.get(memo)!;
    }
    return slot;
  }
  const FIXED_KEYS = new Set(['count', 'seed']);
  const liveRef = (node: GraphNode, def: NodeDef, key: string, from: { node: string; port: string }): SigRef | null => {
    if (FIXED_KEYS.has(key)) {
      issues.push({ node: node.id, message: `${def.label}: ${def.params.find((p) => p.key === key)?.label ?? key} is fixed when the system builds, so it cannot follow a live signal` });
      return null;
    }
    const slot = wireSlot(node, key, from);
    return slot === null ? null : { $sig: slot };
  };

  const live = new Map<string, LayerSetting>();
  for (const setting of plan ?? []) {
    if (setting.slot === undefined) continue;
    controls.push(setting.control);
    live.set(setting.node + ':' + setting.param, setting);
  }
  const candidates = new Set<string>();
  function binding(node: GraphNode, key: string) {
    const id = node.id + ':' + key;
    candidates.add(id);
    return live.get(id);
  }

  // Code-generation contexts. `used` records which wired pins a node read.
  const used = new Set<string>();
  const signalMemo = new Map<string, string>();
  const valueOf = (node: GraphNode, def: NodeDef, key: string): ParamValue => {
    const p = def.params.find((x) => x.key === key);
    let value = node.values[key] ?? p?.default ?? 0;
    if (p && (p.kind === 'number' || p.kind === 'int') && typeof value === 'number' && p.min !== undefined && p.max !== undefined) value = Math.min(p.max, Math.max(p.min, value));
    return value;
  };
  // Fields: one function per field node; multiple fields get their own normal/anchor helpers.
  const fieldFns = new Map<string, string>();
  const fieldCode: string[] = [];
  const usedFields = new Set<string>();
  let multiField = false;

  const ctx = (node: GraphNode, geoPos = 'v'): EmitContext => {
    const def = defs.get(node.id)!;
    const wired = (key: string) => {
      const from = source(node.id, key);
      if (from) used.add(`${node.id}:${key}`);
      return from;
    };
    return {
      id: safeId(node.id),
      geoPos,
      v: (key) => valueOf(node, def, key),
      n: (key) => {
        const from = wired(key);
        if (from && defs.get(from.node)?.bus) {
          const slot = wireSlot(node, key, from);
          return slot === null ? '0.0' : `sig(${slot}u)`;
        }
        if (from) return signal(from.node, from.port, 'scalar', geoPos);
        const setting = binding(node, key);
        return setting ? `param(${setting.slot}u)` : lit(Number(valueOf(node, def, key)));
      },
      col: (key) => {
        const from = wired(key);
        if (from) return signal(from.node, from.port, 'color', geoPos);
        const setting = binding(node, key);
        if (setting) return `paramColor(${setting.slot}u)`;
        const c = linear(valueOf(node, def, key) as number[]);
        return `vec3f(${c.map(lit).join(', ')})`;
      },
      m: (key) => {
        const from = wired(key);
        if (from) {
          if (controlKeys.has(from.node) && nodes.get(from.node)?.type !== 'colorControl') return `$${controlKeys.get(from.node)}`;
          const ref = liveRef(node, def, key, from);
          if (ref) return ref as unknown as number;
          if (!FIXED_KEYS.has(key)) issues.push({ node: node.id, message: `${def.label}: ${def.params.find((p) => p.key === key)?.label ?? key} can follow a Sound & Motion block, an Expose Control or math on them, not a signal that changes along the shape` });
        }
        const setting = binding(node, key);
        return setting ? '$' + setting.control.key : Number(valueOf(node, def, key));
      },
      s: (key) => {
        const from = wired(key);
        if (from) {
          const ref = liveRef(node, def, key, from);
          if (ref) return ref as unknown as number;
          if (!FIXED_KEYS.has(key)) issues.push({ node: node.id, message: `${def.label}: ${def.params.find((p) => p.key === key)?.label ?? key} can follow a Sound & Motion block or math on one, not a signal that changes along the shape` });
        }
        return Number(valueOf(node, def, key));
      },
      mc: (key) => {
        const from = wired(key);
        if (from) {
          if (nodes.get(from.node)?.type === 'colorControl') return `$${controlKeys.get(from.node)}`;
          issues.push({ node: node.id, message: `${def.label}: ${key} can follow a Color Control only` });
        }
        const setting = binding(node, key);
        return setting ? '$' + setting.control.key : linear(valueOf(node, def, key) as number[]);
      },
      slot: () => slots.get(node.id) ?? 0,
      slots: (list) => {
        const hit = slotBlocks.get(node.id);
        if (hit !== undefined) return hit;
        const base = hostSlots.length;
        for (const sl of list) pushSlot(sl);
        slotBlocks.set(node.id, base);
        return base;
      },
      field: (key): FieldAccess => {
        const from = source(node.id, key);
        if (!from) return { eval: () => '1e3', normal: () => 'vec3f(0.0, 1.0, 0.0)', anchor: (p) => p };
        if (!multiField) {
          return {
            eval: (p) => `apparitionField(${p}, u.core)`,
            normal: (p) => `fieldNormal(${p})`,
            anchor: (p) => `anchorToField(${p})`,
          };
        }
        const fn = fieldFn(from.node);
        const sid = safeId(from.node);
        return {
          eval: (p) => `${fn}(${p})`,
          normal: (p) => `normal_${sid}(${p})`,
          anchor: (p) => `anchor_${sid}(${p})`,
        };
      },
    };
  };
  function signal(nodeId: string, port: string, want: PortType, geoPos = 'v'): string {
    const memo = `${nodeId}:${port}:${geoPos}`;
    const hit = signalMemo.get(memo);
    if (hit) return hit;
    const node = nodes.get(nodeId)!;
    const def = defs.get(nodeId)!;
    if (!def.signal) {
      issues.push({ node: nodeId, message: `${def.label} is not a signal` });
      return want === 'color' ? 'vec3f(0.0)' : '0.0';
    }
    const expr = def.signal(ctx(node, geoPos), port);
    signalMemo.set(memo, expr);
    return expr;
  }

  const fieldFn = (id: string): string => {
    const hit = fieldFns.get(id);
    if (hit) return hit;
    const node = nodes.get(id)!;
    const def = defs.get(id)!;
    const name = `sdf_${safeId(id)}`;
    fieldFns.set(id, name);
    const inputs: Record<string, string> = {};
    for (const p of def.inputs.filter((p) => p.type === 'field')) {
      const from = source(id, p.key);
      if (from) inputs[p.key] = fieldFn(from.node);
    }
    const expr = def.field ? def.field(ctx(node, 'v'), inputs) : '1e3';
    if (/\b(strip|index|t)\b/.test(expr)) issues.push({ node: id, message: `${def.label}: a field cannot use Strand Coordinates` });
    const body = /\breturn\b/.test(expr) ? `    ${expr}` : `    return ${expr};`;
    fieldCode.push(`// ${def.label} (${id})\nfn ${name}(v: vec3f) -> f32 {\n${body}\n}\n`);
    return name;
  };

  // Discover every field wired into a node or into signals feeding its parameters.
  const scannedSignalFields = new Set<string>();
  const collectSignalFields = (nodeId: string) => {
    if (scannedSignalFields.has(nodeId)) return;
    scannedSignalFields.add(nodeId);
    const def = defs.get(nodeId);
    if (!def) return;
    for (const pin of def.inputs.filter((p) => p.type === 'field')) {
      const src = source(nodeId, pin.key);
      if (!src) issues.push({ node: nodeId, message: `${def.label} needs a field (wire a Refractive Glass or SDF Shape into it)` });
      else usedFields.add(src.node);
    }
    for (const p of def.params) {
      const from = source(nodeId, p.key);
      if (from) collectSignalFields(from.node);
    }
  };

  // Meshes: walk each output mesh back to its emitter.
  type Mesh = { shape: MeshShape; chain: GraphNode[]; material: MeshMaterial; name: string; surfaceCode?: string; sim?: { spawn: string; step: string } };
  const meshes: Mesh[] = [];
  // Each mesh: from an Output input back to its form. Combine forms splits a
  // chain into one mesh per form it takes (the blocks after it apply to each);
  // Dress gives a chain its own material.
  type Start = { from: { node: string; port: string }; matPort?: string };
  const starts: Start[] = [];
  for (const [port, matPort] of [['meshA', 'materialA'], ['meshB', 'materialB']] as const) {
    const from = source(out.id, port);
    if (from) starts.push({ from, matPort });
  }
  for (const from of into.get(`${out.id}:forms`) ?? []) starts.push({ from });
  const materialOf = (node: string | undefined, fallbackPort?: string) => {
    const matFrom = node ? source(node, 'material') : fallbackPort ? source(out.id, fallbackPort) : undefined;
    if (!matFrom) return { material: {} as MeshMaterial, surfaceCode: undefined };
    const n = nodes.get(matFrom.node)!;
    const d = defs.get(matFrom.node);
    return { material: d?.material?.(ctx(n)) ?? {}, surfaceCode: d?.surfaceCode?.(ctx(n)) };
  };
  const walk = (start: { node: string; port: string } | undefined, suffix: GraphNode[], dress: string | undefined, fallbackPort: string | undefined, depth: number) => {
    let from = start;
    const chain: GraphNode[] = [...suffix];
    let dressNode = dress;
    while (from) {
      const node = nodes.get(from.node)!;
      if (node.type === 'combineForms') {
        const forms = into.get(`${node.id}:forms`) ?? [];
        if (!forms.length) issues.push({ node: node.id, message: 'Combine forms has no forms coming in' });
        if (depth < 8) for (const f of forms) walk(f, chain, dressNode, fallbackPort, depth + 1);
        return;
      }
      if (node.type === 'dressForm') {
        dressNode ??= node.id;
        from = source(node.id, 'in');
        if (!from) issues.push({ node: node.id, message: 'Dress has no mesh coming in' });
        continue;
      }
      chain.unshift(node);
      const def = defs.get(node.id)!;
      if (def.shape) break;
      from = source(node.id, 'in');
      if (!from) issues.push({ node: node.id, message: `${def.label} has no mesh coming in` });
    }
    const head = chain[0];
    const headDef = head && defs.get(head.id);
    if (!head || !headDef?.shape) return;
    const shape = headDef.shape(ctx(head));
    const kind = shape.kind;
    for (const node of chain) {
      const def = defs.get(node.id)!;
      if (kind === 'sdf' || kind === 'sim') {
        if (node !== head) issues.push({ node: node.id, message: kind === 'sdf' ? `${def.label} cannot reshape an SDF surface: change its field instead` : `${def.label} cannot reshape a simulation: change its step code instead` });
      } else if (!(kind === 'strip' ? def.strand : def.block)) issues.push({ node: node.id, message: `${def.label} does not work on ${kind === 'strip' ? 'strands' : 'blocks'}` });
      collectSignalFields(node.id);
    }
    const { material, surfaceCode } = materialOf(dressNode, dressNode ? undefined : fallbackPort);
    const dressed = headDef.panelMaterial && !Object.keys(material).length ? headDef.panelMaterial(ctx(head)) : material;
    meshes.push({ shape, chain, material: dressed, name: headDef.label, surfaceCode, ...(kind === 'sim' && headDef.sim ? { sim: headDef.sim(ctx(head)) } : {}) });
  };
  for (const st of starts) walk(st.from, [], undefined, st.matPort ?? 'materialA', 0);
  if (meshes.length > MAX_MESHES) issues.push({ node: out.id, message: `${meshes.length} meshes; a system can draw ${MAX_MESHES}` });
  for (const m of meshes) {
    const v = meshVertices(m.shape.kind, m.shape.maxStrips, m.shape.steps, m.shape.lanes);
    if (v > MAX_MESH_VERTICES) issues.push({ node: m.chain[0].id, message: `${m.name} needs ${v.toLocaleString('en-US')} vertices; one mesh can hold ${MAX_MESH_VERTICES.toLocaleString('en-US')}` });
  }
  const hasSubsystem = !!(source(out.id, 'pelagic') || source(out.id, 'matter') || source(out.id, 'glass') || (into.get(`${out.id}:lenses`)?.length) ||
    (into.get(`${out.id}:cloth`)?.length) || (into.get(`${out.id}:surfaces`)?.length) || (into.get(`${out.id}:media`)?.length) || source(out.id, 'particles') || source(out.id, 'goo') || source(out.id, 'field') || source(out.id, 'ink'));
  if (!meshes.length && !hasSubsystem)
    issues.push({ node: out.id, message: graph.nodes.some(n => n.type === 'inkPlate')
      ? 'Connect Ink World to the Ink port on Apparition Output'
      : 'wire a mesh into the output or connect Mercurial World to Life' });
  const vertices = meshes.reduce((sum, m) => sum + meshVertices(m.shape.kind, m.shape.maxStrips, m.shape.steps, m.shape.lanes), 0);
  if (vertices > MAX_VERTICES) issues.push({ message: `the meshes need ${vertices.toLocaleString('en-US')} vertices; the limit is ${MAX_VERTICES.toLocaleString('en-US')}. Use fewer strands or less detail.` });
  multiField = usedFields.size > 1;

  // mesh.wgsl
  const step = (node: GraphNode, kind: 'strip' | 'blocks') => {
    const def = defs.get(node.id)!;
    const geoPos = kind === 'strip' ? 's.p' : 'b.center';
    const code = (kind === 'strip' ? def.strand : def.block)?.(ctx(node, geoPos)) ?? '';
    return `    // ${def.label} (${node.id})\n    {\n    ${code}\n    }\n`;
  };
  const sims = meshes.filter((m) => m.sim);
  if (sims.length > 1) issues.push({ message: 'a system can run one simulation; put the other on its own layer' });
  const simFns = sims.length ? `fn spawn(i: u32) -> Particle {\n    ${sims[0].sim!.spawn}\n}\nfn step(i: u32, p_in: Particle) -> Particle {\n    var p = p_in;\n    ${sims[0].sim!.step}\n    return p;\n}\n` : '';
  // Identical helpers (passes of one system sharing a plan) are declared once.
  const helperCode = [...new Set([...new Set(meshes.flatMap((m) => m.chain))].map((n) => defs.get(n.id)?.helpers?.(ctx(n)) ?? '').filter(Boolean))].join('');
  const panelForm = (m: Mesh) => m.shape.kind === 'strip' && !!defs.get(m.chain[0].id)?.panelMaterial;
  const chainFns = meshes.map((m, i) => m.shape.kind === 'sdf' || m.shape.kind === 'sim' || panelForm(m) ? '' : m.shape.kind === 'strip'
    ? `fn mesh${i}(strip: u32, t: f32) -> StrandState {\n    var s = StrandState(vec3f(0.0), vec3f(0.0), vec3f(0.0, 1.0, 0.0), 0.003, vec3f(0.0), 0.0);\n${m.chain.map((n) => step(n, 'strip')).join('')}    return s;\n}\n`
    : `fn mesh${i}(index: u32) -> BlockState {\n    let strip = index;\n    let t = 0.0;\n    var b = BlockState(vec3f(0.0, 1.0, 0.0), vec3f(0.1), vec3f(0.0), vec3f(0.0), vec3f(0.0));\n${m.chain.map((n) => step(n, 'blocks')).join('')}    return b;\n}\n`);
  const strips = meshes.map((m, i) => ({ m, i })).filter((x) => x.m.shape.kind === 'strip');
  const blocks = meshes.map((m, i) => ({ m, i })).filter((x) => x.m.shape.kind === 'blocks');
  let entries = '';
  // An open sheet uses the same index grid as a tube. Run the entire
  // deformer chain at each material coordinate, keeping UVs at rest.
  const panels = strips.filter(({ m }) => panelForm(m));
  if (panels.length) {
    for (const { m, i } of panels) {
      chainFns[i] = `fn panel${i}(strip: u32, t: f32, panelV: f32) -> Panel {
    var s = StrandState(vec3f(0.0), vec3f(0.0), vec3f(0.0, 1.0, 0.0), 0.003, vec3f(1.0), 0.0);
    var clothUV = vec2f(t, panelV);
${m.chain.map((n) => step(n, 'strip')).join('')}    return Panel(s.p, clothUV, s.glow);
}
fn mesh${i}(strip: u32, t: f32) -> StrandState {
    let mid = panel${i}(strip, t, 0.5);
    return StrandState(mid.p, mid.p, vec3f(0.,1.,0.), .003, mid.dye, 0.);
}
`;
    }
    entries += `fn hasPanel(i: u32) -> bool { return ${panels.map(({ i }) => `i == ${i}u`).join(' || ')}; }
fn panelPoint(strip: u32, t: f32, v: f32) -> Panel {
${panels.slice(1).map(({ i }) => `    if (u.meshIndex == ${i}u) { return panel${i}(strip,t,v); }\n`).join('')}    return panel${panels[0].i}(strip,t,v);
}
`;
  }
  const profiles = blocks.map(({ m, i }) => {
    const form = m.chain[0];
    const profile = defs.get(form.id)?.prism?.(ctx(form));
    return profile ? `    if (u.meshIndex == ${i}u) { return ${profile}; }\n` : '';
  }).join('');
  if (profiles) entries += `fn prismProfile(index: u32) -> vec2f {\n${profiles}    return vec2f(0.0);\n}\n`;
  if (strips.length) {
    entries += strips.length === 1
      ? `fn weave(strip: u32, t: f32) -> Strand {\n    let s = mesh${strips[0].i}(strip, t);\n    return Strand(s.p, s.radius, s.glow, s.flat);\n}\n`
      : `fn weave(strip: u32, t: f32) -> Strand {\n    var s = mesh${strips[0].i}(strip, t);\n${strips.slice(1).map((x) => `    if (u.meshIndex == ${x.i}u) { s = mesh${x.i}(strip, t); }\n`).join('')}    return Strand(s.p, s.radius, s.glow, s.flat);\n}\n`;
  }
  if (blocks.length) {
    entries += blocks.length === 1
      ? `fn block(index: u32) -> Block {\n    let b = mesh${blocks[0].i}(index);\n    return Block(b.center, b.size, b.rotation, b.glow);\n}\n`
      : `fn block(index: u32) -> Block {\n    var b = mesh${blocks[0].i}(index);\n${blocks.slice(1).map((x) => `    if (u.meshIndex == ${x.i}u) { b = mesh${x.i}(index); }\n`).join('')}    return Block(b.center, b.size, b.rotation, b.glow);\n}\n`;
  }
  const header = `// Generated by Apparition Studio from "${graph.label.replace(/[\r\n]/g, ' ')}". Edit the graph, not this file.\n`;
  const builtIn = source(out.id, 'ink')
    ? '// Ink Worlds use the native illustration renderer. Edit the scene through its graph.\n'
    : '// Mercurial uses built-in GPU kernels. Connect a mesh to generate custom WGSL.\n';
  // A material's own shading: every vertex of its mesh (and its uvs).
  const shaded = meshes.map((m, i) => ({ m, i })).filter((x) => x.m.surfaceCode);
  const surfaceFn = shaded.length
    ? shaded.map(({ m, i }) => `fn surface${i}(p: vec3f, n: vec3f, uv: vec2f, glow: vec3f) -> vec3f {\n    ${m.surfaceCode}\n}\n`).join('')
      + `fn surface(p: vec3f, n: vec3f, uv: vec2f, glow: vec3f) -> vec3f {\n${shaded.map(({ i }) => `    if (u.meshIndex == ${i}u) { return surface${i}(p, n, uv, glow); }\n`).join('')}    return glow;\n}\n`
    : '';
  const mesh = !meshes.length ? header + builtIn : `${header}
struct StrandState { p: vec3f, root: vec3f, dir: vec3f, radius: f32, glow: vec3f, flat: f32 };
struct BlockState { center: vec3f, size: vec3f, rotation: vec3f, glow: vec3f, root: vec3f };

${panels.length ? 'struct Panel { p: vec3f, uv: vec2f, dye: vec3f };\n' : ''}${helperCode}${chainFns.join('\n')}
${entries}${surfaceFn}${simFns}`;

  // field.wgsl: one or more SDF fields. Single glassCore keeps default empty field.wgsl.
  let field = '';
  const fieldList = [...usedFields];
  if (fieldList.length === 1) {
    const fieldNode = fieldList[0];
    if (nodes.get(fieldNode)?.type !== 'glassCore') {
      const name = fieldFn(fieldNode);
      field = `${header}\n${fieldCode.join('\n')}\nfn apparitionField(v: vec3f, core: vec4f) -> f32 {\n    return ${name}(v);\n}\n`;
    }
  } else if (fieldList.length > 1) {
    const helperBlocks: string[] = [];
    for (const fid of fieldList) {
      const name = fieldFn(fid);
      const sid = safeId(fid);
      helperBlocks.push(
`fn normal_${sid}(p: vec3f) -> vec3f {
    let e = vec2f(0.002, 0.0);
    let n = vec3f(
        ${name}(p + e.xyy) - ${name}(p - e.xyy),
        ${name}(p + e.yxy) - ${name}(p - e.yxy),
        ${name}(p + e.yyx) - ${name}(p - e.yyx));
    let l = length(n);
    return select(vec3f(0.0, 1.0, 0.0), n / l, l > 1e-6);
}
fn anchor_${sid}(p: vec3f) -> vec3f {
    var q = p;
    for (var i = 0; i < 6; i++) {
        q -= normal_${sid}(q) * ${name}(q);
    }
    return q;
}
`);
    }
    const primaryName = fieldFn(fieldList[0]);
    field = `${header}\n${fieldCode.join('\n')}\n${helperBlocks.join('\n')}fn apparitionField(v: vec3f, core: vec4f) -> f32 {\n    return ${primaryName}(v);\n}\n`;
  }

  // manifest.json
  const stageNodes = new Set<string>();
  const one = (port: string, parent = out.id) => {
    const from = source(parent, port);
    if (from) stageNodes.add(from.node);
    return from ? { node: nodes.get(from.node)!, def: defs.get(from.node)! } : null;
  };
  const illustration = one('ink');
  let inkPlate: Record<string, unknown> | undefined;
  if (illustration) {
    if (!graph.creatorScene && graph.wires.some(w => w.to.node === out.id && w.to.port !== 'ink' && w.to.port !== 'picture')) {
      issues.push({ node: out.id, message: 'Ink fills the frame. Put the other output branches on a separate layer.' });
    }
    // Unplugging an effect silences it, including default-on effects in the edition.
    inkPlate = { shadows: 0, echo: 0, skin: 0, reach: 0, stride: 0, turn: 0, fracture: 0, mask: 0, cars: 0, robots: 0, shrine: 0, flight: 0, warp: 0, quake: 0, horizon: 0,
      weather: 0, beams: 0, disc: 0, fog: 0, wind: 0, grain: 0, screen: 0, bleed: 0,
      swell: 0, storm: 0, pace: 0, hitForce: 0, palette: 0, windows: 0 };
    const edition = inkDefs.find(d => d.id === ctx(illustration.node).v('sceneId'));
    const collect = (entry: ReturnType<typeof one>) => {
      if (!entry) return;
      const c = ctx(entry.node);
      for (const p of entry.def.params) {
        if (p.key !== 'sceneId' && !edition?.paramSchema.some(control => control.key === p.key)) continue;
        const value = p.kind === 'select' || p.kind === 'toggle' ? c.v(p.key) : p.kind === 'color' ? c.mc(p.key) : c.m(p.key);
        // Ink uses near-black spot colors. Leave enough precision for byte values 1–3.
        inkPlate![p.key] = Array.isArray(value)
          ? (c.v(p.key) as number[]).map(x => Math.pow(x / 255, 2.2))
          : value;
      }
      if (entry.node.type === 'inkMusic') inkPlate!.music = 0.85;
    };
    collect(illustration);
    for (const pin of illustration.def.inputs) collect(one(pin.key, illustration.node.id));
  }
  const glassNode = one('glass');
  const matterNode = one('matter');
  const particlesNode = one('particles');
  const gooNode = one('goo');
  const envNode = one('environment');
  const furNode = one('fur');
  const artMediumNode = one('artMedium');
  const opticalLensNode = one('opticalLens');
  const cameraNode = one('camera');
  const smokeNode = one('smoke');
  const cloths = (into.get(`${out.id}:cloth`) ?? []).map((f) => {
    stageNodes.add(f.node);
    return defs.get(f.node)?.cloth?.(ctx(nodes.get(f.node)!));
  }).filter(Boolean);
  const surfaces = (into.get(`${out.id}:surfaces`) ?? []).map((f) => {
    stageNodes.add(f.node);
    return defs.get(f.node)?.surface?.(ctx(nodes.get(f.node)!));
  }).filter(Boolean);
  const lenses = (into.get(`${out.id}:lenses`) ?? []).slice(0, 7).map((f) => {
    stageNodes.add(f.node);
    return defs.get(f.node)?.lens?.(ctx(nodes.get(f.node)!));
  }).filter(Boolean);
  // Typed world branches lower to one native simulation. Only traverse
  // connected pins so deleting a cable also retires its layer bindings.
  const world = nodes.get(source(out.id, 'pelagic')?.node ?? '')?.type === 'world';
  function service(port: string, parent = out.id): Record<string, number | string> | undefined {
    const entry = one(port, parent);
    if (!entry) return undefined;
    const c = ctx(entry.node);
    if (entry.node.type === 'coating') return undefined; // typed surface settings are stored separately
    if (entry.node.type === 'flight') return cameraNode ? undefined :
      Object.fromEntries(entry.def.params.map(p => [p.key, Number(c.v(p.key))]));
    const fields = Object.fromEntries(entry.def.params.map(p => [p.key, c.m(p.key)]));
    if (entry.def.family !== 'world') return fields;
    if (entry.node.type === 'world') {
      Object.assign(fields, { passage: 1, mirrors: 0, medusae: 0, crystals: 0, plants: 0, audioDrive: 0 });
    }
    for (const input of entry.def.inputs) Object.assign(fields, service(input.key, entry.node.id));
    return fields;
  }
  const smokeEntry = one('fluid');
  const fluid = smokeEntry && Object.fromEntries(smokeEntry.def.params.map(p => {
    const c = ctx(smokeEntry.node);
    return [p.key, p.kind === 'color' ? c.mc(p.key) : c.m(p.key)];
  }));
  const surface = world && one('coating', source(out.id, 'pelagic')!.node);
  const worldLook = surface && Object.fromEntries(surface.def.params.map(p => [p.key, valueOf(surface.node, surface.def, p.key)]));
  const services = Object.fromEntries(['pelagic', 'plankton', 'school', 'thermocline'].map(k => [k, service(k)]));
  const flight = world ? services.pelagic : undefined;
  const lightSources = into.get(`${out.id}:lights`) ?? [];
  const directLights = lightSources.map((f) => {
    stageNodes.add(f.node);
    return defs.get(f.node)?.light?.(ctx(nodes.get(f.node)!));
  }).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const directAreaLights = lightSources.map((f) => {
    stageNodes.add(f.node);
    return defs.get(f.node)?.areaLight?.(ctx(nodes.get(f.node)!));
  }).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const memoryNode = graph.nodes.find((n) => n.type === 'memory');
  const cam = cameraNode?.def.camera?.(ctx(cameraNode.node)) as Record<string, number> | undefined;
  const envData = envNode?.def.environment?.(ctx(envNode.node));
  const skydomeNode = one('skydome');
  const skydome = skydomeNode?.def.skydome?.(ctx(skydomeNode.node));
  const rigData = envNode?.def.lightingRig?.(ctx(envNode.node));
  const lights = [...(rigData?.lights ?? []), ...directLights];
  const areaLights = [...(rigData?.areaLights ?? []), ...directAreaLights];
  const resolvedEnvironment = envData?.environment ?? rigData?.environment;
  const fur = furNode?.def.fur?.(ctx(furNode.node));
  const artMediumData = artMediumNode?.def.artMedium?.(ctx(artMediumNode.node));
  const opticalLensData = opticalLensNode?.def.opticalLens?.(ctx(opticalLensNode.node));
  const matter = matterNode?.def.matter?.(ctx(matterNode.node));
  const particles = particlesNode?.def.particles?.(ctx(particlesNode.node));
  const goo = gooNode?.def.goo?.(ctx(gooNode.node));
  if (goo && gooNode) {
    // Graphs from before Background: a sweep when they drew one.
    if (gooNode.node.values.background === undefined && Number(goo.backdrop) > 0) goo.background = 'sweep';
    // The node's layer-control preferences reach the Goo's layer controls too.
    const prefs = Object.entries(gooNode.node.layerControls ?? {});
    const hide = prefs.filter(([, p]) => p.mode === 'hide').map(([k]) => k);
    const labels = Object.fromEntries(prefs.filter(([, p]) => p.label?.trim()).map(([k, p]) => [k, p.label!.trim().slice(0, 40)]));
    if (hide.length || Object.keys(labels).length) goo.layer = { ...(hide.length ? { hide } : {}), ...(Object.keys(labels).length ? { labels } : {}) };
  }
  // A particle field: the hub's settings, then its render modes, finishes,
  // forces and emitter, merged into one description (particleNodes.ts).
  const fieldEntry = one('field');
  let pfield: Record<string, unknown> | undefined;
  if (fieldEntry) {
    pfield = {};
    const hub = fieldEntry.node;
    const part = (node: GraphNode) => {
      stageNodes.add(node.id);
      const p = defs.get(node.id)?.fieldPart?.(ctx(node));
      if (p) mergeField(pfield!, p);
      return p;
    };
    const wired = (port: string) => (into.get(`${hub.id}:${port}`) ?? []).map((f) => nodes.get(f.node)!).filter(Boolean);
    part(hub);
    const renders = wired('render');
    for (const n of renders) part(n);
    if (renders.some((n) => n.type === 'pGrains')) mergeField(pfield, { modes: { grains: true } });
    for (const n of [...wired('finish'), ...wired('quality'), ...wired('forces')]) part(n);
    const emitter = wired('emitter')[0];
    const born = emitter ? part(emitter) : undefined;
    if (born?.picture) {
      const t = (pfield.target as unknown[] | undefined) ?? [];
      pfield.target = [3, t[1] ?? 6, t[2] ?? 0.45, t[3] ?? 8];
      delete pfield.picture;
    }
    // A Dancer brings its own start: particles gather on the body.
    if (!emitter && !wired('forces').some((n) => n.type === 'pDancer')) issues.push({ node: hub.id, message: 'Particle Field has no emitter: wire a Point Set, Ball or Ring Emitter into it' });
    // The count sizes the field's buffers and every mode's budget below, so
    // it is fixed when the system compiles: a count that follows a control
    // takes the control's value here (never `Number('$key')`, which is NaN).
    let rawCount: unknown = pfield.count;
    if (typeof rawCount === 'string' && rawCount.startsWith('$')) {
      const control = controls.find((c) => c.key === (rawCount as string).slice(1));
      rawCount = control?.kind === 'slider' ? control.default : hub.values.count;
    }
    const wanted = Number(rawCount);
    // Keep every mode within what the render core holds at its measured cost.
    const count = Math.min(PARTICLE_BUDGET.grains, Math.max(1000, Number.isFinite(wanted) && wanted > 0 ? wanted : 400_000));
    pfield.count = count;
    const modes = (pfield.modes ?? {}) as Record<string, unknown>;
    for (const k of ['spheres', 'meshes', 'wires', 'puffs', 'links'] as const) {
      if (typeof modes[k] === 'number') modes[k] = Math.min(modes[k] as number, PARTICLE_BUDGET[k] / count);
    }
    pfield.modes = modes;
  }
  // Picture effects: from the Output's Picture effects input back to the first block (which reads the scene).
  let post: { passes: unknown[]; picture?: string } | undefined;
  {
    let from = source(out.id, 'picture');
    const passes: unknown[] = [];
    const pictures = new Set<string>();
    const seen = new Set<string>();
    while (from && !seen.has(from.node)) {
      seen.add(from.node);
      const node = nodes.get(from.node)!;
      const def = defs.get(from.node)!;
      stageNodes.add(node.id);
      const c = ctx(node);
      if (def.fx) {
        if (node.type === 'customMagic' && String(node.values.mode ?? 'fx') !== 'fx') issues.push({ node: node.id, message: 'Custom Magic: set Mode to 2D effect to use it as a picture effect' });
        const effect = def.fx(c);
        passes.unshift(...(Array.isArray(effect) ? effect : [effect]));
        const pic = source(node.id, 'picture');
        const pdef = pic && defs.get(pic.node);
        if (pic && pdef?.picture) {
          pictures.add(pdef.picture(ctx(nodes.get(pic.node)!)));
          stageNodes.add(pic.node);
        }
      } else if (def.picture) {
        issues.push({ node: node.id, message: `${def.label} is a second picture: wire it into an effect's Second picture input` });
      }
      from = source(node.id, 'in');
    }
    if (pictures.size > 1) issues.push({ node: out.id, message: 'Picture effects can share one second picture; use the same Live picture for all of them' });
    if (passes.length > 6) issues.push({ node: out.id, message: `${passes.length} picture effects; a system can run 6` });
    if (passes.length) post = { passes: passes.slice(0, 6), ...(pictures.size ? { picture: [...pictures][0] } : {}) };
  }
  // Media forms: the person's own models, splats, SVGs and text, drawn by the core's own paths.
  const media = (into.get(`${out.id}:media`) ?? []).flatMap((f) => {
    stageNodes.add(f.node);
    const d = defs.get(f.node)?.media?.(ctx(nodes.get(f.node)!));
    return d ? [d] : [];
  });
  if (media.length > 4) issues.push({ node: out.id, message: `${media.length} media forms; a system can show 4` });
  if (media.filter((m) => m.kind === 'text' || m.kind === 'svg').length > 1) issues.push({ node: out.id, message: 'a system can show one text or SVG as itself; use Shape for more' });
  const motion = memoryNode ? NODE_BY_TYPE.get('memory')!.motion!(ctx(memoryNode)) : { speed: 1, pressure: 0.3, fracture: 0.3, memory: 0.5, regrowth: 0.5 };
  const capabilities: ApparitionCapability[] = [];
  if (fluid) capabilities.push('fluid');
  if (cloths.length) capabilities.push('cloth');
  const manifest = {
    schemaVersion: 1,
    ...(capabilities.length ? { capabilities } : {}),
    // Every node on loop-safe time: the Render to video Perfect Loop can be exact.
    ...(exactLoopGraph(graph) ? { loop: 'exact' as const } : {}),
    id: graph.id,
    label: graph.label,
    author: '',
    description: graph.description ?? 'Made in Apparition Studio.',
    category: 'Studio',
    tags: ['studio'],
    meshes: meshes.map((m) => ({
      name: m.name, kind: m.shape.kind, maxStrips: m.shape.maxStrips, steps: m.shape.steps, lanes: m.shape.lanes,
      ...(m.shape.kind === 'sdf' ? { extent: m.shape.extent ?? 1.25 } : {}),
      count: binding(m.chain[0], 'count')?.control.key ?? m.shape.maxStrips, castsShadow: m.shape.castsShadow ?? true, ...(m.shape.span ? { span: Math.ceil(m.shape.span) } : {}), material: m.material,
    })),
    ...(glassNode?.def.glass ? { glass: glassNode.def.glass(ctx(glassNode.node)) } : {}),
    motion,
    controls,
    looks: [],
    ...(hostSlots.length ? { signals: hostSlots } : {}),
    stage: {
      ...services,
      ...(cam ? {
        camera: {
          orbit: cam.orbit, distance: cam.distance, height: cam.height, target: [cam.targetX ?? 0, cam.targetY, cam.targetZ ?? 0],
          lens: cam.lens, focus: cam.focus, fStop: cam.fStop,
          ...(cam.sensorWidth !== undefined ? { sensorWidth: cam.sensorWidth } : {}),
          ...(cam.roll ? { roll: cam.roll } : {}),
          ...(cam.orbitSpeed ? { orbitSpeed: cam.orbitSpeed } : {}),
          ...(cam.dolly ? { dolly: cam.dolly, dollyPeriod: cam.dollyPeriod } : {}),
          ...(cam.drift ? { drift: cam.drift } : {}),
        },
      } : {}),
      ...(resolvedEnvironment ? { environment: resolvedEnvironment } : {}),
      ...(skydome ? { skydome } : {}),
      ...(lights.length ? { lights } : {}),
      ...(areaLights.length ? { areaLights } : {}),
      ...(fur ? { fur } : {}),
      ...(artMediumData?.painterlySplats ? { painterlySplats: artMediumData.painterlySplats } : {}),
      ...(fluid ? { smoke: fluid } : {}),
      ...(worldLook ? { worldLook } : {}),
      ...(matter ? { matter } : {}),
      ...(lenses.length ? { lenses } : {}),
      ...(cloths.length ? { cloth: cloths } : {}),
      ...(surfaces.length ? { surfaces } : {}),
      ...(particles ? { particles } : {}),
      ...(goo ? { goo } : {}),
      ...(inkPlate ? { inkPlate } : {}),
      ...(pfield ? { field: pfield } : {}),
      ...(post ? { post } : {}),
      ...(media.length ? { media: media.slice(0, 4) } : {}),
      fog: { density: smokeNode?.def.smoke?.(ctx(smokeNode.node)) ?? (world ? 0.004 : 0.008), ...(rigData?.fog ?? {}), ...(envData?.fog ?? {}) },
      optics: {
        bloom: cam?.bloom ?? flight?.bloom ?? (world ? 0.095 : 0.04),
        exposure: cam?.exposure ?? flight?.exposure ?? (world ? 1.05 : 1),
        ...(rigData?.optics ?? {}),
        ...(envData?.optics ?? {}),
        ...(opticalLensData ?? {}),
        ...(artMediumData?.medium ? { medium: artMediumData.medium } : {}),
      },
    },
  };

  // A wire into a setting the node never reads (a light's color, a count).
  for (const w of graph.wires) {
    const def = defs.get(w.to.node);
    if (def?.params.some((p) => p.key === w.to.port) && !used.has(`${w.to.node}:${w.to.port}`) && meshesOrStageUse(w.to.node)) {
      issues.push({ node: w.to.node, message: `${def.label}: ${def.params.find((p) => p.key === w.to.port)?.label} cannot follow a wire` });
    }
  }
  function meshesOrStageUse(id: string): boolean {
    return meshes.some((m) => m.chain.some((n) => n.id === id)) || [...signalMemo.keys()].some((k) => k.startsWith(`${id}:`)) || stageNodes.has(id);
  }

  if (issues.length) return done({ issues });
  if (!plan) {
    const settings: LayerSetting[] = [];
    const priority = new Map<LayerSetting, number>();
    const repeats = new Map<string, number>();
    for (const node of graph.nodes) {
      const def = defs.get(node.id)!;
      const params = def.params.filter(p => candidates.has(node.id + ':' + p.key) &&
        !source(node.id, p.key) && ['number', 'int', 'color'].includes(p.kind));
      if (!params.length) continue;
      const occurrence = (repeats.get(node.type) ?? 0) + 1;
      repeats.set(node.type, occurrence);
      const group = def.label.slice(0, 20) + (occurrence > 1 ? ' ' + occurrence : '');
      for (const p of params) {
        const pref = node.layerControls?.[p.key];
        // Key identity is independent of labels, positions and uniform order.
        let hash = 2166136261;
        for (const ch of JSON.stringify([node.id, node.type, p.key])) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
        const key = 'node_' + (hash >>> 0).toString(36);
        if (taken.has(key)) { issues.push({ node: node.id, message: 'Layer control key collision' }); continue; }
        taken.add(key);
        const base = { key, group, label: pref?.label?.trim().slice(0, 40) || p.label };
        const value = valueOf(node, def, p.key);
        const max = p.key === 'count' ? Number(value) : p.max;
        if (p.kind !== 'color' && !(Number(max) > Number(p.min))) continue;
        const control: ParamControl = p.kind === 'color'
          ? { ...base, kind: 'color', default: value as [number, number, number] }
          : { ...base, kind: 'slider', min: p.min!, max: max!, step: p.step ?? 0.01, default: Number(value) };
        const setting = { node: node.id, param: p.key, control };
        settings.push(setting);
        // Pinned settings publish here; the automatic picks are made on save
        // (studio/autoControls.ts), which also honours hide and the label.
        if (pref?.mode === 'pin') priority.set(setting, -1);
      }
    }
    const room = PARAM_SLOTS - controls.length;
    const ranked = [...priority.keys()].sort((a,b) => priority.get(a)! - priority.get(b)!);
    if (ranked.filter(s => priority.get(s) === -1).length > room) {
      issues.push({ message: 'Too many pinned layer controls. Unpin a setting or remove an Expose control.' });
    }
    const selected = new Set(ranked.slice(0, room));
    let slot = controls.length;
    for (const s of settings) if (selected.has(s)) s.slot = slot++;
    if (issues.length) return done({ issues, settings });
    if (selected.size) return done(emitGraph(graph, settings));
    plan = settings;
  }
  const files: BundleFiles = { manifest: JSON.stringify(manifest, null, 2), mesh, field };
  const parsed = parseBundle(files);
  for (const i of parsed.issues) issues.push({ message: `${i.file}: ${i.message}` });
  // The live view's slots, added after the manifest is written so the bundle never carries them.
  const kept = issues.length;
  const monitor: SignalMonitor = { slots: hostSlots, outputs: {}, wires: {} };
  for (const node of graph.nodes) {
    const def = defs.get(node.id);
    if (def?.family !== 'signal') continue;
    for (const o of def.outputs) {
      if (o.type !== 'scalar') continue;
      const slot = hostSignal(node.id, o.key);
      if (slot !== null) monitor.outputs[`${node.id}:${o.key}`] = slot;
    }
  }
  for (const w of graph.wires) {
    const to = nodes.get(w.to.node);
    if (!w.id || !to || !defs.get(w.from.node)?.outputs.some((o) => o.key === w.from.port && o.type === 'scalar')) continue;
    const slot = wireSlot(to, w.to.port, w.from);
    if (slot !== null) monitor.wires[w.id] = slot;
  }
  issues.length = kept;
  return done({ files, bundle: parsed.bundle, issues, settings: plan, monitor: { ...monitor, slots: [...hostSlots] } });
}

/** A signal that cannot be evaluated on the host (it changes along the shape). */
class HostUnavailable extends Error {}
