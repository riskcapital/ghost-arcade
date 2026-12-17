<script lang="ts">
  /**
   * Ableton Live on another computer (a stage laptop): the bridge listens on
   * the network, and only a script holding this computer's key is heard.
   * Export LAN Remote Script saves the script with the address and key baked
   * in; the musician drops the folder into Live's Remote Scripts.
   */
  import { onDestroy, onMount } from 'svelte';
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import { abletonBridge, type LanBridgeStatus } from '../../../ableton/abletonBridge';
  import { isElectron } from '../../../bridge';

  let lan = $state<LanBridgeStatus | null>(null);
  let host = $state('');
  let note = $state('');
  let timer: ReturnType<typeof setInterval> | null = null;

  async function refresh() {
    lan = await abletonBridge.lanStatus();
    if (lan && !host && lan.addresses[0]) host = lan.addresses[0].address;
  }

  onMount(() => {
    void refresh();
    timer = setInterval(() => void refresh(), 2000);
  });
  onDestroy(() => { if (timer) clearInterval(timer); });

  async function toggle(on: boolean) {
    lan = { ...(lan as LanBridgeStatus), ...(await abletonBridge.setLan(on)) };
    if (on && !$abletonBridge.enabled) await abletonBridge.enable();
  }

  async function newKey() {
    lan = { ...(lan as LanBridgeStatus), ...(await abletonBridge.setLan(true, true)) };
    note = 'New key made. Export the script again for the Live computer.';
  }

  async function exportScript() {
    const r = await abletonBridge.exportLanScript(host);
    if (!r || r.canceled) return;
    note = r.ok ? `Saved. Copy the GhostArcade folder into Live’s Remote Scripts on the other computer and pick Ghost Arcade as a Control Surface. Pairing code ${r.pairingCode}.` : (r.error ?? 'Could not save the script');
  }

  const status = $derived(
    !lan?.enabled ? 'Disabled' : lan.peer ? `Enabled · connected to ${lan.peer}` : 'Enabled · waiting for Live on the other computer',
  );
</script>

{#if isElectron}
  <SettingsCard title="Ableton Live on another computer" anchor="ableton-lan"
    hintText="For a band rig: Live on a stage laptop, Ghost Arcade on this computer. Only a Live script exported from here, holding this computer's key, is heard; everything else from the network is refused.">
    <SettingsRow title="Allow Live on another computer" anchor="ableton-lan-enable" hintText={status}>
      <SettingsToggle ariaLabel="Allow Live on another computer" checked={!!lan?.enabled} onchange={(on) => toggle(on)} />
    </SettingsRow>
    {#if lan?.enabled}
      <SettingsRow title="Pairing code" sub hintText="The exported script carries the same code in its config. A new key stops scripts exported before.">
        <div class="pair">
          <span class="code" translate="no">{lan.pairingCode ?? '—'}</span>
          <button class="secondary-btn" onclick={newKey}>New key</button>
        </div>
      </SettingsRow>
      <SettingsRow title="This computer's address" sub forId="ableton-lan-host" hintText="Where the script on the Live computer sends. Pick the network both computers are on.">
        <select id="ableton-lan-host" bind:value={host}>
          {#each lan.addresses as a (a.address)}<option value={a.address}>{a.address} · {a.name}</option>{/each}
          {#if !lan.addresses.length}<option value="">No network found</option>{/if}
        </select>
      </SettingsRow>
      <SettingsRow title="Export LAN Remote Script" sub hintText="Saves the GhostArcade folder for the Live computer with this address and key.">
        <button class="secondary-btn" disabled={!host} onclick={exportScript}>Export…</button>
      </SettingsRow>
      {#if lan.rejected}
        <SettingsRow sub hintText="Refused {lan.rejected} datagram{lan.rejected === 1 ? '' : 's'} from the network without this computer's key{lan.lastReject ? ` (last: ${lan.lastReject})` : ''}." />
      {/if}
      {#if note}<SettingsRow sub hintText={note} />{/if}
    {/if}
  </SettingsCard>
{/if}

<style>
  .pair { display: flex; align-items: center; gap: 10px; }
  .code { font-family: var(--ga-font-mono, ui-monospace); font-size: 14px; letter-spacing: 0.18em; color: var(--ga-ink-0, #eef0f4); }
</style>
