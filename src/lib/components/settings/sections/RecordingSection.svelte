<script lang="ts">
  /**
   * The desktop app records on the render core: the format, sound, the sound
   * bitrate and whether to ask where each take goes. The browser recorder's
   * format menu only shows where that recorder runs.
   */
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import { invoke, isElectron } from '$lib/bridge';
  import { NATIVE_ENGINE_ONLY, settings, getSupportedFormats, type RecordingSettings } from '../../../stores/settings';
  import { mergeRecordingCodecAvailability, recordingCodecOption, type RecordingCodecId, type RecordingCodecOption } from '../../../recording/recordingSources';

  /** The render core records; the browser MediaRecorder does not run. */
  const nativeRecording = NATIVE_ENGINE_ONLY && isElectron;

  // Codecs the bundled FFmpeg can encode here (H.264 always).
  let nativeRecordingCodecs = $state<RecordingCodecOption[]>(mergeRecordingCodecAvailability(null));
  if (nativeRecording) {
    void invoke<{ codecs?: Array<{ id: string; available?: boolean; reason?: string }> }>('native_recording_codecs')
      .then((result) => { nativeRecordingCodecs = mergeRecordingCodecAvailability(result?.codecs ?? null); })
      .catch(() => {});
  }

  const codec = $derived(recordingCodecOption($settings.recording.nativeCodec));
  /** MOV takes keep uncompressed sound, so the bitrate only means something for MP4. */
  const compressedAudio = $derived(!nativeRecording || codec.extension === 'mp4');

  const formats = getSupportedFormats();
  const audioBitrates = [
    { value: 128000, label: '128 kbps' },
    { value: 192000, label: '192 kbps' },
    { value: 256000, label: '256 kbps' },
    { value: 320000, label: '320 kbps' },
  ];
  const captureBitrates = [
    { value: 2500000, label: '2.5 Mbps (small files)' },
    { value: 5000000, label: '5 Mbps (balanced)' },
    { value: 8000000, label: '8 Mbps (high quality)' },
    { value: 12000000, label: '12 Mbps (best quality)' },
  ];

  function setRecording(patch: Partial<RecordingSettings>) {
    settings.update((s) => ({ ...s, recording: { ...s.recording, ...patch } }));
  }

  function handleIncludeAudioChange(checked: boolean) {
    settings.setIncludeAudio(checked);
  }
</script>

<SettingsCard title="Recording" anchor="recording">
  {#if nativeRecording}
    <SettingsRow title="Recording format" forId="recording-format" anchor="recording-format"
      hintText="The file the REC button writes. ProRes 4444 and HAP Alpha keep transparency when recording a layer or the composition. Pick the source from the arrow beside REC.">
      <select id="recording-format" value={codec.id}
        onchange={(e) => settings.setNativeRecordingCodec(e.currentTarget.value as RecordingCodecId)}>
        {#each nativeRecordingCodecs as option}
          <option value={option.id} disabled={!option.available}>{option.label}{option.available ? '' : ' (unavailable)'}</option>
        {/each}
      </select>
    </SettingsRow>
  {:else}
    <SettingsRow title="Video format" forId="recording-browser-format" anchor="recording-format" hintText="The format for screen recordings.">
      <select id="recording-browser-format" value={$settings.recording.format}
        onchange={(e) => settings.setRecordingFormat(e.currentTarget.value as RecordingSettings['format'])}>
        {#each formats as format}
          <option value={format.id} disabled={!format.supported}>{format.label}{format.supported ? '' : ' (not supported)'}</option>
        {/each}
      </select>
    </SettingsRow>
  {/if}

  <SettingsRow title="Include audio" anchor="include-audio"
    hintText="Record sound with the video: playing clips, mic and system audio. Turn off for a silent video file.">
    <SettingsToggle ariaLabel="Include audio in recordings" checked={$settings.recording.includeAudio !== false} onchange={handleIncludeAudioChange} />
  </SettingsRow>

  {#if $settings.recording.includeAudio !== false}
    <SettingsRow title="Audio bitrate" sub forId="audio-bitrate" anchor="audio-bitrate"
      hintText={compressedAudio ? 'Sound quality in MP4 recordings. Higher sounds better and makes larger files.' : 'MOV recordings keep uncompressed sound, so this applies to MP4 only.'}>
      <select id="audio-bitrate" value={String($settings.recording.audioBitrate || 128000)} disabled={!compressedAudio}
        onchange={(e) => setRecording({ audioBitrate: Number(e.currentTarget.value) })}>
        {#each audioBitrates as option}
          <option value={String(option.value)}>{option.label}</option>
        {/each}
      </select>
    </SettingsRow>
  {/if}

  <SettingsRow title="Ask where to save" anchor="auto-download"
    hintText={nativeRecording
      ? 'When a recording stops, ask where to save a copy. It is in the media library either way.'
      : 'Save each recording as a file when it stops.'}>
    <SettingsToggle ariaLabel="Ask where to save recordings" checked={$settings.recording.autoDownload} onchange={(v) => settings.setAutoDownload(v)} />
  </SettingsRow>
</SettingsCard>

<SettingsCard title="Captures" anchor="captures">
  <SettingsRow title="Capture quality" forId="capture-bitrate" anchor="capture-quality"
    hintText="Bitrate for clips recorded from a camera or capture source in the media tray. Higher looks better and makes larger files.">
    <select id="capture-bitrate" value={String($settings.recording.videoBitrate)}
      onchange={(e) => settings.setVideoBitrate(parseInt(e.currentTarget.value))}>
      {#each captureBitrates as option}
        <option value={String(option.value)}>{option.label}</option>
      {/each}
    </select>
  </SettingsRow>
  <SettingsRow title="Screenshot folder" anchor="save-location">
    {#snippet hint()}
      {#if $settings.recording.saveDirectoryHandle}
        Screenshots save to <strong translate="no">{$settings.recording.saveDirectoryName}</strong>.
      {:else}
        Screenshots go to your Downloads folder. A chosen folder holds until the app closes.
      {/if}
    {/snippet}
    <div class="button-group">
      {#if $settings.recording.saveDirectoryHandle}
        <button class="text-btn" onclick={() => settings.clearSaveDirectory()}>Reset</button>
      {/if}
      <button class="secondary-btn" onclick={() => void settings.pickSaveDirectory()}>Choose folder…</button>
    </div>
  </SettingsRow>
</SettingsCard>
