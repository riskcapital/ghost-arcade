<script lang="ts">
  /**
   * MIDI controllers: which inputs are used, MIDI Learn, everything learned
   * (grouped by the control it sits on), and controller lights. MIDI clock
   * lives under Sync & Timecode with the other clocks.
   */
  import { onDestroy } from 'svelte';
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import SettingsConfirmBtn from '../SettingsConfirmBtn.svelte';
  import MidiInputList from '../../MidiInputList.svelte';
  import ControllerLightsSettings from '../../ControllerLightsSettings.svelte';
  import { addonAccess } from '../../../addons/addonAccess';
  import { project } from '../../../stores/layers';
  import { midiStore } from '../../../midi/midiStore';
  import { midiBackendInfo, setNativeMidiSetting } from '../../../midi/midiAccess';
  import { groupMappingsByControl, groupMatchesMessage, describeTarget, type MidiControlGroup } from '../../../midi/midiMappingView';
  import { vjClipLauncher } from '../../../stores/vjClipLauncher';
  import { clipNameById, isClipSettingPath, playingClipIdFor } from '../../../midi/midiClipScope';
  import { normalizeControlPath } from '../../../control/controlPaths';
  import type { MidiMapping } from '../../../midi/midiTypes';

  /** The "Controls" choices for a clip-setting mapping: whichever clip plays,
   *  or one clip only (the one it is tied to, or the one playing now). */
  function clipChoices(m: MidiMapping): { value: string; label: string }[] {
    const out = [{ value: '', label: 'Whichever clip plays' }];
    if (m.clipId) {
      const name = clipNameById($vjClipLauncher, m.clipId);
      out.push({ value: m.clipId, label: name ? `Only “${name}”` : 'Only a removed clip' });
    }
    const playing = playingClipIdFor(normalizeControlPath(m.path), $vjClipLauncher);
    if (playing && playing !== m.clipId) {
      out.push({ value: playing, label: `Only “${clipNameById($vjClipLauncher, playing) ?? 'Clip'}” (playing now)` });
    }
    return out;
  }

  const midiDevices = $derived($midiStore.devices.filter((d: { state?: string }) => d.state === 'connected'));
  const midiEditMode = $derived($midiStore.editMode);
  // Grouped by control rather than parameter: a parameter holds at most one
  // mapping but a pad can carry any number, and "unlearn this pad" is the
  // question being asked.
  const groups = $derived(groupMappingsByControl($midiStore.mappings));

  // Find a control pauses MIDI routing, so it must never outlive the page
  // that says it is on.
  onDestroy(() => { if ($midiStore.identifyMode) midiStore.setIdentifyMode(false); });

  function clearMidiControl(group: MidiControlGroup) {
    for (const m of group.mappings) midiStore.removeMappingById(m.id);
  }
</script>

