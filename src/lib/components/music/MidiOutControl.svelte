<script lang="ts">
  /**
   * MIDI out: play Ableton Live's instruments (or any MIDI synth) from Audio
   * Lab's keyboard. A button in the Audio Lab bar opens a small panel: the
   * output, the channel, whether Audio Lab's own sound plays too and, with
   * the Live script connected, the Live track to play.
   */
  import { onDestroy } from 'svelte';
  import {
    midiNoteOut,
    midiOutActive,
    midiOutPorts,
    setMidiNoteOut,
    VIRTUAL_PORT_NAME,
  } from '../../music/midiNoteOut';
  import { abletonBridge, LIVE_KEYS_PROTOCOL } from '../../ableton/abletonBridge';
  import { midiBackendInfo, setNativeMidiSetting } from '../../midi/midiAccess';

  let open = $state(false);
  /** The panel is fixed to the window: the bar scrolls sideways and would cut it off. */
  let at = $state('');
  function toggle(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - r.right);
    // Under the button, or above it when the bar is near the bottom (the tray).
    at = r.bottom + 330 > window.innerHeight
      ? `bottom: ${window.innerHeight - r.top + 6}px; right: ${right}px;`
      : `top: ${r.bottom + 6}px; right: ${right}px;`;
    open = !open;
  }
  let root: HTMLDivElement | undefined = $state();
  let trackNote = $state('');
  /** The track Audio Lab armed, so picking another disarms it. */
  let armedIndex = -2;

  const s = $derived($midiNoteOut);
  const live = $derived($abletonBridge);
  const midiTracks = $derived(live.tracks.map((t, i) => ({ name: t.name, index: i, midi: t.midi })).filter((t) => t.midi && t.name));
  const portLabel = (name: string, virtual?: boolean) => (virtual || name === VIRTUAL_PORT_NAME ? `${name} (this app's port)` : name);
  const sendingTo = $derived($midiOutActive);
  const hasVirtual = $derived($midiOutPorts.some((p) => p.virtual || p.name === VIRTUAL_PORT_NAME));

  function onDocDown(e: PointerEvent) {
    if (open && root && !root.contains(e.target as Node)) open = false;
  }
  function onKey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') open = false;
  }
  $effect(() => {
    if (!open) return;
    document.addEventListener('pointerdown', onDocDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDocDown, true);
      window.removeEventListener('keydown', onKey);
    };
  });

  async function pickTrack(name: string) {
    setMidiNoteOut({ liveTrack: name, ...(name ? { enabled: true } : {}) });
    trackNote = '';
    if (!name) return;
    const track = midiTracks.find((t) => t.name === name);
    if (!track) return;
    // Wait a moment for the output to be chosen once sending switched on.
    await Promise.resolve();
    const port = $midiOutActive || VIRTUAL_PORT_NAME;
    const result = await abletonBridge.playTrack(track.index, port, armedIndex, armedIndex >= 0);
    if (result.needsUpdate) {
      trackNote = 'Update the Ghost Arcade script in Live (Ableton panel) to pick a track from here.';
      return;
    }
    if (result.armed) armedIndex = track.index;
    trackNote = result.error
      ? `Live: ${result.error}`
      : result.input
        ? `Armed, listening to ${result.input}.`
        : `Armed. In Live, set its MIDI From to "${port}".`;
  }

  onDestroy(() => {
    document.removeEventListener('pointerdown', onDocDown, true);
  });
</script>

