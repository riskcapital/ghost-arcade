<!-- Apparition 3D in the GPU layer panel: make a system (AI, studio,
     import, starter kit), the error card for any bundle that fails its
     checks, and export or edit for the system on this layer. Drop a
     .apparition file here to install it. -->
<script lang="ts">
  import { isInk } from '../forge/inkIds';
  import { getPathForFile } from '$lib/bridge';
  import { deleteBundle, exportBundle, openBundlesFolder, pickArchive, readArchive, type BundleFiles } from './api';
  import { generatorOpen, installBundle, installSamples, openSpecterCreator, openStudio, playSystem } from './actions';
  import { apparitionSystems, isApparitionShaderId, startApparitionSystems } from './registry';
  import { issueText, type BundleIssue } from './schema';
  import { starterKitText } from './starterKit';
  import { SAMPLE_FILES } from './starterKit';

  async function openWorld() {
    const { worldGraph, inkGraph } = await import('./studio/templates');
    openStudio(isInk(shaderId) ? inkGraph(shaderId, params) : worldGraph('mercurial-remix', 'Mercurial Remix', params));
  }

  interface Props {
    /** The layer's shader id. */
    shaderId: string;
    params?: Record<string, unknown>;
  }
  let { shaderId, params = {} }: Props = $props();

  startApparitionSystems();

  let message = $state('');
  let problems = $state<BundleIssue[]>([]);
  let busy = $state(false);
  let dragging = $state(false);

  const current = $derived(isApparitionShaderId(shaderId) ? $apparitionSystems.find((s) => s.shaderId === shaderId) ?? null : null);
  const failing = $derived($apparitionSystems.filter((s) => s.issues.length > 0));
  const missingSamples = $derived(Object.keys(SAMPLE_FILES).some((id) => !$apparitionSystems.some((s) => s.id === id)));

  async function run(task: () => Promise<void>) {
    busy = true;
    message = '';
    problems = [];
    try {
      await task();
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function install(files: BundleFiles | null) {
    if (!files) return;
    const { id, issues } = await installBundle(files);
    if (!id) {
      problems = issues;
      message = 'The system was not installed:';
      return;
    }
    const label = $apparitionSystems.find((s) => s.id === id)?.bundle?.manifest.label ?? id;
    playSystem(id, label);
    message = `Installed ${label}.`;
  }

  async function copyKit() {
    await navigator.clipboard.writeText(starterKitText());
    message = 'Starter kit copied. Paste it into any chat model with a description of your sculpture.';
  }

  async function addExamples() {
    const issues = await installSamples();
    if (issues.length) {
      problems = issues;
      message = 'Some examples did not install:';
    } else {
      message = 'Added Halo Choir and Brick Tide.';
    }
  }

  async function exportCurrent() {
    if (!current) return;
    const path = await exportBundle(current.id);
    if (path) message = `Exported to ${path}.`;
  }

  async function trashCurrent() {
    if (!current) return;
    if (await deleteBundle(current.id)) message = `${current.bundle?.manifest.label ?? current.id} moved to the trash.`;
  }

  function editCurrent() {
    if (current?.graph) openStudio(structuredClone(current.graph));
  }

  async function drop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    const file = e.dataTransfer?.files?.[0];
    const path = file ? getPathForFile(file) : '';
    if (!path) return;
    await run(async () => install(await readArchive(path)));
  }
</script>

<section
  class="apparition"
  class:dragging
  aria-label="Apparition 3D"
  ondragover={(e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); dragging = true; } }}
  ondragleave={() => (dragging = false)}
  ondrop={drop}