{#if !$midiStore.available}
  <SettingsCard title="MIDI">
    <SettingsRow hintText="No MIDI support was found. Connect a MIDI controller and reopen Settings." />
  </SettingsCard>
{:else}
  <SettingsCard title="Inputs" anchor="midi-inputs">
    <SettingsRow title="MIDI inputs" stacked anchor="midi-input-list"
      hintText={$addonAccess['addon.audio-lab']
        ? "Use any number at once: controllers run the app through MIDI Learn, and band keys play a band member's notes into the visuals."
        : 'Use any number at once: controllers run the app through MIDI Learn.'}>
      <MidiInputList />
    </SettingsRow>
    {#if $midiBackendInfo.nativeAvailable || $midiBackendInfo.setting}
      <SettingsRow title="Native MIDI" anchor="native-midi">
        {#snippet hint()}
          {#if $midiBackendInfo.backend === 'native'}
            In use{$midiBackendInfo.virtualPorts ? ' · a DAW can send to and receive from the "Ghost Arcade" MIDI ports' : ''}.
          {:else if $midiBackendInfo.error}
            Not available ({$midiBackendInfo.error}); using the built-in MIDI.
          {:else}
            The app talks to MIDI devices itself and, on macOS, adds "Ghost Arcade" MIDI ports a DAW can use.
          {/if}
          {#if $midiBackendInfo.setting !== ($midiBackendInfo.backend === 'native') && !$midiBackendInfo.envOptIn} Takes effect after a restart.{/if}
        {/snippet}
        <SettingsToggle ariaLabel="Native MIDI" checked={$midiBackendInfo.setting || $midiBackendInfo.envOptIn}
          disabled={$midiBackendInfo.envOptIn} onchange={(on) => setNativeMidiSetting(on)} />
      </SettingsRow>
    {/if}
  </SettingsCard>

  <SettingsCard title="MIDI Learn" anchor="midi-learn">
    <SettingsRow title="MIDI Learn mode" tour="midi-learn" anchor="midi-learn-mode"
      hintText="Click any control in the app, then move a knob, fader or pad to map it. Esc leaves learn mode.">
      <button
        class="secondary-btn midi-learn-btn"
        class:active={midiEditMode}
        disabled={midiDevices.length === 0 && !midiEditMode}
        onclick={() => midiStore.toggleEditMode()}
      >{midiEditMode ? 'Exit MIDI Learn' : midiDevices.length === 0 ? 'No MIDI device' : 'Enter MIDI Learn'}</button>
    </SettingsRow>
    <SettingsRow title="Find a control" anchor="midi-find"
      hintText="Press a pad, key or knob and its mappings are highlighted below. Nothing is triggered while this is on, so it is safe to press the one you want to remove.">
      <button
        class="secondary-btn midi-learn-btn"
        class:active={$midiStore.identifyMode}
        disabled={$midiStore.mappings.length === 0 || midiDevices.length === 0}
        onclick={() => midiStore.setIdentifyMode(!$midiStore.identifyMode)}
      >{$midiStore.identifyMode ? 'Stop finding' : 'Find a control'}</button>
    </SettingsRow>
    <SettingsRow title="Learn clip settings to this clip only" anchor="midi-learn-clip"
      hintText="On: a knob learned on a clip setting (a shader's speed, say) only moves it while that clip plays, so each clip can have its own knobs. Off: it controls whichever clip plays on that layer.">
      <SettingsToggle ariaLabel="Learn clip settings to this clip only" checked={$midiStore.learnToClip}
        onchange={(on) => midiStore.setLearnToClip(on)} />
    </SettingsRow>
    {#if $midiStore.identifyMode}
      <div class="mm-identify">
        <span class="mm-identify-pulse"></span>
        {#if $midiStore.lastMessage}
          Heard <strong>{$midiStore.lastMessage.type === 'note'
            ? `Note ${$midiStore.lastMessage.number}`
            : $midiStore.lastMessage.type === 'cc'
              ? `CC ${$midiStore.lastMessage.number}`
              : 'Pitch bend'}</strong>
          on channel {$midiStore.lastMessage.channel + 1}
        {:else}
          Waiting for a control. Routing is paused.
        {/if}
      </div>
    {/if}
  </SettingsCard>

  <!-- Every learned mapping, so one can be removed without finding the
       parameter it sits on again. Saved for this computer, not the project. -->
  <SettingsCard title="Mappings ({$midiStore.mappings.length})" anchor="midi-mappings"
    hintText="Grouped by the pad, key or knob they sit on. Removing one here is the same as clearing it on the parameter. Mappings stay on this computer, so they follow you between projects.">
    {#snippet actions()}
      {#if $midiStore.mappings.length > 0}
        <SettingsConfirmBtn danger buttonText="Clear all" questionText="Remove all {$midiStore.mappings.length}?"
          confirmText="Clear everything" onconfirm={() => midiStore.clearAllMappings()} />
      {/if}
    {/snippet}
    {#if $midiStore.mappings.length === 0}
      <div class="osc-empty">
        Nothing mapped yet. Turn on MIDI Learn above, click a control in the app, then move something on your controller.
      </div>
    {:else}
      <div class="mm-groups">
        {#each groups as group (group.key)}
          <div class="mm-group" class:found={$midiStore.identifyMode && groupMatchesMessage(group, $midiStore.lastMessage)}>
            <div class="mm-group-head">
              <span class="mm-control">{group.controlLabel}</span>
              <span class="mm-channel">{group.channelLabel}</span>
              <span class="mm-count">{group.mappings.length} mapping{group.mappings.length === 1 ? '' : 's'}</span>
              <button class="mm-clear" onclick={() => clearMidiControl(group)} title="Remove every mapping on this control">Clear control</button>
            </div>
            {#each group.mappings as m (m.id)}
              {@const target = describeTarget(m.path, m.label, $project)}
              <div class="mm-row" class:orphan={target.orphaned}>
                <span class="mm-target">
                  {#if target.context}<span class="mm-context">{target.context}</span>{/if}
                  <span class="mm-label">{target.label}</span>
                  {#if target.orphaned}
                    <span class="mm-orphan" title="This effect is not in the project that is open. The mapping still holds the control.">not in this project</span>
                  {/if}
                </span>
                {#if isClipSettingPath(normalizeControlPath(m.path))}
                  <select class="mm-scope" aria-label="Which clip this mapping controls" value={m.clipId ?? ''}
                    onchange={(e) => midiStore.setMappingClip(m.id, e.currentTarget.value || null)}>
                    {#each clipChoices(m) as choice (choice.value)}<option value={choice.value}>{choice.label}</option>{/each}
                  </select>
                {/if}
                <span class="mm-mode">{m.mode}</span>
                <button class="mm-del" onclick={() => midiStore.removeMappingById(m.id)} title="Remove this mapping" aria-label="Remove this mapping">×</button>
              </div>
            {/each}
          </div>
        {/each}
      </div>
    {/if}
  </SettingsCard>

  <ControllerLightsSettings />
{/if}
