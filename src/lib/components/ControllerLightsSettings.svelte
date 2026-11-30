<script lang="ts">
  import { midiStore } from '../midi/midiStore';
  import { midiManager } from '../midi/midiManager';
  import { controllerLightsStore } from '../midi/controllerLightsStore';
  import { controllerProfiles } from '../midi/controllerProfiles';
  import SettingsCard from './settings/SettingsCard.svelte';
  import SettingsRow from './settings/SettingsRow.svelte';
  import SettingsToggle from './settings/SettingsToggle.svelte';
</script>

<div data-help-page="midi-audio">
  <SettingsCard title="Controller lights" anchor="controller-lights"
    hintText="Dim pads are loaded, bright pads are playing, and blinking yellow pads are queued. Deck A is green; deck B is blue.">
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
