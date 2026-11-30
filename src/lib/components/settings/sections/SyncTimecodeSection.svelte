<script lang="ts">
  /**
   * Every clock in one place: what the show timeline chases (timecode,
   * Link, MIDI clock, Live), the Ableton Link session, and MIDI clock in and
   * out. Ableton Link used to sit at the bottom of the MIDI page, inside its
   * "MIDI available" check, so without MIDI it was not there at all.
   */
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import TimecodeSettings from '../../show/TimecodeSettings.svelte';
  import AbletonLinkMonitor from '../../AbletonLinkMonitor.svelte';
  import { abletonLink } from '../../../sync/abletonLink';
  import { midiStore } from '../../../midi/midiStore';
  import { midiManager } from '../../../midi/midiManager';

  const midiDevices = $derived($midiStore.devices.filter((d: { state?: string }) => d.state === 'connected'));
  const connectedOutputs = $derived($midiStore.outputDevices.filter((d) => d.state === 'connected'));
</script>

<SettingsCard title="Show timecode" anchor="timecode"
  hintText="What the show timeline follows. Its markers fire their cues, and cues with a timecode fire as it passes. Saved with the project.">
  <TimecodeSettings />
</SettingsCard>

<!-- Ableton Link: a tempo session on the local network with DAWs, DJ
     software and other Link apps. Tempo flows both ways; a running MIDI
     clock input takes priority over Link. -->
<SettingsCard title="Ableton Link" anchor="ableton-link" tour="ableton-link-title"
  hintText="Kept on this computer.">
  <SettingsRow title="Enable Ableton Link" tour="ableton-link" anchor="link-enable"
    hintText="Join the tempo session on your network. Serato, Rekordbox, Ableton Live and other Link apps sync automatically.">
    <SettingsToggle ariaLabel="Enable Ableton Link" checked={$abletonLink.enabled}
      onchange={(on) => (on ? abletonLink.enable() : abletonLink.disable())} />
  </SettingsRow>

  {#if $abletonLink.enabled}
    <SettingsRow title="Session" sub
      hintText="{$abletonLink.peers} peer{$abletonLink.peers === 1 ? '' : 's'} · {$abletonLink.tempo.toFixed(1)} BPM{$midiStore.clockInEnabled && $midiStore.clockInRunning ? ' · following MIDI clock input instead' : ''}">
      <span class="clock-status-dot" class:on={$abletonLink.peers > 0}></span>
    </SettingsRow>
    <!-- Beat and phase: tempo alone never showed whether the app followed
         the session's downbeat. -->
    <SettingsRow title="Beat" sub
      hintText="The highlighted beat should march with the music from your other Link app. Clip launch quantization follows this phase.">
      <AbletonLinkMonitor />
    </SettingsRow>
    <SettingsRow title="Audio Lab output trim" sub forId="link-trim" anchor="link-trim"
      hintText="Audio Lab already plays early by your audio device's latency to land on the session's beats. If its loops still sound late against your other Link app, raise this; early, lower it (ms).">
      <input id="link-trim" type="number" class="text-input small-input" min="-100" max="100" step="1" value={$abletonLink.offsetMs}
        onchange={(e) => { const el = e.currentTarget; el.value = String(abletonLink.setOffsetMs(Number(el.value))); }} />
    </SettingsRow>
    <SettingsRow title="Audio Lab Start/Stop Sync" sub anchor="link-start-stop"
      hintText="Starting your other Link app starts Audio Lab on the same bar, and stopping it stops Audio Lab. Audio Lab's Play and Stop start and stop the session too.">
      <SettingsToggle ariaLabel="Audio Lab Start/Stop Sync" checked={$abletonLink.startStopSync}
        onchange={(on) => abletonLink.setStartStopSync(on)} />
    </SettingsRow>
  {/if}
  {#if $abletonLink.error}
    <SettingsRow sub hintText="Link unavailable: {$abletonLink.error}" />
  {/if}
</SettingsCard>

<SettingsCard title="MIDI clock" anchor="midi-clock" tour="midi-clock" hintText="Kept on this computer.">
  {#if !$midiStore.available}
    <SettingsRow hintText="No MIDI support was found. Connect a MIDI interface and reopen Settings." />
  {:else}
    <SettingsRow title="Receive MIDI clock" anchor="clock-in"
      hintText="Follow the tempo of a DAW, drum machine or other clock source on a MIDI input.">
      <SettingsToggle ariaLabel="Receive MIDI clock" checked={$midiStore.clockInEnabled}
        onchange={(on) => midiManager.setClockInEnabled(on)} />
    </SettingsRow>
    {#if $midiStore.clockInEnabled}
      <SettingsRow title="Clock input" sub forId="clock-input"
        hintText="Use a separate virtual MIDI port when clock and controls come from different places.">
        <select id="clock-input" value={$midiStore.selectedClockInputId || ''}
          onchange={(e) => midiManager.selectClockInputDevice(e.currentTarget.value || null)}>
          <option value="">Same as the first controller</option>
          {#each midiDevices as device}
            <option value={device.id}>{device.name}</option>
          {/each}
        </select>
      </SettingsRow>
      <SettingsRow title="Clock status" sub
        hintText="{$midiStore.clockInRunning ? 'Running' : 'Idle'}{$midiStore.clockInBPM ? ` · ${$midiStore.clockInBPM.toFixed(1)} BPM` : ''}">
        <span class="clock-status-dot" class:on={$midiStore.clockInRunning}></span>
      </SettingsRow>
    {/if}

    <SettingsRow title="Send MIDI clock" anchor="clock-out"
      hintText="Drive drum machines and synths at the master BPM (24 PPQN).">
      <SettingsToggle ariaLabel="Send MIDI clock" checked={$midiStore.clockOutEnabled}
        onchange={(on) => midiManager.setClockOutEnabled(on)} />
    </SettingsRow>
    {#if $midiStore.clockOutEnabled || $midiStore.outputDevices.length > 0}
      <SettingsRow title="Output device" sub forId="clock-output" hintText="Where clock ticks go.">
        <select id="clock-output" value={$midiStore.selectedOutputId || ''}
          onchange={(e) => midiManager.selectOutputDevice(e.currentTarget.value || null)}>
          <option value="">No output device</option>
          {#each connectedOutputs as device (device.id)}
            <option value={device.id}>{device.name}</option>
          {/each}
        </select>
      </SettingsRow>
    {/if}
  {/if}
</SettingsCard>
