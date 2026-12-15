<!-- Apparition Studio: build a 3D system from creative nodes. The graph
     compiles on every change (compiler.ts); Play puts it on a layer and
     from then on each good compile hot-swaps the layer's kernels. Save
     test-renders it and keeps the graph with the bundle for later edits. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { completeWithAI } from '$lib/api/ai-client';
  import { compileGraph, type CompileResult } from '../compiler';
  import { graphFromPrompt } from '../copilot';
  import { aiSettings, installBundle, playSystem, studioTarget, takenIds } from '../actions';
  import { saveBundle, validateInCore } from '../api';
  import { bundleProducer, reloadApparitionSystem } from '../registry';
  import { issueText } from '../schema';
  import { compatible, emptyGraph, newNodeId, type ApparitionGraph, type GraphNode, type ParamValue, type PortType } from './graph';
  import { FAMILY_LABELS, NODE_BY_TYPE, NODE_DEFS, defaultValues, inputPins, type NodeDef, type ParamDef } from './nodes';
  import { GRAPH_TEMPLATES, layoutGraph } from './templates';

  interface Props {
    graph?: ApparitionGraph;
  }
  let { graph: initial }: Props = $props();

  let graph = $state<ApparitionGraph>(initial ? structuredClone(initial) : GRAPH_TEMPLATES[0].make());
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
  /** The layer playing this graph: each good compile reloads it. */
  let liveLayer = $state<string | null>(null);
  let coreIssues = $state<string[]>([]);
  const history: string[] = [];

  const NODE_W = 196;
  const HEAD = 26;
  const ROW = 19;

  const result: CompileResult = $derived(compileGraph(graph));
  const vertices = $derived(result.bundle?.manifest.meshes.reduce((sum, m) => sum + (m.kind === 'blocks' ? m.maxStrips * 24 : m.maxStrips * (m.steps + 1) * m.lanes), 0) ?? 0);

  // Each good compile reaches the live layer (debounced), checked by the core first.
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  let liveKey = '';
  $effect(() => {
    const files = result.files;
    const bundle = result.bundle;
    if (!liveLayer || !files || !bundle) return;
    // Moving nodes recompiles to the same files: nothing to send.
    const key = `${files.manifest}\n${files.mesh}\n${files.field}`;
    if (key === liveKey) return;
    liveKey = key;
    clearTimeout(liveTimer);
    liveTimer = setTimeout(async () => {
      const check = await validateInCore(bundleProducer(bundle), false).catch(() => null);
      coreIssues = check && !check.ok ? check.diagnostics.map(issueText) : [];
      if (!check?.ok) return;
      await saveBundle(bundle.manifest.id, { ...files, graph: JSON.stringify(graph) });
      await reloadApparitionSystem(bundle.manifest.id);
    }, 250);
  });

  function mutate(fn: () => void) {
    history.push(JSON.stringify(graph));
    if (history.length > 80) history.shift();
    fn();
  }

  function undo() {
    const prev = history.pop();
    if (prev) graph = JSON.parse(prev);
  }

  const shownDefs = $derived(NODE_DEFS.filter((d) => d.type !== 'output' || !graph.nodes.some((n) => n.type === 'output'))
    .filter((d) => !paletteQuery || `${d.label} ${d.description}`.toLowerCase().includes(paletteQuery.toLowerCase())));

  function addNode(def: NodeDef) {
    const rect = canvas?.getBoundingClientRect();
    const cx = rect ? (rect.width / 2 - pan.x) / zoom : 200;
    const cy = rect ? (rect.height / 2 - pan.y) / zoom : 200;
    mutate(() => {
      const id = newNodeId(graph, def.type);
      graph.nodes.push({ id, type: def.type, x: cx - NODE_W / 2 + (graph.nodes.length % 5) * 14, y: cy - 60 + (graph.nodes.length % 5) * 14, values: defaultValues(def) });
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
  const wirePaths = $derived(graph.wires.map((w) => {
    const a = nodeById.get(w.from.node);
    const b = nodeById.get(w.to.node);
    return a && b ? curve(outPoint(a, w.from.port), inPoint(b, w.to.port)) : '';
  }));

  // ── Pointer: pan, node drag, wire drag ───────────────────────────────
  let drag: { kind: 'pan' | 'node'; id?: string; sx: number; sy: number; ox: number; oy: number } | null = null;
  let wireDrag = $state<{ node: string; port: string; type: PortType; x: number; y: number } | null>(null);

  function toGraph(e: PointerEvent) {
    const rect = canvas!.getBoundingClientRect();
    return { x: (e.clientX - rect.left - pan.x) / zoom, y: (e.clientY - rect.top - pan.y) / zoom };
  }

  function canvasDown(e: PointerEvent) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.node')) return;
    selected = null;
    selectedWire = null;
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
  }

  function nodeDown(e: PointerEvent, n: GraphNode) {
    if (e.button !== 0) return;
    e.stopPropagation();
    selected = n.id;
    selectedWire = null;
    history.push(JSON.stringify(graph));
    drag = { kind: 'node', id: n.id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y };
  }

  function portDown(e: PointerEvent, n: GraphNode, port: string, type: PortType) {
    e.stopPropagation();
    const p = toGraph(e);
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
      const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-in-port]');
      const from = wireDrag;
      wireDrag = null;
      if (target) {
        const to = { node: target.dataset.node!, port: target.dataset.inPort! };
        const toDef = defOf(nodeById.get(to.node)!);
        const pin = toDef && inputPins(toDef).find((p) => p.key === to.port);
        if (pin && to.node !== from.node && compatible(from.type, pin.type)) {
          mutate(() => {
            if (!pin.multi) graph.wires = graph.wires.filter((w) => !(w.to.node === to.node && w.to.port === to.port));
            graph.wires.push({ from: { node: from.node, port: from.port }, to });
          });
        } else if (pin) {
          status = `${pin.label} takes ${pin.type}, not ${from.type}.`;
        }
      }
    }
    drag = null;
  }

  function wheel(e: WheelEvent) {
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
    if (e.key === 'Escape' && !typing) close();
    if (typing) return;
    if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    }
  }

  // ── Settings ─────────────────────────────────────────────────────────
  const selectedNode = $derived(selected ? nodeById.get(selected) ?? null : null);
  const selectedDef = $derived(selectedNode ? defOf(selectedNode) ?? null : null);
  const wiredPin = (node: string, port: string) => graph.wires.find((w) => w.to.node === node && w.to.port === port);

  function setValue(n: GraphNode, p: ParamDef, value: ParamValue) {
    mutate(() => {
      n.values[p.key] = value;
    });
  }
  const hex = (c: ParamValue) => `#${(Array.isArray(c) ? c : [255, 255, 255]).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
  const rgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  const shortValue = (v: ParamValue) => (Array.isArray(v) ? '' : typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v)).slice(0, 10);

  // ── Actions ──────────────────────────────────────────────────────────
  function useTemplate(t: (typeof GRAPH_TEMPLATES)[number] | null) {
    graph = t ? t.make() : (() => {
      const g = emptyGraph();
      g.nodes.push({ id: 'out', type: 'output', x: 700, y: 120, values: {} });
      return g;
    })();
    history.length = 0;
    choosing = false;
    liveLayer = null;
    pan = { x: 0, y: 0 };
  }

  async function play() {
    if (!result.bundle || !result.files) return;
    busy = true;
    status = 'Checking on the GPU';
    const saved = await installBundle({ ...result.files, graph: JSON.stringify(graph) }).catch((err) => ({ id: undefined, issues: [{ file: 'engine', line: 0, column: 0, message: String(err?.message ?? err) }] }));
    busy = false;
    if (!saved.id) {
      coreIssues = saved.issues.map(issueText);
      status = 'The system did not pass its test render.';
      return;
    }
    coreIssues = [];
    liveKey = `${result.files.manifest}\n${result.files.mesh}\n${result.files.field}`;
    liveLayer = liveLayer ?? playSystem(saved.id, graph.label, { newLayer: true }) ?? null;
    status = `Saved and playing. Changes now update the layer live.`;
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
    const complete = async (system: string, prompt: string) => (await completeWithAI({ ...ai, system, prompt, maxTokens: 16000 })).text;
    try {
      const out = await graphFromPrompt(copilotPrompt, complete, (p) => validateInCore(p, true), {
        current: copilotChange ? graph : undefined,
        takenIds: takenIds(),
        onStatus: (m) => (status = m),
      });
      if (out.graph && out.issues.length === 0) {
        mutate(() => {
          graph = out.graph!;
        });
        choosing = false;
        copilotPrompt = '';
        status = `Graph ready${out.attempts > 1 ? ` (fixed in ${out.attempts} tries)` : ''}. Press Play to put it on a layer.`;
        await tick();
        fit();
      } else {
        copilotIssues = out.issues;
        status = 'The copilot\'s graph did not pass its checks.';
        if (out.graph) graph = layoutGraph(out.graph);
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
    const h = Math.max(...ys) + 260 - Math.min(...ys);
    zoom = Math.min(1.1, Math.max(0.3, Math.min(rect.width / (w + 80), rect.height / (h + 80))));
    pan = { x: 40 - Math.min(...xs) * zoom, y: 30 - Math.min(...ys) * zoom };
  }

  function close() {
    studioTarget.set(null);
  }

  $effect(() => {
    if (canvas && !choosing) void tick().then(fit);
  });

  const families = ['form', 'deform', 'look', 'signal', 'output'] as const;
</script>

<svelte:window onkeydown={key} onpointermove={move} onpointerup={up} />

<div class="backdrop">
  <div class="studio" role="dialog" aria-label="Apparition Studio">
    <header>
      <h2>Apparition Studio</h2>
      <input class="label" bind:value={graph.label} aria-label="System name" translate="no" />
      <span class="spacer"></span>
      <button onclick={() => (choosing = true)}>New…</button>
      <button onclick={undo} title="Undo (Ctrl+Z)">Undo</button>
      <button onclick={fit}>Fit</button>
      <button class="primary" onclick={play} disabled={busy || !result.bundle}>{liveLayer ? 'Save' : 'Play on a layer'}</button>
      <button class="close" onclick={close} aria-label="Close">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </header>

    <div class="copilot">
      <input bind:value={copilotPrompt} disabled={busy} placeholder="Describe a sculpture and the copilot builds the graph" aria-label="Describe a sculpture"
        onkeydown={(e) => e.key === 'Enter' && runCopilot()} />
      <label class="check"><input type="checkbox" bind:checked={copilotChange} /> Change this graph</label>
      <button onclick={runCopilot} disabled={busy || !copilotPrompt.trim()}>Build</button>
    </div>

    <div class="body">
      <aside class="palette" aria-label="Nodes">
        <input class="search" type="search" placeholder="Search nodes" bind:value={paletteQuery} aria-label="Search nodes" />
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
            <button role="tab" aria-selected={view === id} class:active={view === id} onclick={() => (view = id as typeof view)}>{label}</button>
          {/each}
        </div>
        {#if view === 'graph'}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="canvas" bind:this={canvas} onpointerdown={canvasDown} onwheel={wheel}>
            <div class="world" style="transform: translate({pan.x}px, {pan.y}px) scale({zoom});">
              <svg class="wires" aria-hidden="true">
                {#each wirePaths as d, i}
                  {#if d}
                    <path {d} class="hit" onpointerdown={(e) => { e.stopPropagation(); selectedWire = i; selected = null; }} />
                    <path {d} class="wire" class:sel={selectedWire === i} />
                  {/if}
                {/each}
                {#if wireDrag}
                  {@const from = nodeById.get(wireDrag.node)}
                  {#if from}<path d={curve(outPoint(from, wireDrag.port), wireDrag)} class="wire dragging" />{/if}
                {/if}
              </svg>
              {#each graph.nodes as n (n.id)}
                {@const def = defOf(n)}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="node" class:sel={selected === n.id} style="left: {n.x}px; top: {n.y}px; width: {NODE_W}px;"
                  onpointerdown={(e) => nodeDown(e, n)}>
                  <div class="nhead"><span class="swatch {def?.family ?? 'output'}"></span>{def?.label ?? n.type}</div>
                  <div class="rows">
                  {#each def?.outputs ?? [] as p}
                    <div class="row out">
                      <span>{p.label}</span>
                      <span class="port out-port {p.type}" onpointerdown={(e) => portDown(e, n, p.key, p.type)} title={`${p.label} (${p.type})`}></span>
                    </div>
                  {/each}
                  {#each def ? inputPins(def) : [] as p}
                    {@const wired = !!wiredPin(n.id, p.key)}
                    <div class="row in">
                      <span class="port in-port {p.type}" class:wired data-node={n.id} data-in-port={p.key} title={`${p.label} (${p.type})`}></span>
                      <span class="pin-label">{p.label}</span>
                      {#if !wired && n.values[p.key] !== undefined}
                        {#if Array.isArray(n.values[p.key])}<span class="chip" style="background: {hex(n.values[p.key])}"></span>{:else}<span class="val">{shortValue(n.values[p.key])}</span>{/if}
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
                {#each GRAPH_TEMPLATES as t}
                  <button onclick={() => useTemplate(t)}><strong>{t.label}</strong><span>{t.description}</span></button>
                {/each}
                <button onclick={() => useTemplate(null)}><strong>Empty graph</strong><span>Just the output node.</span></button>
                {#if initial || graph.nodes.length}<button class="link" onclick={() => (choosing = false)}>Keep the current graph</button>{/if}
              </div>
            {/if}
          </div>
        {:else}
          <pre class="code" translate="no">{view === 'mesh' ? result.files?.mesh ?? '' : view === 'field' ? result.files?.field || '// No field.wgsl: kernels use the glass core.' : result.files?.manifest ?? ''}</pre>
        {/if}
        <footer>
          {#if result.issues.length}
            <ul class="issues">
              {#each result.issues as i}
                <li><button class="link" onclick={() => { if (i.node) selected = i.node; }}>{i.node ? `${nodeById.get(i.node) ? (defOf(nodeById.get(i.node)!)?.label ?? i.node) : i.node}: ` : ''}{i.message}</button></li>
              {/each}
            </ul>
          {:else}
            <span class="ok">Compiled in {result.ms.toFixed(1)} ms · {result.bundle?.manifest.meshes.length ?? 0} {result.bundle?.manifest.meshes.length === 1 ? 'mesh' : 'meshes'} · {vertices.toLocaleString()} vertices · {result.bundle?.manifest.controls.length ?? 0} controls</span>
          {/if}
          {#each [...coreIssues, ...copilotIssues] as i}<div class="issue-line" translate="no">{i}</div>{/each}
          {#if status}<span class="status" role="status">{status}</span>{/if}
        </footer>
      </main>

      <aside class="inspector" aria-label="Settings">
        {#if selectedNode && selectedDef}
          <h3>{selectedDef.label}</h3>
          <p class="desc">{selectedDef.description}</p>
          {#each selectedDef.params as p (p.key)}
            {@const wire = wiredPin(selectedNode.id, p.key)}
            <label class="param">
              <span class="plabel">{p.label}</span>
              {#if wire}
                <span class="wired-note">follows {defOf(nodeById.get(wire.from.node)!)?.label ?? wire.from.node}</span>
              {:else if p.kind === 'number' || p.kind === 'int'}
                <span class="slider">
                  <input type="range" min={p.min} max={p.max} step={p.step} value={Number(selectedNode.values[p.key] ?? p.default)}
                    oninput={(e) => setValue(selectedNode, p, Number((e.target as HTMLInputElement).value))} />
                  <input type="number" min={p.min} max={p.max} step={p.step} value={Number(selectedNode.values[p.key] ?? p.default)}
                    onchange={(e) => setValue(selectedNode, p, Number((e.target as HTMLInputElement).value))} />
                </span>
              {:else if p.kind === 'select'}
                <select value={String(selectedNode.values[p.key] ?? p.default)} onchange={(e) => setValue(selectedNode, p, (e.target as HTMLSelectElement).value)}>
                  {#each p.options ?? [] as o}<option value={o.value}>{o.label}</option>{/each}
                </select>
              {:else if p.kind === 'toggle'}
                <input type="checkbox" checked={!!selectedNode.values[p.key]} onchange={(e) => setValue(selectedNode, p, (e.target as HTMLInputElement).checked)} />
              {:else if p.kind === 'color'}
                <input type="color" value={hex(selectedNode.values[p.key] ?? p.default)} oninput={(e) => setValue(selectedNode, p, rgb((e.target as HTMLInputElement).value))} />
              {:else if p.kind === 'code'}
                <textarea rows="8" spellcheck="false" value={String(selectedNode.values[p.key] ?? p.default)} onchange={(e) => setValue(selectedNode, p, (e.target as HTMLTextAreaElement).value)}></textarea>
              {:else}
                <input type="text" value={String(selectedNode.values[p.key] ?? p.default)} onchange={(e) => setValue(selectedNode, p, (e.target as HTMLInputElement).value)} />
              {/if}
            </label>
          {/each}
          <button class="remove" onclick={removeSelected}>Delete node</button>
        {:else}
          <h3>System</h3>
          <label class="param"><span class="plabel">Id</span><input type="text" bind:value={graph.id} translate="no" /></label>
          <label class="param"><span class="plabel">Description</span><textarea rows="3" bind:value={graph.description}></textarea></label>
          <p class="desc">Add nodes from the left. Drag from an output dot to an input dot to wire them. Every number on a node is also an input: wire a signal into it to animate it. Delete removes the selection; Ctrl+Z undoes.</p>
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
    grid-template-columns: 200px 1fr 260px;
    min-height: 0;
  }
  .palette,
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
  .swatch.form { background: #5fc9d6; }
  .swatch.deform { background: #9b8ae0; }
  .swatch.look { background: #d9a85a; }
  .swatch.signal { background: #5cc29a; }
  .swatch.output { background: #e8e8e8; }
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
  .world {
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
    stroke-width: 10;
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
  .port.strands, .port.blocks, .port.geo { border-color: #5fc9d6; }
  .port.field { border-color: #9b8ae0; }
  .port.material, .port.glass, .port.light, .port.camera, .port.smoke { border-color: #d9a85a; }
  .port.scalar, .port.color { border-color: #5cc29a; }
  .chooser {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    background: rgba(10, 10, 12, 0.88);
  }
  .chooser h3 {
    margin: 0 0 4px;
    font-size: 14px;
  }
  .chooser button {
    width: 360px;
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
</style>
