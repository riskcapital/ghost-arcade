<script lang="ts">
  /**
   * The Automation group in the header column: its section header (folded by
   * default) and, open, one label per lane. Folded or open, each lane's name
   * opens its editor in one click (Show, Keyframes, Sequencer), the way the
   * status-bar pills did.
   */
  import RowSectionHeader from './RowSectionHeader.svelte';
  import TimelineIcon, { type TimelineIconName } from './TimelineIcon.svelte';
  import { AUTOMATION_LANE_HEIGHT, AUTOMATION_LANES, automationOpen, openAutomationEditor, setAutomationOpen, type AutomationLane } from './automationLanes';

  interface Props {
    summary: string;
    count: number;
  }
  let { summary, count }: Props = $props();

  const ICONS: Record<AutomationLane, TimelineIconName> = { show: 'preset', keyframes: 'line-add', sequencer: 'pads', lyrics: 'phrases' };
  const TITLES: Record<AutomationLane, string> = {
    show: 'Show: presets along a timeline with music and transitions. Click to open the Show',
    keyframes: 'Keyframes (⌘K): parameter keys on their own loop. Click to open the Keyframes tray',
    sequencer: 'Sequencer (⌘B): step patterns of layers. Click to open the Sequencer',
    lyrics: 'Lyrics: the lines on Text rows. Drop a .lrc or .srt on a Text row, or use Find lyrics in the Text panel',
  };
  const open = $derived($automationOpen);
</script>

<RowSectionHeader id="automation" title="Automation" icon="sliders" {count} folded={!open} ontoggle={() => setAutomationOpen(!open)}
  summary={summary} help="Automation: Show presets, Keyframes, the Sequencer and Lyrics, one lane each. Folded, its names still open each editor.">
  {#snippet actions()}
    {#if !open}
      {#each AUTOMATION_LANES.filter((l) => l.id !== 'lyrics') as lane (lane.id)}
        <button class="rsh-act" onclick={() => openAutomationEditor(lane.id)} title={TITLES[lane.id]} data-automation-open={lane.id}>{lane.label}</button>
      {/each}
    {/if}
  {/snippet}
</RowSectionHeader>
{#if open}
  {#each AUTOMATION_LANES as lane (lane.id)}
    <div class="al-label" style:height="{AUTOMATION_LANE_HEIGHT}px" data-automation-label={lane.id}>
      <span class="al-stripe {lane.id}" aria-hidden="true"></span>
      <span class="al-icon"><TimelineIcon name={ICONS[lane.id]} size={14} /></span>
      <span class="al-name" title={TITLES[lane.id]}>{lane.label}</span>
      {#if lane.id !== 'lyrics'}
        <button class="al-open" onclick={() => openAutomationEditor(lane.id)} title={TITLES[lane.id]} aria-label="Open {lane.label}" data-automation-edit={lane.id}><TimelineIcon name="expand" size={12} /></button>
      {/if}
    </div>
  {/each}
{/if}

<style>
  .al-label {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 4px 0 12px;
    box-sizing: border-box;
    border-bottom: 1px solid var(--ga-line, rgba(245, 236, 222, 0.07));
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-body, 12px);
    min-width: 0;
  }
  .al-stripe { position: absolute; left: 0; top: 0; bottom: 0; width: 3px; }
  .al-stripe.show { background: var(--ga-coral, #ff6f5e); }
  .al-stripe.keyframes { background: #8c78ff; }
  .al-stripe.sequencer { background: #3fbf8f; }
  .al-stripe.lyrics { background: #d8b45a; }
  .al-icon { display: inline-flex; color: var(--ga-ink-2, #89857e); }
  .al-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 auto; }
  .al-open {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 20px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--ga-ink-2, #89857e);
    cursor: pointer;
  }
  .al-open:hover { background: var(--ga-raise, #26221c); color: var(--ga-ink, #f5ecde); }
</style>
