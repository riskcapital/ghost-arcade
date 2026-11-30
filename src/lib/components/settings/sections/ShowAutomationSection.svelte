<script lang="ts">
  /**
   * Two kinds of unattended running, side by side so their scopes are clear:
   * the project's show schedule (saved with the project) and installation
   * mode (this computer: start at boot, playlist, watchdog, power schedule).
   */
  import SettingsSegmented from '../SettingsSegmented.svelte';
  import ScheduleSettings from '../../show/ScheduleSettings.svelte';
  import InstallSettings from '../../install/InstallSettings.svelte';
  import type { AutomationTab } from '../sections';

  let { tab = $bindable('schedule') }: { tab?: AutomationTab } = $props();

  const tabs: { value: AutomationTab; label: string; title: string }[] = [
    { value: 'schedule', label: 'Project schedule', title: 'Show times for this project. Saved with the project.' },
    { value: 'install', label: 'Installation mode', title: 'Run this computer unattended. Kept on this computer.' },
  ];
</script>

<div class="gs-hub-tabs">
  <SettingsSegmented tabs ariaLabel="Show automation" options={tabs} value={tab} onchange={(v) => (tab = v)} />
</div>

{#if tab === 'schedule'}
  <div class="gs-hub-intro" data-setting="schedule">
    <p class="settings-hint">
      Daily or weekly show times with date exceptions. At each start the scheduler fires a cue, at each stop it stops the cue
      list, and it can power the projectors. Saved with the project.
    </p>
  </div>
  <div class="show-settings"><ScheduleSettings /></div>
{:else}
  <div class="gs-hub-intro" data-setting="install">
    <p class="settings-hint">
      Run an installation with nobody at the computer: start with it, open a project, put the outputs on their displays, play
      on a daily schedule, and restart whatever stops. These settings belong to this computer, not the project.
    </p>
  </div>
  <div class="show-settings"><InstallSettings /></div>
{/if}
