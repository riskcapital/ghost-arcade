<script lang="ts">
  /**
   * Computer keys bound to the same control paths MIDI and OSC use. Key
   * presses are discrete, so each binding carries an action mode.
   */
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import { keyboardStore, formatKeyCombo, type KeyActionMode } from '../../../keyboard/keyboardStore';

  let addOpen = $state(false);
  let addPath = $state('');
  let addMode = $state<KeyActionMode>('momentary');
  let addMin = $state(0);
  let addMax = $state(1);
  let addStep = $state(0.05);

  function beginAdd() {
    addOpen = true;
    addPath = '';
    addMode = 'momentary';
    addMin = 0;
    addMax = 1;
    addStep = 0.05;
  }

  function startAddLearn() {
    const path = addPath.trim();
    if (!path) return;
    keyboardStore.startLearn(path, path, addMode, { min: addMin, max: addMax, step: addStep, value: addMax });
    addOpen = false;
  }
</script>

<SettingsCard title="Keyboard control" anchor="keyboard"
  hintText="Map computer keys to any control, using the same control paths as MIDI and OSC (e.g. vj:column:0). Works with or without a controller. Saved with the project.">
  <SettingsRow title="Enable keyboard control" anchor="keyboard-enable"
    hintText="Mapped keys act as dedicated controls and no longer trigger app shortcuts. Typing in text fields is ignored.">
    <SettingsToggle ariaLabel="Enable keyboard control" checked={$keyboardStore.enabled} onchange={(on) => keyboardStore.setEnabled(on)} />
  </SettingsRow>
  <SettingsRow title="Keyboard edit mode" anchor="keyboard-edit"
    hintText="Click any highlighted control, then press a key to assign it.">
    <button class="secondary-btn midi-learn-btn" class:active={$keyboardStore.editMode} onclick={() => keyboardStore.toggleEditMode()}>
      {$keyboardStore.editMode ? 'Exit keyboard edit' : 'Enter keyboard edit'}
    </button>
  </SettingsRow>
  {#if $keyboardStore.lastKey}
    <SettingsRow title="Last key">
      {#snippet hint()}<code class="osc-last">{formatKeyCombo($keyboardStore.lastKey!)}</code>{/snippet}
    </SettingsRow>
  {/if}
</SettingsCard>

<SettingsCard title="Bindings ({$keyboardStore.bindings.length})" anchor="keyboard-bindings">
  {#snippet hint()}
    <strong>Trigger</strong> fires on press · <strong>Toggle</strong> flips between min and max · <strong>Momentary</strong> is max while held ·
    <strong>Nudge</strong> steps by the step amount each press (a negative step makes a "down" key).
  {/snippet}
  {#if $keyboardStore.learnTarget}
    <div class="osc-learn-banner">
      <span class="osc-learn-pulse"></span>
      <span>Press a key to bind <strong>{$keyboardStore.learnTarget.label ?? $keyboardStore.learnTarget.path}</strong>…</span>
      <button class="osc-learn-cancel" onclick={() => keyboardStore.cancelLearn()}>Cancel</button>
    </div>
  {/if}

  {#if $keyboardStore.bindings.length === 0 && !addOpen}
    <div class="osc-empty">
      No keyboard bindings yet. Use <strong>Keyboard edit mode</strong>, click a highlighted control, then press the key you want.
    </div>
  {:else}
    <div class="osc-bindings kbd-bindings">
      <div class="osc-binding-head">
        <span>Key</span>
        <span>Control path</span>
        <span>Mode</span>
        <span>Min</span>
        <span>Max</span>
        <span>Step</span>
        <span></span>
      </div>
      {#each $keyboardStore.bindings as b (b.id)}
        <div class="osc-binding-row">
          <button class="kbd-combo" onclick={() => keyboardStore.startLearn(b.path, b.label, b.mode)} title="Click, then press a key to rebind">
            {b.code ? formatKeyCombo(b) : 'Set key…'}
          </button>
          <input type="text" value={b.path} aria-label="Control path" placeholder="vj:layer:0:opacity"
            onchange={(e) => keyboardStore.updateBinding(b.id, { path: e.currentTarget.value })} />
          <select value={b.mode} aria-label="Mode" onchange={(e) => keyboardStore.updateBinding(b.id, { mode: e.currentTarget.value as KeyActionMode })}>
            <option value="trigger">Trigger</option>
            <option value="toggle">Toggle</option>
            <option value="momentary">Momentary</option>
            <option value="nudge">Nudge</option>
          </select>
          <input type="number" step="any" value={b.min} aria-label="Minimum" onchange={(e) => keyboardStore.updateBinding(b.id, { min: parseFloat(e.currentTarget.value) })} />
          <input type="number" step="any" value={b.max} aria-label="Maximum" onchange={(e) => keyboardStore.updateBinding(b.id, { max: parseFloat(e.currentTarget.value) })} />
          <input type="number" step="any" value={b.step} aria-label="Step" disabled={b.mode !== 'nudge'}
            onchange={(e) => keyboardStore.updateBinding(b.id, { step: parseFloat(e.currentTarget.value) })} />
          <button class="osc-binding-del" onclick={() => keyboardStore.removeBinding(b.id)} title="Remove binding" aria-label="Remove binding">×</button>
        </div>
      {/each}
      {#if addOpen}
        <div class="osc-binding-row keyboard-add-row">
          <button class="kbd-combo kbd-learn" onclick={startAddLearn} disabled={!addPath.trim()} title="Press this, then press the key to bind">Learn key</button>
          <input type="text" bind:value={addPath} placeholder="vj:column:0" aria-label="Control path"
            onkeydown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); startAddLearn(); }
              e.stopPropagation();
            }} />
          <select bind:value={addMode} aria-label="Mode">
            <option value="trigger">Trigger</option>
            <option value="toggle">Toggle</option>
            <option value="momentary">Momentary</option>
            <option value="nudge">Nudge</option>
          </select>
          <input type="number" step="any" bind:value={addMin} aria-label="Minimum" />
          <input type="number" step="any" bind:value={addMax} aria-label="Maximum" />
          <input type="number" step="any" bind:value={addStep} aria-label="Step" disabled={addMode !== 'nudge'} />
          <button class="osc-binding-del" onclick={() => (addOpen = false)} title="Cancel" aria-label="Cancel">×</button>
        </div>
      {/if}
    </div>
  {/if}

  <div class="osc-add-row">
    <button class="osc-add-btn" onclick={beginAdd} title="Type a control path, then press the key to bind it to">+ Add binding</button>
  </div>
</SettingsCard>
