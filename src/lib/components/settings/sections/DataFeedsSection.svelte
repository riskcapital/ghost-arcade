<script lang="ts">
  /**
   * Data Feeds: a short summary of the live feeds and the way into the Data
   * panel, which has the room the feed list, signals and inspector need.
   */
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import { isElectron } from '../../../bridge';
  import { dataHubLayout, dataHubStatus, openDataHubPanel, startDataHubStore } from '../../../datahub/store';

  // Idempotent; the store keeps listening for the Data panel after this page closes.
  $effect(() => { startDataHubStore(); });

  const live = $derived($dataHubStatus.filter((s) => s.state === 'live').length);
  const replaying = $derived($dataHubStatus.filter((s) => s.state === 'replay' || s.state === 'stale').length);

  function open() {
    window.dispatchEvent(new CustomEvent('close-settings'));
    openDataHubPanel();
  }
</script>

<SettingsCard title="Data feeds" anchor="datahub"
  hintText="Weather, the sun and moon, earthquakes, space weather, your own JSON APIs, WebSocket and MQTT sensors or a watched CSV become smooth 0..1 signals, and shaders read them from dataTex0 and dataTex1. Feeds run in their own process and keep 24 hours of readings, so an outage replays recent data instead of going blank.">
  <SettingsRow title="Feeds" hintText={isElectron ? `${$dataHubStatus.length} feeds · ${live} live${replaying ? ` · ${replaying} replaying` : ''} · ${$dataHubLayout.signals.length} signals` : 'Data feeds run in the desktop app.'}>
    <button class="primary-btn" onclick={open} disabled={!isElectron}>Open Data feeds</button>
  </SettingsRow>
</SettingsCard>
