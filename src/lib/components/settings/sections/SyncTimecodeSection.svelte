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
  import AbletonLanSettings from './AbletonLanSettings.svelte';
  import { abletonLink } from '../../../sync/abletonLink';
  import { linkAudio } from '../../../sync/linkAudio';
  import { channelLabel } from '../../../sync/linkAudioCore';
  import { linkAudioPublish } from '../../../music/linkAudioPublishApp';
  import { publishStatusLabel } from '../../../music/linkAudioPublish';
  import { runCalibrationPass, suggestTrim, type PassResult } from '../../../sync/linkCalibration';
  import { midiStore } from '../../../midi/midiStore';
  import { midiManager } from '../../../midi/midiManager';

  const midiDevices = $derived($midiStore.devices.filter((d: { state?: string }) => d.state === 'connected'));
  const connectedOutputs = $derived($midiStore.outputDevices.filter((d) => d.state === 'connected'));

  // Calibrate against Live: two passes through the same input, then a trim to apply.
  let calibrating = $state<'ga' | 'live' | null>(null);
  let gaPass = $state<PassResult | null>(null);
  let livePass = $state<PassResult | null>(null);
  let calibrationNote = $state('');
  const suggested = $derived(gaPass && livePass ? suggestTrim($abletonLink.offsetMs, gaPass, livePass, $abletonLink.tempo) : null);

  async function measure(kind: 'ga' | 'live') {
    calibrating = kind;
    calibrationNote = kind === 'ga' ? 'Listening to Ghost Arcade’s clicks…' : 'Listening to Live’s metronome…';
    try {
      const result = await runCalibrationPass(kind);
      if (kind === 'ga') gaPass = result;
      else livePass = result;
      calibrationNote = result
        ? `${kind === 'ga' ? 'Ghost Arcade' : 'Live'}: ${result.offsetMs.toFixed(1)} ms from the beat (${result.count} clicks, ±${result.spreadMs.toFixed(1)} ms)`
        : 'Not enough steady clicks heard. Turn it up or move the mic closer, and try again.';
    } catch (err) {
      calibrationNote = err instanceof Error ? err.message : String(err);
    } finally {
      calibrating = null;
    }
  }

  function applyTrim() {
    if (suggested === null) return;
    abletonLink.setOffsetMs(suggested);
    calibrationNote = `Trim set to ${suggested} ms. Measure Ghost Arcade again to check.`;
    gaPass = null;
  }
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
    hintText={$abletonLink.enabled ? 'Enabled. Joined the tempo session on your network: Serato, Rekordbox, Ableton Live and other apps with Ableton Link sync automatically.' : 'Disabled. Join the tempo session on your network: Serato, Rekordbox, Ableton Live and other apps with Ableton Link sync automatically.'}>
    <SettingsToggle ariaLabel="Enable Ableton Link" checked={$abletonLink.enabled}
      onchange={(on) => (on ? abletonLink.enable() : abletonLink.disable())} />
  </SettingsRow>

  {#if $abletonLink.enabled}
    <SettingsRow title="Session" sub
      hintText="Enabled · {$abletonLink.peers} peer{$abletonLink.peers === 1 ? '' : 's'} · {$abletonLink.tempo.toFixed(1)} BPM{$midiStore.clockInEnabled && $midiStore.clockInRunning ? ' · following MIDI clock input instead' : ''}">
      <span class="clock-status-dot" class:on={$abletonLink.peers > 0}></span>
    </SettingsRow>
    <!-- Beat and phase: tempo alone never showed whether the app followed
         the session's downbeat. -->
    <SettingsRow title="Beat" sub
      hintText="The highlighted beat should march with the music from your other Ableton Link app. Clip launch quantization follows this phase.">
      <AbletonLinkMonitor />
    </SettingsRow>
    <SettingsRow title="Audio Lab output trim" sub forId="link-trim" anchor="link-trim"
      hintText="Audio Lab already plays early by your audio device's latency to land on the session's beats. If its loops still sound late against your other Ableton Link app, raise this; early, lower it (ms).">
      <input id="link-trim" type="number" class="text-input small-input" min="-100" max="100" step="1" value={$abletonLink.offsetMs}
        onchange={(e) => { const el = e.currentTarget; el.value = String(abletonLink.setOffsetMs(Number(el.value))); }} />
    </SettingsRow>
    <SettingsRow title="Calibrate against Live" sub anchor="link-calibrate"
      hintText="Measures the trim instead of setting it by ear. Put a mic near the speakers (or use a loopback input that hears both apps). First let Ghost Arcade click, then start Live's metronome with Ableton Link enabled and measure Live.">
      <div class="calibrate">
        <button class="secondary-btn" disabled={calibrating !== null} onclick={() => measure('ga')}>{calibrating === 'ga' ? 'Measuring…' : gaPass ? '1. Ghost Arcade ✓' : '1. Ghost Arcade'}</button>
        <button class="secondary-btn" disabled={calibrating !== null || $abletonLink.peers < 1} onclick={() => measure('live')}>{calibrating === 'live' ? 'Measuring…' : livePass ? '2. Live ✓' : '2. Live'}</button>
        {#if suggested !== null}
          <button class="secondary-btn" onclick={applyTrim}>Set trim to {suggested} ms</button>
        {/if}
      </div>
      {#if calibrationNote}<p class="calibrate-note">{calibrationNote}</p>{/if}
    </SettingsRow>
    <SettingsRow title="Audio Lab Start/Stop Sync" sub anchor="link-start-stop"
      hintText="Starting your other Ableton Link app starts Audio Lab on the same bar, and stopping it stops Audio Lab. Audio Lab's Play and Stop start and stop the session too.">
      <SettingsToggle ariaLabel="Audio Lab Start/Stop Sync" checked={$abletonLink.startStopSync}
        onchange={(on) => abletonLink.setStartStopSync(on)} />
    </SettingsRow>
    <SettingsRow title="Ableton Link Audio" sub anchor="link-audio"
      hintText={$linkAudio.enabled ? 'Enabled. Audio shared in the Ableton Link session by Live 12.1 and later and other Link Audio apps is heard here with no loopback driver.' : 'Disabled. Audio shared in the Ableton Link session by Live 12.1 and later and other Link Audio apps can be heard here with no loopback driver.'}>
      <SettingsToggle ariaLabel="Ableton Link Audio" checked={$linkAudio.enabled}
        onchange={(on) => (on ? linkAudio.enable() : linkAudio.disable())} />
    </SettingsRow>
    {#if $linkAudio.enabled}
      <SettingsRow title="Channels" sub
        hintText={$linkAudio.channels.length ? 'Listen to one to check it arrives. The meter shows its level. To use one, pick it as the visuals’ audio input or as a band input in Audio Lab.' : 'No channels yet. Share a track’s audio over Link Audio in Live, or in another Link Audio app.'}>
        <div class="link-channels">
          {#each $linkAudio.channels as channel (channel.id)}
            <div class="link-channel">
              <span class="link-channel-name" translate="no">{channelLabel(channel)}</span>
              {#if $linkAudio.listening === channel.id}
                <span class="link-meter"><span style="transform: scaleX({$linkAudio.level})"></span></span>
                <button class="secondary-btn" onclick={() => linkAudio.stopListening()}>Stop</button>
              {:else}
                <button class="secondary-btn" onclick={() => linkAudio.listen(channel.id)}>Listen</button>
              {/if}
            </div>
          {/each}
        </div>
      </SettingsRow>
    {/if}
    <SettingsRow title="Publish Audio Lab" sub anchor="link-audio-publish"
      hintText={$linkAudioPublish.on ? `Enabled · ${publishStatusLabel($linkAudioPublish)}. Audio Lab’s master goes into the session as a channel Live can record or mix.` : 'Disabled. Send Audio Lab’s master into the session as a channel Live can record or mix.'}>
      <SettingsToggle ariaLabel="Publish Audio Lab to Link Audio" checked={$linkAudioPublish.on}
        onchange={(on) => linkAudioPublish.setOn(on)} />
    </SettingsRow>
    {#if $linkAudioPublish.on}
      <SettingsRow title="Channel name" sub forId="link-audio-name" hintText="What Live lists it as.">
        <input id="link-audio-name" type="text" class="text-input" maxlength="64" spellcheck="false" value={$linkAudioPublish.name}
          onchange={(e) => linkAudioPublish.setName(e.currentTarget.value)} />
      </SettingsRow>
    {/if}
    {#if $linkAudio.error}
      <SettingsRow sub hintText="Link Audio: {$linkAudio.error}" />
    {/if}
  {/if}
  {#if $abletonLink.error}
    <SettingsRow sub hintText="Ableton Link unavailable: {$abletonLink.error}" />
  {/if}
</SettingsCard>

<AbletonLanSettings />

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

<style>
  .calibrate { display: flex; gap: 6px; flex-wrap: wrap; }
  .calibrate-note { margin: 6px 0 0; font-size: 11px; color: var(--ga-ink-2, #8a909b); }
  .link-channels { display: flex; flex-direction: column; gap: 4px; min-width: 260px; }
  .link-channel { display: flex; align-items: center; gap: 8px; }
  .link-channel-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .link-meter { width: 80px; height: 6px; background: rgba(255, 255, 255, 0.08); border-radius: 3px; overflow: hidden; }
  .link-meter span { display: block; height: 100%; background: var(--ga-selection-line, #7aa7ff); transform-origin: left center; }
</style>