<div class="midi-out" bind:this={root}>
  <button class="text-btn" class:on={s.enabled && !!sendingTo} aria-pressed={s.enabled} aria-expanded={open} onclick={toggle}
    title={s.enabled && sendingTo ? `Playing ${sendingTo} on channel ${s.channel}` : 'Play Ableton Live instruments (or any MIDI synth) from the keyboard'}>
    {#if s.enabled && sendingTo}<span class="led" aria-hidden="true"></span>{/if}Play in Live
  </button>
  {#if open}
    <div class="pop" role="dialog" aria-label="Play in Live" style={at}>
      <label class="row check">
        <input type="checkbox" checked={s.enabled} onchange={() => setMidiNoteOut({ enabled: !s.enabled })} />
        Send the keyboard's notes out
      </label>
      <div class="row">
        <span class="lab">Output</span>
        <select value={s.output} onchange={(e) => setMidiNoteOut({ output: (e.target as HTMLSelectElement).value })} aria-label="MIDI output">
          <option value="">{$midiOutPorts.length ? (s.output || !sendingTo ? 'Automatic' : `Automatic (${sendingTo})`) : 'No MIDI output'}</option>
          {#each $midiOutPorts as port (port.id)}<option value={port.name}>{portLabel(port.name, port.virtual)}</option>{/each}
        </select>
      </div>
      <div class="row">
        <span class="lab">Channel</span>
        <select value={s.channel} onchange={(e) => setMidiNoteOut({ channel: +(e.target as HTMLSelectElement).value })} aria-label="MIDI channel">
          {#each Array.from({ length: 16 }, (_, i) => i + 1) as ch}<option value={ch}>{ch}</option>{/each}
        </select>
      </div>
      <label class="row check" title="Off: only Live plays the notes. On: Audio Lab plays them too.">
        <input type="checkbox" checked={s.soundToo} onchange={() => setMidiNoteOut({ soundToo: !s.soundToo })} />
        Audio Lab's sound too
      </label>

      {#if !hasVirtual && $midiBackendInfo.nativeAvailable && !$midiBackendInfo.setting}
        <p class="hint">
          For a "Ghost Arcade" port Live can listen to, turn on Native MIDI (takes effect after a restart).
          <button class="link" onclick={() => setNativeMidiSetting(true)}>Turn on</button>
        </p>
      {:else if !$midiOutPorts.length}
        <p class="hint">No MIDI output yet. On a Mac, turn on the IAC Driver in Audio MIDI Setup.</p>
      {/if}

      <div class="sep"></div>
      {#if live.connected && live.protocol >= LIVE_KEYS_PROTOCOL}
        <div class="row">
          <span class="lab">Live track</span>
          <select value={s.liveTrack} onchange={(e) => void pickTrack((e.target as HTMLSelectElement).value)} aria-label="Live track to play">
            <option value="">{midiTracks.length ? 'Choose a MIDI track' : 'No MIDI track in the set'}</option>
            {#each midiTracks as t (t.index)}<option value={t.name}>{t.name}</option>{/each}
          </select>
        </div>
        <p class="hint">{trackNote || 'Picking a track arms it and sets it to listen to this output.'}</p>
      {:else if live.connected}
        <p class="hint">Update the Ghost Arcade script in Live (Ableton panel) to pick a track from here.</p>
      {:else}
        <p class="hint">In Live: on a MIDI track with an instrument, set MIDI From to "{sendingTo || VIRTUAL_PORT_NAME}" and arm it.</p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .midi-out { position: relative; display: inline-flex; }
  .text-btn.on { border-color: var(--studio-accent); color: var(--studio-ink); }
  .led { width: 6px; height: 6px; border-radius: 50%; background: var(--studio-accent); }
  .pop {
    position: fixed; z-index: 1000; width: 280px; white-space: normal;
    padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;
    background: var(--studio-panel); border: 1px solid var(--studio-edge); border-radius: 8px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5); font-size: var(--ga-text-body, 13px); color: var(--studio-ink);
  }
  .row { display: flex; align-items: center; gap: 8px; }
  .row .lab { width: 68px; flex: none; color: var(--studio-muted); }
  .row select { flex: 1; min-width: 0; height: 26px; }
  .check { cursor: pointer; }
  .sep { height: 1px; background: var(--studio-edge-soft); margin: 2px 0; }
  .hint { margin: 0; color: var(--studio-ink-1); font-size: 12px; line-height: 1.4; }
  .link { background: none; border: 0; padding: 0; color: var(--studio-accent); cursor: pointer; font: inherit; text-decoration: underline; }
</style>
