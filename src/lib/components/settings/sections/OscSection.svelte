<script lang="ts">
  /**
   * OSC in and out. Messages are routed through the same router as MIDI, so
   * every MIDI-mappable control answers to OSC too. AI control (MCP) used to
   * sit in the middle of this page; it is under AI & MCP now.
   */
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import { addonAccess } from '../../../addons/addonAccess';
  import { oscStore } from '../../../osc/oscStore';
  import { controlPathExamples, normalizeControlPath, validateControlPath } from '../../../control/controlPaths';

  // Audio Lab's paths join the list once it is unlocked.
  const pathExamples = $derived(controlPathExamples($addonAccess['addon.audio-lab']));

  // Learn: an in-app editor for the target path (never a browser prompt()).
  let oscLearnOpen = $state(false);
  let oscLearnPath = $state('vj:0:trigger:0');
  const learnCheck = $derived(validateControlPath(oscLearnPath));

  function beginOscLearn() {
    oscLearnOpen = true;
    oscLearnPath = 'vj:0:trigger:0';
  }
  function confirmOscLearn() {
    const validation = validateControlPath(oscLearnPath);
    if (!validation.valid) return;
    if (oscStore.startLearn(validation.normalized)) oscLearnOpen = false;
  }
</script>

<SettingsCard title="Listener" anchor="osc-listener" hintText="The listener and its port stay on this computer.">
  <SettingsRow title="Enable OSC listener" anchor="osc-enable"
    hintText="Point TouchOSC, Lemur or your DAW at this computer's IP address on the port below.">
    <SettingsToggle ariaLabel="Enable OSC listener" checked={$oscStore.enabled} onchange={(on) => oscStore.setEnabled(on)} />
  </SettingsRow>
  <SettingsRow title="Port" forId="osc-port" anchor="osc-port"
    hintText="UDP port to listen on. 8000 is the TouchOSC default; 9000 is also common. Changing it restarts the listener.">
    <input id="osc-port" type="number" min="1" max="65535" step="1" class="port-input" value={$oscStore.port}
      onchange={(e) => oscStore.setPort(parseInt(e.currentTarget.value) || 8000)} />
  </SettingsRow>
  <SettingsRow title="Status" anchor="osc-status">
    {#snippet hint()}
      {#if $oscStore.listening}
        <span class="osc-status-dot listening" title="Listening"></span>
        Listening on UDP {$oscStore.port}
      {:else if $oscStore.lastError}
        <span class="osc-status-dot error" title="Error"></span>
        {$oscStore.lastError}
      {:else}
        <span class="osc-status-dot idle"></span>
        Not listening
      {/if}
    {/snippet}
  </SettingsRow>
  {#if $oscStore.lastMessage}
    <SettingsRow title="Last message">
      {#snippet hint()}
        <code class="osc-last">{$oscStore.lastMessage?.address}</code>
        <span> · args: </span>
        <code class="osc-last">{JSON.stringify($oscStore.lastMessage?.args)}</code>
        <span> · from {$oscStore.lastMessage?.from}</span>
      {/snippet}
    </SettingsRow>
  {/if}
</SettingsCard>

<!-- Feedback: receive-only OSC leaves a surface guessing, because a fader
     moved in the app never reaches the hardware. -->
<SettingsCard title="Feedback" anchor="osc-feedback">
  <SettingsRow title="Send feedback" anchor="osc-send"
    hintText="Mirror app state back to your controller, so faders follow and clip buttons light when their clip is live. Uses the bindings below: whatever address you map is answered.">
    <SettingsToggle ariaLabel="Send OSC feedback" checked={$oscStore.outputEnabled} onchange={(on) => oscStore.setOutputEnabled(on)} />
  </SettingsRow>
  {#if $oscStore.outputEnabled}
    <SettingsRow title="Send to" sub
      hintText="Host and port your controller listens on: 127.0.0.1 for an app on this computer, or the tablet's IP address for TouchOSC over Wi-Fi.">
      <div class="button-group">
        <input type="text" class="port-input osc-host" aria-label="Feedback host" value={$oscStore.outputHost}
          onchange={(e) => oscStore.setOutputTarget(e.currentTarget.value, $oscStore.outputPort)} />
        <input type="number" min="1" max="65535" step="1" class="port-input" aria-label="Feedback port" value={$oscStore.outputPort}
          onchange={(e) => oscStore.setOutputTarget($oscStore.outputHost, parseInt(e.currentTarget.value) || 9000)} />
      </div>
    </SettingsRow>
  {/if}
</SettingsCard>

<SettingsCard title="VJ / Pro DJ Link template" anchor="osc-template">
  {#snippet actions()}
    <button class="secondary-btn" onclick={() => oscStore.installVjTemplate()}>Install template</button>
  {/snippet}
  <div class="osc-template">
    <p>
      Installs A/B clip and column triggers sized to your current deck, plus master, stop-all and crossfader controls.
      Send from Beat Link Trigger, Open Beat Control, a DAW or any OSC controller. Run it again after adding layers or columns.
    </p>
    <div><code>/ghost/vj/a/layer/1/clip/1</code><span>→ Deck A, layer 1, clip 1</span></div>
    <div><code>/ghost/vj/a/column/1</code><span>→ Deck A, fires column 1 across every layer at once</span></div>
  </div>
</SettingsCard>

<SettingsCard title="Bindings ({$oscStore.bindings.length})" anchor="osc-bindings">
  {#snippet hint()}
    Each row maps an OSC address to a control path (the same paths MIDI uses, e.g. <code>vj:0:opacity</code>). Trigger bindings accept numbers, booleans, messages with no arguments, and OSC Impulse. Saved with the project.
  {/snippet}
  {#if $oscStore.learnTarget}
    <div class="osc-learn-banner">
      <span class="osc-learn-pulse"></span>
      <span>Listening for an OSC message to bind <strong>{$oscStore.learnTarget.label ?? $oscStore.learnTarget.path}</strong>…</span>
      <button class="osc-learn-cancel" onclick={() => oscStore.cancelLearn()}>Cancel</button>
    </div>
  {/if}

  {#if $oscStore.bindings.length === 0}
    <div class="osc-empty">
      No bindings yet. Add one, or press <strong>Learn binding</strong>, type a target path, and send an OSC message from your controller.
    </div>
  {:else}
    <div class="osc-bindings">
      <div class="osc-binding-head">
        <span>OSC address</span>
        <span>Control path</span>
        <span>Mode</span>
        <span>Min</span>
        <span>Max</span>
        <span>Inv</span>
        <span></span>
      </div>
      {#each $oscStore.bindings as b (b.id)}
        {@const check = validateControlPath(b.path)}
        <div class="osc-binding-row">
          <input type="text" value={b.address} aria-label="OSC address" placeholder="/path/to/control"
            onchange={(e) => oscStore.updateBinding(b.id, { address: e.currentTarget.value })} />
          <input type="text" value={b.path} aria-label="Control path" placeholder="vj:0:opacity"
            class:invalid-path={!check.valid} aria-invalid={!check.valid}
            title={check.reason ?? `Valid path: ${normalizeControlPath(b.path)}`}
            onchange={(e) => oscStore.updateBinding(b.id, { path: e.currentTarget.value })} />
          <select value={b.mode ?? 'auto'} aria-label="Mode"
            title="Auto infers button-style paths; use Trigger for OSC bang/Impulse messages"
            onchange={(e) => {
              const value = e.currentTarget.value;
              oscStore.updateBinding(b.id, { mode: value === 'auto' ? undefined : value as 'continuous' | 'trigger' });
            }}>
            <option value="auto">Auto</option>
            <option value="continuous">Control</option>
            <option value="trigger">Trigger</option>
          </select>
          <input type="number" step="any" value={b.sourceMin} aria-label="Minimum"
            onchange={(e) => oscStore.updateBinding(b.id, { sourceMin: parseFloat(e.currentTarget.value) })} />
          <input type="number" step="any" value={b.sourceMax} aria-label="Maximum"
            onchange={(e) => oscStore.updateBinding(b.id, { sourceMax: parseFloat(e.currentTarget.value) })} />
          <span class="osc-inv">
            <SettingsToggle small ariaLabel="Invert" checked={b.invert} onchange={(on) => oscStore.updateBinding(b.id, { invert: on })} />
          </span>
          <button class="osc-binding-del" onclick={() => oscStore.removeBinding(b.id)} title="Remove binding" aria-label="Remove binding">×</button>
        </div>
      {/each}
    </div>
  {/if}

  <div class="osc-add-row">
    <button class="osc-add-btn"
      onclick={() => oscStore.addBinding({ address: '/ghost/vj/master', argIndex: 0, path: 'vj:master:opacity', sourceMin: 0, sourceMax: 1, invert: false, mode: 'continuous' })}
    >+ Add binding</button>
    <button class="osc-add-btn learn" class:active={oscLearnOpen} onclick={beginOscLearn}
      title="Wait for the next OSC message and bind it to a control path">Learn binding</button>
  </div>

  {#if oscLearnOpen}
    <div class="osc-learn-form">
      <label for="osc-learn-path">Target control</label>
      <div class="osc-learn-controls">
        <input
          id="osc-learn-path"
          type="text"
          list="osc-path-examples"
          bind:value={oscLearnPath}
          class:invalid-path={!learnCheck.valid}
          onkeydown={(e) => {
            if (e.key === 'Enter') confirmOscLearn();
            if (e.key === 'Escape') { e.stopPropagation(); oscLearnOpen = false; }
          }}
        />
        <button class="osc-add-btn learn" disabled={!learnCheck.valid} onclick={confirmOscLearn}>Listen</button>
        <button class="osc-add-btn" onclick={() => (oscLearnOpen = false)}>Cancel</button>
      </div>
      {#if learnCheck.valid}
        <span class="osc-path-valid">Routes to <code>{normalizeControlPath(oscLearnPath)}</code></span>
      {:else}
        <span class="osc-path-error">{learnCheck.reason}</span>
      {/if}
      <datalist id="osc-path-examples">
        {#each pathExamples as example}
          <option value={example.path}>{example.label}</option>
        {/each}
      </datalist>
    </div>
  {/if}

  <details class="osc-path-reference">
    <summary>Control path reference</summary>
    <div class="osc-path-grid">
      {#each pathExamples as example}
        <button type="button" onclick={() => { oscLearnPath = example.path; oscLearnOpen = true; }}>
          <code>{example.path}</code>
          <span>{example.label}</span>
        </button>
      {/each}
    </div>
    <p>Older paths such as <code>vj:layer:0:opacity</code> are accepted and converted.</p>
  </details>
</SettingsCard>