>
  <div class="head">
    <span class="sec-label">Apparition 3D</span>
    <span class="hint">Your own 3D systems. Drop a .apparition file here to install it.</span>
  </div>
  <div class="actions">
    <button disabled={busy} onclick={() => generatorOpen.set(true)}>Generate with AI</button>
    {#if shaderId === 'forge-mercurial' || isInk(shaderId)}
      <button disabled={busy} onclick={openWorld}>Remix in Studio</button>
    {/if}
    <button disabled={busy} onclick={() => openSpecterCreator()} title="Build a 3D Specter visually with Optical Lenses, Forms, Models, Splats, Physics & Random Mode">3D Specter Creator</button>
    <button disabled={busy} onclick={() => openStudio()}>Node Studio</button>
    <button disabled={busy} onclick={() => run(async () => install(await pickArchive()))}>Import…</button>
    <button disabled={busy} onclick={() => run(openBundlesFolder)} title="Open the folder your systems live in. Edit their files in any editor: saves reload live.">Folder</button>
    <button disabled={busy} onclick={() => run(copyKit)} title="Copy the format and two examples, to write a system with any chat model">Copy starter kit</button>
    {#if missingSamples}<button disabled={busy} onclick={() => run(addExamples)}>Add examples</button>{/if}
  </div>

  {#if current}
    <div class="current">
      <span class="name" translate="no">{current.bundle?.manifest.label ?? current.id}</span>
      {#if current.bundle?.manifest.author}<span class="by">by <span translate="no">{current.bundle.manifest.author}</span></span>{/if}
      <span class="spacer"></span>
      {#if current.graph?.creatorScene}<button class="link" onclick={() => openSpecterCreator({ creatorScene: JSON.parse(JSON.stringify(current.graph!.creatorScene)) })}>Edit in 3D</button>{/if}
      {#if current.graph}<button class="link" onclick={editCurrent}>Edit Nodes</button>{/if}
      <button class="link" onclick={() => run(exportCurrent)}>Export…</button>
      <button class="link" onclick={() => run(trashCurrent)}>Move to trash</button>
    </div>
  {/if}

  {#if message}
    <p class="message" role="status">{message}</p>
  {/if}
  {#if problems.length}
    <ul class="issues">{#each problems as p}<li translate="no">{issueText(p)}</li>{/each}</ul>
  {/if}

  {#each failing as s (s.id)}
    <div class="error" role="alert">
      <div class="error-head"><span class="name" translate="no">{s.bundle?.manifest.label ?? s.id}</span> does not load{s.def ? ' (the layer keeps its last working version)' : ''}:</div>
      <ul class="issues">{#each s.issues as p}<li translate="no">{issueText(p)}</li>{/each}</ul>
    </div>
  {/each}
</section>

<style>
  .apparition {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px 0;
    border-bottom: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.07));
  }
  .apparition.dragging {
    outline: 1px dashed var(--accent-primary, #ff725f);
    outline-offset: 2px;
  }
  .head {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  /* Same eyebrow as every other inspector section. */
  .sec-label {
    text-transform: uppercase;
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking);
    color: var(--ga-ink-2);
  }
  .hint,
  .by {
    color: var(--ga-ink-2, #777);
    font-size: var(--ga-text-meta, 11px);
    line-height: 1.4;
  }
  /* Equal two-column grid, so the actions line up instead of wrapping ragged. */
  .actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
  }
  .actions button {
    height: var(--ga-control-h-sm, 24px);
    min-width: 0;
    padding: 0 8px;
    font: inherit;
    font-size: var(--ga-text-meta, 11px);
    background: var(--ga-surface-2, rgba(255, 255, 255, 0.04));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #e8e8e8);
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions button:hover:not(:disabled) {
    color: var(--ga-ink-0, #fff);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.25));
  }
  .current {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: 12px;
  }
  .name {
    font-weight: 600;
  }
  .spacer {
    flex: 1;
  }
  .link {
    background: none;
    border: none;
    padding: 0;
    font-size: 11px;
    color: var(--accent-secondary, #ff9a84);
    cursor: pointer;
  }
  .message {
    margin: 0;
    font-size: 11px;
    color: var(--text-secondary, #aaa);
  }
  .error {
    font-size: 11px;
    color: #ffb4a8;
  }
  .issues {
    margin: 2px 0 0;
    padding-left: 16px;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 10.5px;
    color: #ffb4a8;
    word-break: break-word;
  }
</style>
