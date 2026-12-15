<!-- Generate 3D Apparition: describe a sculpture, the model chosen in
     Settings > AI writes the bundle, the render core compiles and
     test-renders it (repairing up to twice), and only then is it saved
     and put on a layer. Follow-ups refine the same system. -->
<script lang="ts">
  import { generateWithModel } from './generator';
  import { aiSettings, generatorOpen, installBundle, playSystem, takenIds } from './actions';
  import type { BundleFiles } from './api';
  import { issueText, type BundleIssue } from './schema';

  let prompt = $state('');
  let status = $state('');
  let busy = $state(false);
  let issues = $state<BundleIssue[]>([]);
  let error = $state('');
  /** The last saved system, for follow-ups. */
  let last = $state<{ id: string; label: string; files: BundleFiles; layerId?: string } | null>(null);
  const ai = aiSettings();

  async function generate() {
    const text = prompt.trim();
    if (!text || busy) return;
    busy = true;
    issues = [];
    error = '';
    try {
      const previous = last?.files;
      const result = await generateWithModel(
        { prompt: text, previous, takenIds: takenIds().filter((id) => id !== last?.id), onStatus: (m) => (status = m) },
        ai,
      );
      if (!result.bundle || !result.files) {
        issues = result.issues;
        error = `The system did not pass its checks after ${result.attempts} ${result.attempts === 1 ? 'try' : 'tries'}, so nothing was saved.`;
        return;
      }
      // A refinement keeps the system's id, so the layer playing it updates in place.
      let files = result.files;
      if (last) {
        const manifest = JSON.parse(files.manifest);
        manifest.id = last.id;
        files = { ...files, manifest: JSON.stringify(manifest, null, 2) };
      }
      status = 'Saving';
      const saved = await installBundle(files, { test: false });
      if (!saved.id) {
        issues = saved.issues;
        error = 'The system could not be saved.';
        return;
      }
      const label = result.bundle.manifest.label;
      const refined = last?.id === saved.id && !!last.layerId;
      const layerId = refined ? last!.layerId : playSystem(saved.id, label, { newLayer: true });
      last = { id: saved.id, label, files, layerId };
      prompt = '';
      const tries = result.attempts > 1 ? ` (fixed in ${result.attempts} tries)` : '';
      status = refined ? `${label} updated${tries}.` : `${label} is playing on a new layer${tries}. Describe a change to refine it.`;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
      if (error) status = '';
    }
  }

  function close() {
    if (!busy) generatorOpen.set(false);
  }

  function startOver() {
    last = null;
    status = '';
    issues = [];
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && close()} />

<div class="backdrop" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && close()}>
  <div class="dialog" role="dialog" aria-label="Generate 3D Apparition">
    <header>
      <h2>Generate 3D Apparition</h2>
      <span class="model">with {ai.model || ai.provider}</span>
      <button class="close" onclick={close} aria-label="Close" disabled={busy}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </header>
    {#if !ai.ready}
      <p class="note">Add a Claude or Gemini API key in Settings &gt; AI to generate systems. You can also copy the starter kit and use any chat model.</p>
    {:else}
      {#if last}
        <p class="refining">Refining <strong translate="no">{last.label}</strong> <button class="link" onclick={startOver} disabled={busy}>Start a new one</button></p>
      {/if}
      <textarea
        bind:value={prompt}
        rows="4"
        disabled={busy}
        placeholder={last ? 'Make the metal iridescent gold, slow the wave, add floating mirror orbs' : 'Hanging obsidian glass pillars with golden ribbons anchored to them, exploding gently on kick drums'}
        onkeydown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void generate(); }}
      ></textarea>
      <div class="row">
        <span class="status" role="status">{status}</span>
        <button class="primary" onclick={generate} disabled={busy || !prompt.trim()}>{busy ? 'Working…' : last ? 'Refine' : 'Generate'}</button>
      </div>
      <p class="note">Each system is compiled and test-rendered on your GPU before it is saved. Ctrl+Enter generates.</p>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if issues.length}
      <ul class="issues">{#each issues as i}<li translate="no">{issueText(i)}</li>{/each}</ul>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 9999;
    background: rgba(0, 0, 0, 0.6);
    display: grid;
    place-items: center;
  }
  .dialog {
    width: min(620px, 94vw);
    background: var(--bg-primary, #0a0a0c);
    color: var(--text-primary, #e8e8e8);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    padding: 14px 16px 16px;
    box-shadow: 0 24px 70px rgba(0, 0, 0, 0.6);
    font-size: 13px;
  }
  header {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin-bottom: 10px;
  }
  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  .model {
    color: var(--text-muted, #777);
    font-size: 12px;
    flex: 1;
  }
  .close {
    background: none;
    border: none;
    color: var(--text-secondary, #aaa);
    width: 22px;
    height: 22px;
    cursor: pointer;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    background: rgba(255, 255, 255, 0.04);
    color: inherit;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 6px;
    padding: 8px 10px;
    font: inherit;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 8px;
  }
  .status {
    flex: 1;
    color: var(--text-secondary, #aaa);
  }
  .primary {
    background: var(--accent-primary, #ff725f);
    color: #120806;
    border: none;
    border-radius: 5px;
    padding: 6px 14px;
    font-weight: 600;
    cursor: pointer;
  }
  .primary:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .note,
  .refining {
    color: var(--text-muted, #777);
    font-size: 11.5px;
    margin: 8px 0 0;
  }
  .refining {
    margin: 0 0 6px;
    color: var(--text-secondary, #aaa);
  }
  .link {
    background: none;
    border: none;
    padding: 0 0 0 6px;
    color: var(--accent-secondary, #ff9a84);
    cursor: pointer;
    font-size: 11.5px;
  }
  .error {
    color: #ffb4a8;
    margin: 10px 0 0;
  }
  .issues {
    margin: 4px 0 0;
    padding-left: 18px;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 11px;
    color: #ffb4a8;
    max-height: 160px;
    overflow: auto;
  }
</style>
