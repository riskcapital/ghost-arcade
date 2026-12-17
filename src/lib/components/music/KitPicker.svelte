<script lang="ts">
  /**
   * The drum kit the tone engine plays (the set's drums, or a beat clip's
   * own), grouped live kits first. A live kit (acoustic strikes through a
   * room, with parallel crush and a tape send) shows its Room, Crush and
   * Dub echo beside it; they start where the kit has them, and Reset puts
   * them back.
   */
  import { musicStudio } from '../../music/musicStudioStore';
  import { kitById, kitLiveOf, kitMenuGroups } from '../../music/tone/kits';
  import StudioKnob from './StudioKnob.svelte';
  import { kitControlId } from '../../music/studioMidiControls';

  let {
    value,
    onchange,
    emptyLabel = 'Built-in drums',
    label = 'Kit',
  }: { value: string | null | undefined; onchange: (kitId: string | null) => void; emptyLabel?: string; label?: string } = $props();

  const groups = kitMenuGroups();
  const s = $derived($musicStudio);
  const kit = $derived(kitById(value));
  const live = $derived(kit?.live ? kitLiveOf(kit, s.kitLive) : null);
  const moved = $derived(!!kit && !!s.kitLive[kit.id]);
  const percent = (v: number) => `${Math.round(v * 100)}%`;
</script>

<div class="kit-picker">
  <select value={value ?? ''} onchange={(e) => onchange((e.currentTarget as HTMLSelectElement).value || null)} aria-label={label} title={kit?.blurb ?? 'The drum kit these hits play'}>
    <option value="">{emptyLabel}</option>
    {#each groups as g (g.label)}
      <optgroup label={g.label}>{#each g.kits as k (k.id)}<option value={k.id}>{k.name}</option>{/each}</optgroup>
    {/each}
  </select>
  {#if kit && live}
    <div class="live" role="group" aria-label="{kit.name} live sound">
      <StudioKnob label="Room" value={live.room} defaultValue={kitLiveOf(kit, {}).room} size={20} format={percent} title="How much of the kit's room you hear" midiPath="studio:{kitControlId(kit.id, 'room')}" onchange={(v) => musicStudio.setKitLive(kit.id, { room: v })} />
      <StudioKnob label="Crush" value={live.crush} defaultValue={kitLiveOf(kit, {}).crush} size={20} format={percent} title="Parallel compression: a squashed room under the dry hits" midiPath="studio:{kitControlId(kit.id, 'crush')}" onchange={(v) => musicStudio.setKitLive(kit.id, { crush: v })} />
      <StudioKnob label="Dub echo" value={live.echo} defaultValue={kitLiveOf(kit, {}).echo} size={20} format={percent} title="The tape send on toms and rims: every tom, accented rims in a pattern, and rims you play" midiPath="studio:{kitControlId(kit.id, 'echo')}" onchange={(v) => musicStudio.setKitLive(kit.id, { echo: v })} />
      {#if moved}<button class="studio-btn reset" onclick={() => musicStudio.setKitLive(kit.id, null)} title="Put the kit's own room, crush and echo back">Reset</button>{/if}
    </div>
  {/if}
</div>

<style>
  .kit-picker { display: flex; align-items: center; gap: 8px; min-width: 0; }
  select { min-width: 0; max-width: 150px; }
  .live { display: flex; align-items: flex-end; gap: 8px; }
  .reset { height: 22px; }
</style>
