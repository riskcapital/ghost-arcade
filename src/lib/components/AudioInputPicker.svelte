<script lang="ts">
  /**
   * AudioInputPicker — single source of truth for "which audio source is
   * driving the analyzer." Used in mapping mode, VJ mode, and Performer
   * mode so users see the same UI regardless of where they are.
   *
   * Composed of three buttons (laid out left-to-right):
   *   1. Mic toggle (large) — turns mic capture on/off
   *   2. Chevron — opens device-picker dropdown so the user can choose
   *      a specific input (BlackHole / Loopback for DAW routing, etc.)
   *   3. System audio toggle — captures system loopback (WASAPI on Windows,
   *      ScreenCaptureKit on macOS 13+)
   *
   * All three read/write through the shared `audioStore` so toggling in one
   * mode is immediately reflected in every other mode.
   */
  import { audioStore, audioInputDevices, audioInputType, audioPreferredInputDeviceId, audioLinkAudioChannel } from '../stores/audio';
  import { linkAudio } from '../sync/linkAudio';
  import { channelLabel } from '../sync/linkAudioCore';
  import { onsetSource, onsetSourceFromKey, onsetSourceKey, setOnsetSource } from '../audio/stemOnsetRuntime';
  import { musicStudio } from '../music/musicStudioStore';
  import { liveInputLabel } from '../music/mixer';
  import { isMac } from '../bridge';
  import AudioWaveformIndicator from './AudioWaveformIndicator.svelte';

  /** Show the inline oscilloscope. Off where an AudioMeterPanel is mounted
   *  alongside — that panel hosts the scope as its tweaks trigger, so
   *  drawing a second one just costs header width. */
  export let showWaveform: boolean = true;

  /** Open the device list above the button rather than below — for hosts
   *  pinned to the bottom of the window (the VJ deck dock). Falls back to
   *  whichever side has room. */
  export let openUp: boolean = false;

  // Internal popover state. Closes on outside click via window listener.
  let showMicPicker = false;
  let pickerEl: HTMLDivElement | null = null;

  /**
   * Svelte action for the popover. After it mounts, measures the rect and
   * flips the anchor side if the popover would overflow the viewport.
   * Default anchor is `right: 0` (popover grows left from the chevron).
   * If that puts the left edge < 8px, switch to `left: 0` so it grows right.
   * Also clamps to viewport if both sides would overflow.
   */
  function clampToViewport(node: HTMLDivElement) {
    const adjust = () => {
      // Reset before measuring so we always start from a known baseline.
      node.style.left = '';
      node.style.right = '0';
      node.style.top = '';
      node.style.bottom = '';
      const margin = 8;

      // Vertical side first: a list opened from the bottom dock has to rise.
      const anchor = node.parentElement?.getBoundingClientRect();
      const h = node.getBoundingClientRect().height;
      const viewH = window.innerHeight || document.documentElement.clientHeight || 0;
      const roomAbove = anchor ? anchor.top - margin : 0;
      const roomBelow = anchor && viewH ? viewH - anchor.bottom - margin : Infinity;
      const flipUp = openUp ? roomAbove >= h : roomBelow < h && roomAbove >= h;
      if (flipUp) {
        node.style.top = 'auto';
        node.style.bottom = 'calc(100% + 4px)';
      }

      const rect = node.getBoundingClientRect();
      if (rect.left < margin) {
        // Right-anchor would overflow left edge → flip to left-anchor.
        node.style.right = '';
        node.style.left = '0';
        const after = node.getBoundingClientRect();
        if (after.right > window.innerWidth - margin) {
          // Both sides overflow → pin to right edge of viewport explicitly.
          const offset = window.innerWidth - margin - after.right;
          node.style.transform = `translateX(${offset}px)`;
        }
      }
    };
    adjust();
    requestAnimationFrame(adjust);
    window.addEventListener('resize', adjust);
    return {
      destroy() {
        window.removeEventListener('resize', adjust);
      },
    };
  }

  async function activateMicInput() {
    if ($audioInputType === 'microphone') {
      await audioStore.stop();
    } else {
      await audioStore.stop();
      await audioStore.startMicrophone();
    }
  }

  async function activateSystemAudio() {
    if ($audioInputType === 'system') {
      await audioStore.stop();
    } else {
      await audioStore.stop();
      await audioStore.startSystemAudio();
    }
  }

  async function toggleMicPicker() {
    showMicPicker = !showMicPicker;
    if (showMicPicker) {
      // Re-enumerate every open — devices come and go (USB mics, BlackHole
      // installs, etc.) and the user expects fresh data each time.
      await audioStore.refreshInputDevices();
    }
  }

  /** A Link Audio channel from the Ableton Link session drives the visuals. */
  async function pickLinkChannel(channelId: string) {
    showMicPicker = false;
    await audioStore.startLinkAudio(channelId);
  }

  async function pickMicDevice(deviceId: string | null) {
    showMicPicker = false;
    await audioStore.setPreferredInputDevice(deviceId);
    if ($audioInputType !== 'microphone') {
      await audioStore.stop();
      await audioStore.startMicrophone();
    }
  }

  function handleWindowClick(e: MouseEvent) {
    if (!showMicPicker) return;
    const target = e.target as Node;
    if (pickerEl && !pickerEl.contains(target)) {
      showMicPicker = false;
    }
  }
