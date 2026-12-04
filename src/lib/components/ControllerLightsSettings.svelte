<script lang="ts">
  import { midiStore } from '../midi/midiStore';
  import { midiManager } from '../midi/midiManager';
  import { controllerLightsStore } from '../midi/controllerLightsStore';
  import { controllerProfiles, PAD_COLORS } from '../midi/controllerProfiles';
  import { DEFAULT_PAD_COLORS, type PadColors } from '../midi/controllerLightsStore';

  const colorRows: { key: keyof PadColors; label: string }[] = [
    { key: 'loadedA', label: 'Loaded, deck A' },
    { key: 'playingA', label: 'Playing, deck A' },
    { key: 'loadedB', label: 'Loaded, deck B' },
    { key: 'playingB', label: 'Playing, deck B' },
    { key: 'queued', label: 'Queued (blinks)' },
  ];
  const swatch = (value: number) => PAD_COLORS.find((c) => c.value === value)?.css ?? '#666';
  function setColor(key: keyof PadColors, value: number) {
    controllerLightsStore.configure({ colors: { ...$controllerLightsStore.colors, [key]: value } });
  }
  import SettingsCard from './settings/SettingsCard.svelte';
  import SettingsRow from './settings/SettingsRow.svelte';
  import SettingsToggle from './settings/SettingsToggle.svelte';
</script>

<div data-help-page="midi-audio">
  <SettingsCard title="Controller lights" anchor="controller-lights"
    hintText="Pads show which clips are loaded, playing and queued, in the colours set below.">
    <SettingsRow title="Enable controller lights" anchor="controller-lights-enable"
      hintText="Lights are a separate MIDI output from MIDI clock. Launchpads enter Programmer mode, and go back to Live mode when this is off. Turn it on for each session.">
      <SettingsToggle ariaLabel="Enable controller lights" checked={$controllerLightsStore.enabled}
        onchange={(on) => midiManager.enableControllerLights(on)} />
    </SettingsRow>
    <SettingsRow title="Output" forId="cl-output">
      <select id="cl-output" aria-label="Controller lights output" value={$controllerLightsStore.outputId ?? ''}
        onchange={(e) => controllerLightsStore.configure({ outputId: e.currentTarget.value || null })}>
        <option value="">Match selected MIDI input</option>
        {#each $midiStore.outputDevices.filter((d) => d.state === 'connected') as output}
          <option value={output.id}>{output.name}</option>
        {/each}
      </select>
    </SettingsRow>
    <SettingsRow title="Controller" forId="cl-profile">
      <select id="cl-profile" aria-label="Controller lights profile" value={$controllerLightsStore.profile}
        onchange={(e) => controllerLightsStore.configure({ profile: e.currentTarget.value as any })}>
        <option value="auto">Detect from output name</option>
        {#each Object.values(controllerProfiles) as profile}<option value={profile.id}>{profile.label}</option>{/each}
      </select>
    </SettingsRow>
    <SettingsRow title="Deck" forId="cl-deck">
      <select id="cl-deck" aria-label="Controller lights deck" value={$controllerLightsStore.deck}
        onchange={(e) => controllerLightsStore.configure({ deck: e.currentTarget.value as 'A' | 'B' | 'selected' })}>
        <option value="selected">Follow selected deck</option><option value="A">Deck A</option><option value="B">Deck B</option>
      </select>
    </SettingsRow>
    <SettingsRow title="Pages" hintText="Which part of the clip grid the pads show.">
      <div class="button-group">
        <label class="gs-inline-field">Column page
          <input class="text-input small-input" aria-label="Controller column page" type="number" min="1" max="128" step="1" value={$controllerLightsStore.columnPage + 1}
            onchange={(e) => controllerLightsStore.configure({ columnPage: Number(e.currentTarget.value) - 1 })} />
        </label>
        <label class="gs-inline-field">Layer page
          <input class="text-input small-input" aria-label="Controller layer page" type="number" min="1" max="128" step="1" value={$controllerLightsStore.rowPage + 1}
            onchange={(e) => controllerLightsStore.configure({ rowPage: Number(e.currentTarget.value) - 1 })} />
        </label>
      </div>
    </SettingsRow>
    <SettingsRow title="Pad colours" hintText="For the APC40 mkII, APC mini mk2 and Launchpads. Learned pads on other controllers light on or dim.">
      <div class="pad-colors">
        {#each colorRows as row (row.key)}
          <label class="pad-color">
            <span class="pad-swatch" style="background: {swatch($controllerLightsStore.colors[row.key])}" aria-hidden="true"></span>
            <span class="pad-color-name">{row.label}</span>
            <select aria-label="{row.label} colour" value={$controllerLightsStore.colors[row.key]}
              onchange={(e) => setColor(row.key, Number(e.currentTarget.value))}>
              {#each PAD_COLORS as c (c.value)}<option value={c.value}>{c.label}</option>{/each}
            </select>
          </label>
        {/each}
        <button type="button" class="secondary-btn" onclick={() => controllerLightsStore.configure({ colors: DEFAULT_PAD_COLORS })}>Reset colours</button>
      </div>
    </SettingsRow>
    <SettingsRow title="Pads launch the displayed grid" hintText="Learned controls on the same pads take priority.">
      <SettingsToggle ariaLabel="Pads launch the displayed grid" checked={$controllerLightsStore.gridInput}
        onchange={(on) => controllerLightsStore.configure({ gridInput: on })} />
    </SettingsRow>
    {#if $controllerLightsStore.status}
      <SettingsRow>
        {#snippet hint()}<span role="status">{$controllerLightsStore.status}</span>{/snippet}
      </SettingsRow>
    {/if}
  </SettingsCard>
</div>

<style>
  .pad-colors { display: grid; gap: 6px; }
  .pad-color { display: grid; grid-template-columns: 14px 1fr auto; align-items: center; gap: 8px; }
  .pad-swatch { width: 14px; height: 14px; border-radius: 3px; border: 1px solid rgba(255, 255, 255, 0.25); }
  .pad-color-name { font-size: 12px; }
  .pad-colors button { justify-self: start; }
</style>
