<script lang="ts">
  import { POUR_SETTINGS, pourGroup, PARAM_SLOTS } from '../schema';
  import { tick } from 'svelte';
  import { completeWithAI } from '$lib/api/ai-client';
  import { compileGraph, type CompileResult } from '../compiler';
  import { graphFromPrompt } from '../copilot';
  import { aiSettings, installBundle, playSystem, studioTarget, takenIds } from '../actions';
  import { validateInCore } from '../api';
  import { apparitionParams } from '../scene';
  import { project } from '../../stores/layers';
  import { DEFAULT_SLOTS, STAGE_SHADER_ID, stageDef, stageParams } from '../../forge/apparitionStage';
  import Monitor from './Monitor.svelte';
  import { acceptsControl, connect, mutateTopology, suggestions, randomGraph, type RandomMode } from './creative';
  import { issueText } from '../schema';
  import {
    PORT_COLORS,
    compatible,
    emptyGraph,
    newNodeId,
    type ApparitionGraph,
    type GraphNode,
    type ParamValue,
    type PortType,
  } from './graph';
  import {
    FAMILY_LABELS,
    NODE_BY_TYPE,
    NODE_DEFS,
    defaultValues,
    inputPins,
    type NodeDef,
    type ParamDef,
  } from './nodes';
  import { GRAPH_TEMPLATES, layoutGraph, nodeHeight } from './templates';

  interface Props {
    graph?: ApparitionGraph;
  }
  let { graph: initial }: Props = $props();

  let graph = $state<ApparitionGraph>({ autoControls: true, ...(initial ? JSON.parse(JSON.stringify(initial)) : GRAPH_TEMPLATES[0].make()) });
  let choosing = $state(!initial);
  let selected = $state<string | null>(null);
  let selectedWire = $state<number | null>(null);
  let pan = $state({ x: 0, y: 0 });
  let zoom = $state(0.8);
  let canvas = $state<HTMLDivElement | null>(null);
  let paletteQuery = $state('');
  let view = $state<'graph' | 'mesh' | 'field' | 'manifest'>('graph');
  let status = $state('');
  let busy = $state(false);
  let copilotPrompt = $state('');
  let copilotChange = $state(false);
  let copilotIssues = $state<string[]>([]);
  const target = $studioTarget?.edit;
  const stages = $derived($project.layers.filter((l) => l.gpuLayerContent?.shaderId === STAGE_SHADER_ID));
  let destination = $state(
    target?.layerId ?? stages.find((l) => l.id === $project.selectedLayerId)?.id ?? stages[0]?.id ?? '',
  );
  let moving = -1;
  let beforeDrag = '';
  const future: string[] = [];
  let scrub = '';
  let coreIssues = $state<string[]>([]);
  const history: string[] = [];

  const NODE_W = 196;
  const HEAD = 26;
  const ROW = 19;

  const result: CompileResult = $derived(compileGraph(graph));
  const vertices = $derived(
    result.bundle?.manifest.meshes.reduce(
      (sum, m) => sum + (m.kind === 'blocks' ? m.maxStrips * 24 : m.maxStrips * (m.steps + 1) * m.lanes),
      0,
    ) ?? 0,
  );

  let inStage = $state(!!target);
  const previewStage = $derived(stages.find((l) => l.id === destination)?.gpuLayerContent?.params);
  const previewSlot = $derived(
    target?.slot ?? DEFAULT_SLOTS.findIndex(([id], i) => !(previewStage?.[`stage${i}System`] ?? id)),
  );
  const scene = $derived.by(() => {
    if (!result.bundle) return '';
    if (!inStage || !previewStage || previewSlot < 0) return JSON.stringify(apparitionParams(result.bundle));
    const key = 'stage' + previewSlot;
    const values = target ? previewStage[key + 'Params'] : {};
    const draft = { id: '_studioDraft', scene: apparitionParams(result.bundle, values) };
    return JSON.stringify(
      stageParams({ ...previewStage, [key + 'System']: draft.id, [key + 'Hidden']: false }, null, draft),
    );
  });
  function remember(snapshot: string) {
    future.length = 0;
    history.push(snapshot);
    if (history.length > 80) history.shift();
  }
  function mutate(fn: () => void) {
    const before = JSON.stringify(graph);
    fn();
    if (before !== JSON.stringify(graph)) remember(before);
    selectedWire = null;
  }
  function restore(from: string[], to: string[]) {
    const prev = from.pop();
    if (prev) {
      to.push(JSON.stringify(graph));
      graph = JSON.parse(prev);
      selected = null;
      selectedWire = null;
      wireDrag = null;
      drag = null;
      moving = -1;
    }
  }
  function undo() {
    restore(history, future);
  }
  function redo() {
    restore(future, history);
  }
  function replace(next: ApparitionGraph) {
    next.autoControls ??= true;
    mutate(() => (graph = next));
    selected = null;
    choosing = false;
    view = 'graph';
    status = '';
    coreIssues = [];
    moving = -1;
    wireDrag = null;
    drag = null;
    void tick().then(fit);
  }
  function vary() {
    const next: ApparitionGraph = JSON.parse(JSON.stringify(graph));
    for (const n of next.nodes) {
      if (selected && selected !== n.id) continue;
      const def = defOf(n);
      if (!def || ['camera', 'spotlight', 'rimLight', 'expose', 'midiCc'].includes(n.type)) continue;
      for (const p of def.params) {
        if (wiredPin(n.id, p.key)) continue;
        if (p.kind === 'color')
          n.values[p.key] = [0, 1, 2].map(() => Math.floor(255 * Math.random())) as [number, number, number];
        if (p.kind !== 'number' || p.min === undefined || p.max === undefined || p.step === 1) continue;
        const value = Number(n.values[p.key] ?? p.default);
        const delta = Math.min(p.max - p.min, Math.max(Math.abs(value) * 2, 0.35)) * (Math.random() - 0.5) * 0.65;
        n.values[p.key] = Math.min(p.max, Math.max(p.min, Number((value + delta).toFixed(3))));
      }
    }
    mutate(() => (graph = next));
  }
  let randomMode = $state<RandomMode>('wild');
  let replaySeed = $state<number | undefined>();
  function surprise(seed = crypto.getRandomValues(new Uint32Array(1))[0]) {
    replaySeed = seed;
    replace(randomGraph(seed, randomMode));
  }
  function evolve() {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    replace(mutateTopology(graph, seed));
  }
  function detach(e: PointerEvent, node: string, port: string) {
    e.stopPropagation();
    const indices = graph.wires
      .map((w, i) => (w.to.node === node && w.to.port === port ? i : -1))
      .filter((i) => i >= 0);
    const i = indices.find((i) => i === selectedWire) ?? indices[0];
    if (i === undefined) return;
    if (indices.length > 1 && !indices.includes(selectedWire ?? -1)) {
      status = 'Select a cable to move, or right-click the cable to disconnect.';
      return;
    }
    selectedWire = i;
    selected = null;
    if (e.button !== 0) return;
    const end = graph.wires[i].from;
    const n = nodeById.get(end.node);
    const pin = n && defOf(n)?.outputs.find((p) => p.key === end.port);
    if (n && pin) {
      portDown(e, n, end.port, pin.type);
      moving = i;
    }
  }
  const shownDefs = $derived(
    NODE_DEFS.filter((d) => d.type !== 'output' || !graph.nodes.some((n) => n.type === 'output')).filter(
      (d) => !paletteQuery || `${d.label} ${d.description}`.toLowerCase().includes(paletteQuery.toLowerCase()),
    ),
  );

  function addNode(def: NodeDef) {
    const rect = canvas?.getBoundingClientRect();
    const cx = rect ? (rect.width / 2 - pan.x) / zoom : 200;
    const cy = rect ? (rect.height / 2 - pan.y) / zoom : 200;
    mutate(() => {
      const id = newNodeId(graph, def.type);
      graph.nodes.push({
        id,
        type: def.type,
        x: cx - NODE_W / 2 + (graph.nodes.length % 5) * 14,
        y: cy - 60 + (graph.nodes.length % 5) * 14,
        values: defaultValues(def),
      });
      selected = id;
    });
  }

  function removeSelected() {
    if (selectedWire !== null) {
      const i = selectedWire;
      mutate(() => graph.wires.splice(i, 1));
      selectedWire = null;
      return;
    }
    if (!selected) return;
    const id = selected;
    mutate(() => {
      graph.nodes = graph.nodes.filter((n) => n.id !== id);
      graph.wires = graph.wires.filter((w) => w.from.node !== id && w.to.node !== id);
    });
    selected = null;
  }

  // ── Geometry of ports ────────────────────────────────────────────────
  const defOf = (n: GraphNode) => NODE_BY_TYPE.get(n.type);
  function outPoint(n: GraphNode, port: string) {
    const def = defOf(n);
    const i = Math.max(0, def?.outputs.findIndex((p) => p.key === port) ?? 0);
    return { x: n.x + NODE_W, y: n.y + HEAD + 4 + i * ROW + ROW / 2 };
  }
  function inPoint(n: GraphNode, port: string) {
    const def = defOf(n);
    const outs = def?.outputs.length ?? 0;
    const i = Math.max(0, def ? inputPins(def).findIndex((p) => p.key === port) : 0);
    return { x: n.x, y: n.y + HEAD + 4 + (outs + i) * ROW + ROW / 2 };
  }
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  };
  const nodeById = $derived(new Map(graph.nodes.map((n) => [n.id, n])));
  const wirePaths = $derived(
    graph.wires.map((w) => {
      const a = nodeById.get(w.from.node);
      const b = nodeById.get(w.to.node);
      const outType = a ? defOf(a)?.outputs.find((p) => p.key === w.from.port)?.type : undefined;
      return {
        d: a && b ? curve(outPoint(a, w.from.port), inPoint(b, w.to.port)) : '',
        color: outType ? PORT_COLORS[outType] : '#dce0e8',
      };
    }),
  );

  // ── Pointer: pan, node drag, wire drag ───────────────────────────────
  let drag: { kind: 'pan' | 'node'; id?: string; sx: number; sy: number; ox: number; oy: number } | null = null;
  let wireDrag = $state<{ node: string; port: string; type: PortType; x: number; y: number } | null>(null);

  function toGraph(e: PointerEvent) {
    const rect = canvas!.getBoundingClientRect();
    return { x: (e.clientX - rect.left - pan.x) / zoom, y: (e.clientY - rect.top - pan.y) / zoom };
  }

  function canvasDown(e: PointerEvent) {
    if (choosing || e.button !== 0 || (e.target as HTMLElement).closest('.node')) return;
    selected = null;
    selectedWire = null;
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
  }

  function nodeDown(e: PointerEvent, n: GraphNode) {
    if (e.button !== 0) return;
    e.stopPropagation();
    selected = n.id;
    selectedWire = null;
    beforeDrag = JSON.stringify(graph);
    drag = { kind: 'node', id: n.id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y };
  }

  function portDown(e: PointerEvent, n: GraphNode, port: string, type: PortType) {
    e.stopPropagation();
    const p = toGraph(e);
    moving = -1;
    wireDrag = { node: n.id, port, type, x: p.x, y: p.y };
  }

  function move(e: PointerEvent) {
    if (wireDrag) {
      const p = toGraph(e);
      wireDrag = { ...wireDrag, x: p.x, y: p.y };
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (drag.kind === 'pan') pan = { x: drag.ox + dx, y: drag.oy + dy };
    else {
      const n = graph.nodes.find((x) => x.id === drag!.id);
      if (n) {
        n.x = Math.round(drag.ox + dx / zoom);
        n.y = Math.round(drag.oy + dy / zoom);
      }
    }
  }

  function up(e: PointerEvent) {
    if (wireDrag) {
      const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>(
        '[data-in-port]',
      );
      const from = wireDrag;
      wireDrag = null;
      if (target) {
        const to = { node: target.dataset.node!, port: target.dataset.inPort! };
        mutate(() => {
          if (!connect(graph, { from: { node: from.node, port: from.port }, to }, moving))
            status = 'Incompatible, duplicate or circular connection.';
          else status = '';
        });
      } else if (
        moving >= 0 &&
        document.elementFromPoint(e.clientX, e.clientY)?.closest('.canvas') &&
        !document.elementFromPoint(e.clientX, e.clientY)?.closest('.node')
      ) {
        mutate(() => graph.wires.splice(moving, 1));
      }
      moving = -1;
    }
    if (drag?.kind === 'node' && beforeDrag && beforeDrag !== JSON.stringify(graph)) remember(beforeDrag);
    scrub = '';
    drag = null;
  }

  function wheel(e: WheelEvent) {
    if (choosing) return;
    e.preventDefault();
    const rect = canvas!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const next = Math.min(2, Math.max(0.25, zoom * Math.exp(-e.deltaY * 0.0015)));
    pan = { x: mx - ((mx - pan.x) * next) / zoom, y: my - ((my - pan.y) * next) / zoom };
    zoom = next;
  }

  function key(e: KeyboardEvent) {
    const typing = (e.target as HTMLElement).closest('input, textarea, select');
    if (!typing && ['Delete', 'Backspace', 'Escape'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (e.key === 'Escape' && !typing) {
      if (wireDrag) {
        wireDrag = null;
        moving = -1;
        return;
      }
      if (choosing) {
        choosing = false;
        return;
      }
      close();
      return;
    }
    if (typing) return;
    if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    }
  }

  // ── Settings ─────────────────────────────────────────────────────────
  const selectedNode = $derived(selected ? (nodeById.get(selected) ?? null) : null);
  let liquidTab = $state('Material');
  const liquidTabs = ['Material', 'Emitter', 'Emitter B', 'Emitter C', 'Fluid forces', 'Surface detail'];
  function liquidGroup(key: string) {
    if (['stageCollision', 'floor', 'pour'].includes(key)) return 'Emitter';
    if (key === 'liquidSurface') return 'Surface detail';
    return POUR_SETTINGS.some(([k]) => k === key) ? pourGroup(key) : 'Material';
  }
  const selectedDef = $derived(selectedNode ? (defOf(selectedNode) ?? null) : null);
  const wiredPin = (node: string, port: string) => graph.wires.find((w) => w.to.node === node && w.to.port === port);

  const choices = $derived(suggestions(graph, selectedNode, selectedWire));
  function controlPreference(n: GraphNode, key: string, mode: string, label?: string) {
    mutate(() => {
      n.layerControls ??= {};
      const prev = n.layerControls[key];
      n.layerControls[key] = {
        mode: mode === 'hide' || mode === 'pin' ? mode : undefined,
        label: label === undefined ? prev?.label : label.trim(),
      };
    });
  }
  function setValue(n: GraphNode, p: ParamDef, value: ParamValue) {
    if (scrub && scrub === n.id + p.key) n.values[p.key] = value;
    else mutate(() => (n.values[p.key] = value));
  }
  const hex = (c: ParamValue) =>
    `#${(Array.isArray(c) ? c : [255, 255, 255]).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
  const rgb = (h: string): [number, number, number] =>
    [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  const shortValue = (v: ParamValue) =>
    (Array.isArray(v) ? '' : typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v)).slice(0, 10);

  // ── Actions ──────────────────────────────────────────────────────────
  function useTemplate(t: (typeof GRAPH_TEMPLATES)[number] | null) {
    const next = t
      ? t.make()
      : (() => {
          const g = emptyGraph();
          g.nodes.push({ id: 'out', type: 'output', x: 700, y: 120, values: {} });
          return g;
        })();
    replace(next);
  }

  async function publish(mode: 'layer' | 'stage' | 'save') {
    if (busy || !result.bundle) return;
    const draft: ApparitionGraph = JSON.parse(JSON.stringify(graph));
    // New library identity on each publish. Siblings keep their original source.
    draft.id = draft.id.slice(0, 34) + '-' + crypto.randomUUID().slice(0, 12);
    const compiled = compileGraph(draft);
    if (!compiled.files || !compiled.bundle) return;
    const stageId = destination;
    const session = $studioTarget;
    const layer = () => stages.find((l) => l.id === stageId);
    const idAt = (i: number) => layer()?.gpuLayerContent?.params?.[`stage${i}System`] ?? DEFAULT_SLOTS[i][0];
    const index = target?.slot ?? (stageId ? DEFAULT_SLOTS.findIndex((_, i) => !idAt(i)) : 0);
    const valid = () =>
      !stageId || (!!layer() && index >= 0 && (target ? idAt(index) === target.shader : !idAt(index)));
    if (mode === 'stage' && !valid()) {
      status = 'Stage full or changed. Choose another stage or free a slot.';
      return;
    }
    busy = true;
    try {
      const saved = await installBundle({ ...compiled.files, graph: JSON.stringify(draft) });
      if (!saved.id) {
        coreIssues = saved.issues.map(issueText);
        return;
      }
      if ($studioTarget !== session) return;
      if (mode === 'layer') {
        if (!playSystem(saved.id, draft.label, { newLayer: true }))
          throw Error('Saved, but the layer could not be created.');
      } else if (mode === 'stage') {
        if (!valid()) throw Error('Stage changed during validation. Saved to the library only.');
        const shader = 'apparition:' + saved.id;
        if (!stageId) {
          const id = project.addLayer(draft.label + ' · Stage', 'gpu');
          if (!id) throw Error('Unable to create stage');
          project.updateGPULayerContent(id, {
            shaderId: STAGE_SHADER_ID,
            params: { ...stageDef.defaultParams, stage0System: shader, stage1System: '' },
          });
          destination = id;
        } else {
          project.updateGPULayerParams(stageId, {
            [`stage${index}System`]: shader,
            ...(target ? {} : { [`stage${index}Params`]: {}, [`stage${index}Hidden`]: false }),
          });
        }
        close();
        return;
      }
      status = mode === 'layer' ? 'Playing on a new layer.' : 'Saved a separate library copy.';
    } catch (e) {
      status = String(e);
    } finally {
      busy = false;
    }
  }

  async function runCopilot() {
    const ai = aiSettings();
    if (!ai.ready) {
      status = 'Add a Claude or Gemini API key in Settings > AI to use the copilot.';
      return;
    }
    if (!copilotPrompt.trim()) return;
    busy = true;
    copilotIssues = [];
    const complete = async (system: string, prompt: string) =>
      (await completeWithAI({ ...ai, system, prompt, maxTokens: 16000 })).text;
    try {
      const out = await graphFromPrompt(copilotPrompt, complete, (p) => validateInCore(p, true), {
        current: copilotChange ? graph : undefined,
        takenIds: takenIds(),
        onStatus: (m) => (status = m),
      });
      if (out.graph && out.issues.length === 0) {
        replace(out.graph);
        choosing = false;
        copilotPrompt = '';
        status = `Graph ready${out.attempts > 1 ? ` (fixed in ${out.attempts} tries)` : ''}. Press Play to put it on a layer.`;
        await tick();
        fit();
      } else {
        copilotIssues = out.issues;
        status = "The copilot's graph did not pass its checks.";
        // Keep the current draft when generation fails validation.
      }
    } catch (err) {
      status = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  function fit() {
    if (!canvas || graph.nodes.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const xs = graph.nodes.map((n) => n.x);
    const ys = graph.nodes.map((n) => n.y);
    const w = Math.max(...xs) + NODE_W - Math.min(...xs);
    const h = Math.max(...graph.nodes.map(n => n.y + nodeHeight(n))) - Math.min(...ys);
    zoom = Math.min(1.1, Math.max(0.3, Math.min(rect.width / (w + 80), rect.height / (h + 80))));
    pan = { x: 40 - Math.min(...xs) * zoom, y: 30 - Math.min(...ys) * zoom };
  }

  function close() {
    studioTarget.set(null);
  }

  $effect(() => {
    if (canvas && !choosing) void tick().then(fit);
  });

  const families = ['world', 'form', 'deform', 'look', 'signal', 'output'] as const;
</script>

<svelte:window
  onkeydown={key}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={() => {
    wireDrag = null;
    drag = null;
    moving = -1;
    scrub = '';
  }}
/>

<div class="backdrop">
  <div class="studio" role="dialog" aria-label="Apparition Studio">
    <header>
      <h2>Apparition Studio</h2>
      <input class="label" bind:value={graph.label} aria-label="System name" translate="no" />
      <span class="spacer"></span>
      <button onclick={() => { view = 'graph'; choosing = true; }}>New…</button>
      <button onclick={undo} title="Undo (Ctrl+Z)">Undo</button>
      <button onclick={fit}>Fit</button>
      <button onclick={redo}>Redo</button>
      <select aria-label="Random mode" bind:value={randomMode}>
        <option value="wild">Wild worlds</option>
        <option value="ocean">Underwater</option>
        <option value="space">Outer space</option>
        <option value="sculpture">Sculpture</option>
      </select>
      <button class="random" onclick={() => surprise()}>✦ Random</button>
      {#if !choosing}
        <button class="mutate" onclick={evolve} title="Structurally mutate this graph (add deformers, palettes, companion meshes, or engine subsystems)">⟁ Mutate</button>
        <button onclick={vary}>{selected ? 'Vary node' : 'Vary look'}</button>
      {/if}
      <button onclick={() => publish('save')} disabled={busy || !result.bundle}>Save copy</button>
      <button onclick={() => publish('layer')} disabled={busy || !result.bundle}>New layer</button>
      {#if !target}
        <select aria-label="Destination stage" bind:value={destination}>
          <option value="">New stage</option>
          {#each stages as l}<option value={l.id}>{l.name}</option>{/each}
        </select>
      {/if}
      <button class="primary" onclick={() => publish('stage')} disabled={busy || !result.bundle}
        >{target ? 'Update object' : 'Add to stage'}</button
      >
      <button class="close" onclick={close} aria-label="Close">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg
        >
      </button>
    </header>

    <div class="copilot">
      <input
        bind:value={copilotPrompt}
        disabled={busy}
        placeholder="Describe a sculpture and the copilot builds the graph"
        aria-label="Describe a sculpture"
        onkeydown={(e) => e.key === 'Enter' && runCopilot()}
      />
      <label class="check"><input type="checkbox" bind:checked={copilotChange} /> Change this graph</label>
      <button onclick={runCopilot} disabled={busy || !copilotPrompt.trim()}>Build</button>
    </div>

    <div class="body">
      <aside class="palette" aria-label="Nodes">
        <input
          class="search"
          type="search"
          placeholder="Search nodes"
          bind:value={paletteQuery}
          aria-label="Search nodes"
        />
        {#each families as family}
          {@const list = shownDefs.filter((d) => d.family === family)}
          {#if list.length}
            <div class="family"><span class="swatch {family}"></span>{FAMILY_LABELS[family]}</div>
            {#each list as def (def.type)}
              <button class="pal" onclick={() => addNode(def)} title={def.description}>{def.label}</button>
            {/each}
          {/if}
        {/each}
      </aside>

      <main class="center">
        <div class="tabs" role="tablist">
          {#each [['graph', 'Graph'], ['mesh', 'mesh.wgsl'], ['field', 'field.wgsl'], ['manifest', 'manifest.json']] as [id, label]}
            <button
              role="tab"
              aria-selected={view === id}
              class:active={view === id}
              onclick={() => (view = id as typeof view)}>{label}</button
            >
          {/each}
        </div>
        {#if view === 'graph'}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="canvas" bind:this={canvas} onpointerdown={canvasDown} onwheel={wheel}>
            <div class="graph-space" style="transform: translate({pan.x}px, {pan.y}px) scale({zoom});">
              <svg class="wires" aria-hidden="true">
                {#each wirePaths as wire, i}
                  {#if wire.d}
                    <path
                      d={wire.d}
                      class="hit"
                      oncontextmenu={(e) => {
                        e.preventDefault();
                        selectedWire = i;
                        removeSelected();
                      }}
                      onpointerdown={(e) => {
                        e.stopPropagation();
                        selectedWire = i;
                        selected = null;
                      }}
                    />
                    <path
                      d={wire.d}
                      class="wire"
                      class:sel={selectedWire === i}
                      style={selectedWire === i ? undefined : `stroke: ${wire.color}; stroke-opacity: 0.72;`}
                    />
                  {/if}
                {/each}
                {#if wireDrag}
                  {@const from = nodeById.get(wireDrag.node)}
                  {#if from}<path
                      d={curve(outPoint(from, wireDrag.port), wireDrag)}
                      class="wire dragging"
                      style={`stroke: ${PORT_COLORS[wireDrag.type]};`}
                    />{/if}
                {/if}
              </svg>
              {#each graph.nodes as n (n.id)}
                {@const def = defOf(n)}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  class="node"
                  class:sel={selected === n.id}
                  style="left: {n.x}px; top: {n.y}px; width: {NODE_W}px;"
                  onpointerdown={(e) => nodeDown(e, n)}
                >
                  <div class="nhead"><span class="swatch {def?.family ?? 'output'}"></span>{def?.label ?? n.type}</div>
                  <div class="rows">
                    {#each def?.outputs ?? [] as p}
                      <div class="row out">
                        <span>{p.label}</span>
                        <span
                          class="port out-port {p.type}"
                          onpointerdown={(e) => portDown(e, n, p.key, p.type)}
                          title={`${p.label} (${p.type})`}
                        ></span>
                      </div>
                    {/each}
                    {#each def ? inputPins(def) : [] as p}
                      {@const wired = !!wiredPin(n.id, p.key)}
                      <div class="row in">
                        <span
                          class="port in-port {p.type}"
                          class:match={wireDrag && compatible(wireDrag.type, p.type) &&
                            acceptsControl(def!, p.type, nodeById.get(wireDrag.node)?.type)}
                          onpointerdown={(e) => detach(e, n.id, p.key)}
                          class:wired
                          data-node={n.id}
                          data-in-port={p.key}
                          title={`${p.label} (${p.type})`}
                        ></span>
                        <span class="pin-label">{p.label}</span>
                        {#if !wired && n.values[p.key] !== undefined}
                          {#if Array.isArray(n.values[p.key])}<span
                              class="chip"
                              style="background: {hex(n.values[p.key])}"
                            ></span>{:else}<span class="val">{shortValue(n.values[p.key])}</span>{/if}
                        {/if}
                      </div>
                    {/each}
                  </div>
                </div>
              {/each}
            </div>
            {#if choosing}
              <div class="chooser">
                <h3>Start from</h3>
                <div class="replay">
                  <input type="number" min="0" max="4294967295" step="1" placeholder="Seed" aria-label="Random seed"
                    bind:value={replaySeed} />
                  <button disabled={!Number.isInteger(replaySeed) || replaySeed! < 0 || replaySeed! > 4294967295}
                    onclick={() => surprise(replaySeed)}>Replay seed</button>
                </div>
                {#each GRAPH_TEMPLATES as t}
                  <button onclick={() => useTemplate(t)}><strong>{t.label}</strong><span>{t.description}</span></button>
                {/each}
                <button onclick={() => useTemplate(null)}
                  ><strong>Empty graph</strong><span>Just the output node.</span></button
                >
                {#if initial || graph.nodes.length}<button class="link" onclick={() => (choosing = false)}
                    >Keep the current graph</button
                  >{/if}
              </div>
            {/if}
          </div>
        {:else}
          <pre class="code" translate="no">{view === 'mesh'
              ? (result.files?.mesh ?? '')
              : view === 'field'
                ? result.files?.field || '// No field.wgsl: kernels use the glass core.'
                : (result.files?.manifest ?? '')}</pre>
        {/if}
        <footer>
          {#if result.issues.length}
            <ul class="issues">
              {#each result.issues as i}
                <li>
                  <button
                    class="link"
                    onclick={() => {
                      if (i.node) selected = i.node;
                    }}
                    >{i.node
                      ? `${nodeById.get(i.node) ? (defOf(nodeById.get(i.node)!)?.label ?? i.node) : i.node}: `
                      : ''}{i.message}</button
                  >
                </li>
              {/each}
            </ul>
          {:else}
            <span class="ok"
              >Compiled in {result.ms.toFixed(1)} ms · {#if result.bundle?.manifest.stage.pelagic}Mercurial · {/if}{#if result.bundle?.manifest.stage.matter}Matter · {/if}{#if result.bundle?.manifest.stage.cloth?.length}Cloth · {/if}{#if result.bundle?.manifest.stage.particles}Swarm · {/if}{#if vertices}{result.bundle?.manifest.meshes.length ?? 0}
              {result.bundle?.manifest.meshes.length === 1 ? 'mesh' : 'meshes'} · {vertices.toLocaleString()} vertices · {/if}{result
                .bundle?.manifest.controls.length ?? 0} controls</span
            >
          {/if}
          {#each [...coreIssues, ...copilotIssues] as i}<div class="issue-line" translate="no">{i}</div>{/each}
          {#if status}<span class="status" role="status">{status}</span>{/if}
        </footer>
      </main>

      <aside class="inspector" aria-label="Settings">
        {#if !choosing}
          {#if previewStage && previewSlot >= 0}
            <label class="check"><input type="checkbox" bind:checked={inStage} /> Preview in stage</label>
          {:else if previewStage}<small>Stage full · solo preview</small>{/if}
          <Monitor {scene} />
          <details class="publish-controls">
            <summary>Layer controls · {result.bundle?.manifest.controls.length ?? 0}/{PARAM_SLOTS}</summary>
            <label class="check"><input type="checkbox" checked={graph.autoControls}
              onchange={() => mutate(() => (graph.autoControls = !graph.autoControls))} /> Auto-fill controls</label>
            <p class="hint">Pin a setting to keep it on the layer. Wired settings follow their source.</p>
            {#each result.bundle?.manifest.controls ?? [] as c}
              {@const setting = result.settings?.find(s => s.control.key === c.key)}
              <button onclick={() => {
                selected = setting?.node ?? graph.nodes.find(n => n.values.name === c.label)?.id ?? null;
                selectedWire = null;
              }}>{c.group} · {c.label}</button>
            {/each}
          </details>
        {/if}
        {#if selectedWire !== null}<button onclick={removeSelected}>Disconnect cable</button>{/if}
        {#if choices.length}
          <div class="next">
            <strong>TRY NEXT</strong>
            {#each choices as choice}<button onclick={() => replace(choice.apply())}>{choice.label} ↗</button>{/each}
          </div>
        {/if}
        <p class="hint">
          Drag a filled input to rewire. Drop on empty canvas to detach. Right-click a cable to remove.
        </p>
        {#if selectedNode && selectedDef}
          <h3>{selectedDef.label}</h3>
          <p class="desc">{selectedDef.description}</p>
          {@const liquid = selectedNode.type === 'matterSystem' && selectedNode.values.preset !== 'morph-glass'}
          {#if liquid}
            <div class="liquid-tabs">
              {#each liquidTabs as tab}
                <button aria-pressed={liquidTab === tab} onclick={() => liquidTab = tab}>{tab}</button>
              {/each}
            </div>
            {#if liquidTab === 'Surface detail'}
              <p class="hint">The liquid draws as one glossy surface. Volume surface swaps that for a marched volume with wet trails, foam, spray and drops.</p>
            {:else if liquidTab.startsWith('Emitter ')}
              <p class="hint">Raise Flow to open this nozzle. Master pour controls all three streams.</p>
            {/if}
          {/if}
          {#each selectedDef.params.filter(p => selectedNode?.type !== 'matterSystem' || p.key === 'preset' || liquidGroup(p.key) === (liquid ? liquidTab : 'Material')) as p (p.key)}
            {@const wire = wiredPin(selectedNode.id, p.key)}
            {@const setting = result.settings?.find(s => s.node === selectedNode?.id && s.param === p.key)}
            {@const pref = selectedNode.layerControls?.[p.key]}
            {#if selectedNode.type === 'matterSystem' && p.key === 'stageCollision'}
              <p class="wired-note">For liquid presets, move the emitter with the layer pad. Negative gravity Y pulls down. Drive Splash impulse with a kick.</p>
            {/if}
            <label class="param">
              <span class="plabel">{p.label}</span>
              {#if wire}
                <span class="wired-note">follows {defOf(nodeById.get(wire.from.node)!)?.label ?? wire.from.node}</span>
              {:else if p.kind === 'number' || p.kind === 'int'}
                <span class="slider">
                  <input
                    type="range"
                    onpointerdown={() => {
                      remember(JSON.stringify(graph));
                      scrub = selectedNode!.id + p.key;
                    }}
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    value={Number(selectedNode.values[p.key] ?? p.default)}
                    oninput={(e) => setValue(selectedNode, p, Number((e.target as HTMLInputElement).value))}
                  />
                  <input
                    type="number"
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    value={Number(selectedNode.values[p.key] ?? p.default)}
                    onchange={(e) => setValue(selectedNode, p, Number((e.target as HTMLInputElement).value))}
                  />
                </span>
              {:else if p.kind === 'select'}
                <select
                  value={String(selectedNode.values[p.key] ?? p.default)}
                  onchange={(e) => setValue(selectedNode, p, (e.target as HTMLSelectElement).value)}
                >
                  {#each p.options ?? [] as o}<option value={o.value}>{o.label}</option>{/each}
                </select>
              {:else if p.kind === 'toggle'}
                <input
                  type="checkbox"
                  checked={!!(selectedNode.values[p.key] ?? p.default)}
                  onchange={(e) => setValue(selectedNode, p, (e.target as HTMLInputElement).checked)}
                />
              {:else if p.kind === 'color'}
                <input
                  type="color"
                  value={hex(selectedNode.values[p.key] ?? p.default)}
                  oninput={(e) => setValue(selectedNode, p, rgb((e.target as HTMLInputElement).value))}
                />
              {:else if p.kind === 'code'}
                <textarea
                  rows="8"
                  spellcheck="false"
                  value={String(selectedNode.values[p.key] ?? p.default)}
                  onchange={(e) => setValue(selectedNode, p, (e.target as HTMLTextAreaElement).value)}
                ></textarea>
              {:else}
                <input
                  type="text"
                  value={String(selectedNode.values[p.key] ?? p.default)}
                  onchange={(e) => setValue(selectedNode, p, (e.target as HTMLInputElement).value)}
                />
              {/if}
            </label>
            {#if setting}
              <div class="publish-setting">
                <select aria-label="Layer visibility" value={pref?.mode ?? 'auto'}
                  onchange={e => controlPreference(selectedNode!, p.key, e.currentTarget.value)}>
                  <option value="auto">{setting.slot !== undefined && !pref?.mode ? 'Auto ✓' : 'Auto'}</option>
                  <option value="pin">Pin</option>
                  <option value="hide">Hide</option>
                </select>
                {#if setting.slot !== undefined}
                  <input aria-label="Layer label" placeholder={p.label} maxlength="40" value={pref?.label ?? ''}
                    onchange={e => controlPreference(selectedNode!, p.key, pref?.mode ?? 'auto', e.currentTarget.value)} />
                {/if}
              </div>
            {/if}
          {/each}
          <button class="remove" onclick={removeSelected}>Delete node</button>
        {:else}
          <h3>System</h3>
          <label class="param"
            ><span class="plabel">Id</span><input type="text" bind:value={graph.id} translate="no" /></label
          >
          <label class="param"
            ><span class="plabel">Description</span><textarea rows="3" bind:value={graph.description}></textarea></label
          >
          <p class="desc">
            Add nodes from the left. Drag from an output dot to an input dot to wire them. Every number on a node is
            also an input: wire a signal into it to animate it. Delete removes the selection; Ctrl+Z undoes.
          </p>
        {/if}
      </aside>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 9998;
    background: rgba(0, 0, 0, 0.72);
    display: grid;
    place-items: center;
    padding: 16px;
  }
  .studio {
    --accent: var(--accent-primary, #ff725f);
    --rule: rgba(255, 255, 255, 0.07);
    width: min(1680px, 98vw);
    height: min(980px, 96vh);
    display: flex;
    flex-direction: column;
    background: var(--bg-primary, #0a0a0c);
    color: var(--text-primary, #e8e8e8);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    overflow: hidden;
    font-size: 12px;
  }
  header,
  .copilot {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--rule);
  }
  header {
    background: #0f0f13;
  }
  h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }
  .label {
    background: transparent;
    border: 1px solid transparent;
    color: inherit;
    font: inherit;
    font-size: 13px;
    padding: 3px 6px;
    border-radius: 4px;
    min-width: 220px;
  }
  .label:hover,
  .label:focus {
    border-color: rgba(255, 255, 255, 0.15);
  }
  .spacer {
    flex: 1;
  }
  button {
    font: inherit;
    font-size: 12px;
    color: inherit;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    padding: 4px 10px;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .primary {
    background: var(--accent);
    color: #120806;
    border-color: transparent;
    font-weight: 600;
  }
  .close {
    background: none;
    border: none;
    width: 26px;
    height: 26px;
    padding: 2px;
  }
  .copilot input:not([type='checkbox']) {
    flex: 1;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.1);
    color: inherit;
    border-radius: 4px;
    padding: 5px 8px;
    font: inherit;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--text-secondary, #aaa);
    white-space: nowrap;
  }
  .body {
    flex: 1;
    display: grid;
    grid-template-columns: clamp(150px, 14vw, 210px) minmax(0, 1fr) clamp(290px, 27vw, 430px);
    min-height: 0;
  }
  aside.palette,
  .inspector {
    overflow: auto;
    padding: 8px 10px;
    border-right: 1px solid var(--rule);
  }
  .inspector {
    border-right: none;
    border-left: 1px solid var(--rule);
  }
  .search {
    width: 100%;
    box-sizing: border-box;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.1);
    color: inherit;
    border-radius: 4px;
    padding: 4px 6px;
    margin-bottom: 6px;
  }
  .family {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 10px 0 4px;
    font-size: 11px;
    color: var(--text-muted, #888);
  }
  .swatch {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    flex: none;
  }
  .swatch.world {
    background: #fc8ac8;
  }
  .swatch.form {
    background: #5fc9d6;
  }
  .swatch.deform {
    background: #9b8ae0;
  }
  .swatch.look {
    background: #d9a85a;
  }
  .swatch.signal {
    background: #5cc29a;
  }
  .swatch.output {
    background: #e8e8e8;
  }
  .pal {
    display: block;
    width: 100%;
    text-align: left;
    background: none;
    border: none;
    padding: 3px 4px 3px 14px;
    border-radius: 3px;
  }
  .pal:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  .center {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .tabs {
    display: flex;
    gap: 2px;
    padding: 4px 8px 0;
    border-bottom: 1px solid var(--rule);
  }
  .tabs button {
    border: none;
    background: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    color: var(--text-secondary, #aaa);
  }
  .tabs button.active {
    color: var(--text-primary, #fff);
    border-bottom-color: var(--accent);
  }
  .canvas {
    position: relative;
    flex: 1;
    overflow: hidden;
    background-color: #0c0c10;
    background-image: radial-gradient(rgba(255, 255, 255, 0.06) 1px, transparent 1px);
    background-size: 22px 22px;
    cursor: grab;
    touch-action: none;
  }
  .graph-space {
    position: absolute;
    left: 0;
    top: 0;
    transform-origin: 0 0;
  }
  .wires {
    position: absolute;
    left: 0;
    top: 0;
    width: 1px;
    height: 1px;
    overflow: visible;
  }
  .wire {
    fill: none;
    stroke: rgba(220, 220, 230, 0.45);
    stroke-width: 1.6;
    pointer-events: none;
  }
  .wire.sel {
    stroke: var(--accent);
    stroke-width: 2.2;
  }
  .wire.dragging {
    stroke-dasharray: 4 4;
  }
  .hit {
    fill: none;
    stroke: transparent;
    stroke-width: 16;
    vector-effect: non-scaling-stroke;
    cursor: pointer;
    pointer-events: stroke;
  }
  .node {
    position: absolute;
    background: #16161c;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 6px;
    cursor: default;
    user-select: none;
  }
  .node.sel {
    border-color: var(--accent);
  }
  .nhead {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 8px;
    font-weight: 600;
    border-bottom: 1px solid var(--rule);
    cursor: move;
    white-space: nowrap;
    overflow: hidden;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 19px;
    padding: 0 10px;
    font-size: 11px;
    color: var(--text-secondary, #bbb);
  }
  .rows {
    padding: 4px 0 6px;
  }
  .row.out {
    justify-content: flex-end;
  }
  .pin-label {
    flex: 1;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .val {
    color: var(--text-muted, #777);
    font-variant-numeric: tabular-nums;
  }
  .chip {
    width: 10px;
    height: 10px;
    border-radius: 2px;
  }
  .port {
    position: absolute;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    border: 1.5px solid #9aa0aa;
    background: #16161c;
    cursor: crosshair;
  }
  .in-port {
    left: -5px;
  }
  .out-port {
    right: -5px;
  }
  .port.wired,
  .out-port {
    background: #9aa0aa;
  }
  .port.strands,
  .port.blocks,
  .port.geo {
    border-color: #5fc9d6;
  }
  .port.field {
    border-color: #a78bfa;
  }
  .port.material,
  .port.pelagic, .port.school { border-color: #65e3cb; }
  .port.glass, .port.matter { border-color: #60c5ff; }
  .port.cloth { border-color: #f472b6; }
  .port.surface { border-color: #cbd5e1; }
  .port.particles { border-color: #fde047; }
  .port.light { border-color: #fbbf24; }
  .port.camera { border-color: #38bdf8; }
  .port.mercury, .port.creatures, .port.tendrils, .port.relics, .port.garden,
  .port.palette, .port.response, .port.flight, .port.coating, .port.plankton, .port.thermocline { border-color: #eb9bce; }
  .port.fluid, .port.smoke, .port.environment {
    border-color: #d9a85a;
  }
  .port.scalar {
    border-color: #5cc29a;
  }
  .port.color {
    border-color: #f5a962;
  }
  .chooser {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    overflow-y: auto;
    padding: 16px;
    gap: 8px;
    background: rgba(10, 10, 12, 0.88);
  }
  .replay {
    display: flex;
    gap: 8px;
    width: min(100%, 360px);
  }
  .replay input { flex: 1; min-width: 0; }
  .chooser .replay button { width: auto; }
  .chooser h3 {
    margin: 0 0 4px;
    font-size: 14px;
  }
  .chooser button {
    width: min(100%, 360px);
    flex: none;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 12px;
  }
  .chooser button span {
    color: var(--text-muted, #888);
  }
  .link {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent-secondary, #ff9a84);
    text-align: left;
  }
  .chooser .link {
    width: auto;
  }
  .code {
    flex: 1;
    margin: 0;
    overflow: auto;
    padding: 10px 14px;
    background: #0c0c10;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 11.5px;
    line-height: 1.5;
    white-space: pre;
  }
  footer {
    border-top: 1px solid var(--rule);
    padding: 6px 12px;
    max-height: 120px;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .ok,
  .status {
    color: var(--text-secondary, #aaa);
  }
  .issues {
    margin: 0;
    padding-left: 16px;
  }
  .issues .link,
  .issue-line {
    color: #ffb4a8;
    font-size: 11.5px;
  }
  .issue-line {
    font-family: var(--font-mono, ui-monospace, monospace);
  }
  .inspector h3 {
    margin: 2px 0 4px;
    font-size: 13px;
  }
  .desc {
    color: var(--text-muted, #888);
    margin: 0 0 10px;
    line-height: 1.4;
  }
  .liquid-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin: 10px 0; }
  .liquid-tabs button[aria-pressed=true] { border-color: var(--accent); color: var(--accent); }
  .publish-controls { margin: 10px 0; font-size: 12px; }
  .publish-controls summary { cursor: pointer; color: var(--accent); }
  .publish-controls button { display: block; text-align: left; width: 100%; margin: 3px 0; }
  .publish-setting { display: flex; gap: 5px; margin: -5px 0 12px; }
  .publish-setting input, .publish-setting select { min-width: 0; padding: 3px; color: inherit; background: #191c23; border: 1px solid #ffffff25; border-radius: 4px; font-size: 11px; }
  .publish-setting input { flex: 1; }
  .param {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-bottom: 9px;
  }
  .plabel {
    color: var(--text-secondary, #aaa);
    font-size: 11px;
  }
  .slider {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .slider input[type='range'] {
    flex: 1;
    accent-color: var(--accent);
  }
  .slider input[type='number'] {
    width: 62px;
  }
  .param input[type='text'],
  .param input[type='number'],
  .param select,
  .param textarea {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.1);
    color: inherit;
    border-radius: 4px;
    padding: 3px 5px;
    font: inherit;
  }
  .param textarea {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 11px;
    resize: vertical;
  }
  .wired-note {
    color: #5cc29a;
    font-size: 11px;
  }
  .remove {
    margin-top: 6px;
  }
  .port::before {
    content: '';
    position: absolute;
    inset: -5px;
  }
  .port.match,
  .port:hover {
    box-shadow: 0 0 0 4px #66ead84a;
    background: #76fadb;
  }
  .next {
    display: grid;
    gap: 5px;
    padding: 14px 0 4px;
  }
  .next strong {
    color: #83ddcc;
    font-size: 10px;
    letter-spacing: 0.15em;
  }
  .next button {
    text-align: left;
    background: #1e2d33;
    border: 1px solid #31454d;
    color: #cdf5ec;
  }
  .hint {
    font-size: 11px;
    line-height: 1.5;
    color: #abb6c4;
  }
  .studio .random {
    color: #b7f7eb;
    background: #204038;
  }
  .studio .mutate {
    color: #e6d5ff;
    background: #2b2342;
  }
  .studio header {
    flex-wrap: wrap;
  }
  header select {
    max-width: 140px;
    background: #20212a;
    color: inherit;
    padding: 5px;
    border: 1px solid #414552;
    border-radius: 6px;
  }
  .inspector {
    background: #15171e;
  }
  .studio .node {
    border-radius: 9px;
    box-shadow: 0 5px 18px #0005;
  }
  .studio .node.sel {
    border-color: #80e9d1;
  }
</style>