</script>

<svelte:window onclick={handleWindowClick} />

<div data-help-page="midi-audio" class="audio-input-picker" bind:this={pickerEl}>
  <!-- Mic button + device-picker chevron, grouped as one visual unit -->
  <div class="aip-mic-group">
    <button
      class="aip-btn aip-mic-main"
      class:active={$audioInputType === 'microphone' || $audioInputType === 'linkAudio'}
      onclick={activateMicInput}
      title={$audioInputType === 'linkAudio' ? 'Listening to Link Audio. Click for the mic instead' : $audioInputType === 'microphone' ? 'Disable Mic' : 'Enable Mic Input (right side = pick device)'}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" y1="19" x2="12" y2="23"/>
        <line x1="8" y1="23" x2="16" y2="23"/>
      </svg>
      {#if $audioInputType === 'microphone' || $audioInputType === 'linkAudio'}
        <span class="aip-active-dot"></span>
      {/if}
    </button>
    <button
      class="aip-btn aip-mic-chevron"
      class:active={showMicPicker}
      onclick={toggleMicPicker}
      title="Select audio input device (e.g. BlackHole for DAW routing)"
    >
      <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="6 9 12 15 18 9"/>
      </svg>
    </button>

    {#if showMicPicker}
      <div class="aip-popover" use:clampToViewport>
        <div class="aip-popover-label">Audio Input</div>
        <button
          class="aip-popover-item"
          class:selected={$audioInputType !== 'linkAudio' && $audioPreferredInputDeviceId === null}
          onclick={() => pickMicDevice(null)}
        >
          System Default
        </button>
        {#each $audioInputDevices as dev (dev.deviceId)}
          <button
            class="aip-popover-item"
            class:selected={$audioInputType !== 'linkAudio' && $audioPreferredInputDeviceId === dev.deviceId}
            onclick={() => pickMicDevice(dev.deviceId)}
          >
            {dev.label}
          </button>
        {/each}
        {#if $audioInputDevices.length === 0}
          <div class="aip-popover-empty">No input devices found</div>
        {/if}
        {#if $linkAudio.enabled}
          <div class="aip-popover-label">Ableton Link Audio</div>
          {#each $linkAudio.channels as channel (channel.id)}
            <button
              class="aip-popover-item"
              class:selected={$audioInputType === 'linkAudio' && $audioLinkAudioChannel === channel.id}
              onclick={() => pickLinkChannel(channel.id)}
              translate="no"
            >
              {channelLabel(channel)}
            </button>
          {/each}
          {#if $linkAudio.channels.length === 0}
            <div class="aip-popover-empty">No channels shared in the session yet</div>
          {/if}
        {/if}
        <div class="aip-popover-label">Stem onsets hear</div>
        <select class="aip-onset" aria-label="What the stem onsets hear" title="Kick, snare and hat hits and the bass and vocal levels any parameter can follow, from this sound"
          value={onsetSourceKey($onsetSource)} onchange={(e) => setOnsetSource(onsetSourceFromKey(e.currentTarget.value))}>
          <option value="input">This audio input</option>
          <option value="master">Audio Lab’s mix</option>
          {#each $musicStudio.liveInputs as input, i (i)}<option value="band:{i}">Band input · {liveInputLabel(input, i)}</option>{/each}
          {#if $linkAudio.enabled}{#each $linkAudio.channels as channel (channel.id)}<option value="link:{channel.id}" translate="no">{channelLabel(channel)}</option>{/each}{/if}
        </select>
        <div class="aip-popover-hint">
          {#if $linkAudio.enabled}Live 12.1 and later: share a track over Link Audio and pick it above, no virtual device needed.{:else}Route DAW → virtual device (BlackHole / Loopback) → pick it here. Live 12.1 and later: turn on Link Audio in Settings instead.{/if}
        </div>
      </div>
    {/if}
  </div>

  <!-- System audio toggle — captures the system audio mix:
         · Windows: WASAPI loopback (any source)
         · macOS:   Chromium's getDisplayMedia. The user MUST pick
                    "Entire Screen" in the OS picker AND toggle the
                    "Share audio" / speaker checkbox before clicking
                    Share. Picking a Window returns silent video and
                    we surface a "No audio track" error. There is no
                    per-app capture on macOS via this API. -->
  {#if showWaveform}
    <AudioWaveformIndicator />
  {/if}

  <button
    class="aip-btn"
    class:active={$audioInputType === 'system'}
    onclick={activateSystemAudio}
    title={$audioInputType === 'system'
      ? 'Disable System Audio'
      : (isMac
        ? 'Capture System Audio — pick "Entire Screen" and toggle "Share audio" in the picker'
        : 'Enable System Audio')}
  >
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
    </svg>
    {#if $audioInputType === 'system'}
      <span class="aip-active-dot"></span>
    {/if}
  </button>
</div>

<style>
  .audio-input-picker {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .aip-btn {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--ga-bar-control-h, 30px);
    height: var(--ga-bar-control-h, 30px);
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #9aa0ac);
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    transition: all 0.15s;
  }

  .aip-btn:hover {
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .aip-btn.active {
    background: rgba(70, 209, 138, 0.08);
    border-color: rgba(70, 209, 138, 0.28);
    color: var(--ga-green, #46d18a);
    box-shadow: none;
  }

  .aip-btn.active:hover {
    background: rgba(70, 209, 138, 0.12);
    color: var(--ga-green, #46d18a);
  }

  .aip-active-dot {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--ga-green, #46d18a);
    box-shadow: 0 0 6px rgba(70, 209, 138, 0.6);
    animation: aip-pulse 1.5s infinite;
  }

  @keyframes aip-pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50%      { opacity: 0.5; transform: scale(0.85); }
  }

  /* Mic main + chevron grouped as one visual unit */
  .aip-mic-group {
    position: relative;
    display: inline-flex;
    align-items: stretch;
  }
  .aip-mic-main {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
    border-right: none;
  }
  .aip-mic-chevron {
    width: 16px;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
    padding: 0;
    color: var(--ga-ink-2, #5e6571);
  }
  .aip-mic-chevron:hover {
    color: var(--ga-ink-0, #eef0f4);
  }

  .aip-popover {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    min-width: 220px;
    max-width: 320px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 7px);
    padding: 6px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
    z-index: 1000;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .aip-popover-label {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-ink-2, #5e6571);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    padding: 4px 8px 2px;
  }
  .aip-popover-item {
    text-align: left;
    font-size: var(--ga-text-body, 13px);
    color: var(--ga-ink-1, #9aa0ac);
    background: transparent;
    border: 1px solid transparent;
    padding: 6px 8px;
    border-radius: 4px;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .aip-popover-item:hover {
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
    color: var(--ga-ink-0, #eef0f4);
  }
  .aip-popover-item.selected {
    background: rgba(70, 209, 138, 0.10);
    border-color: rgba(70, 209, 138, 0.28);
    color: var(--ga-green, #46d18a);
  }
  .aip-popover-empty {
    padding: 8px;
    font-size: 14px;
    color: var(--ga-ink-2, #5e6571);
    font-style: italic;
  }
  .aip-onset { margin: 2px 8px 4px; min-width: 0; }
  .aip-popover-hint {
    white-space: normal;
    margin-top: 4px;
    padding: 6px 8px;
    border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    font-size: 13px;
    color: var(--ga-ink-2, #5e6571);
    line-height: 1.4;
  }
</style>
