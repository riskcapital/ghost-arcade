<script lang="ts">
  /**
   * The left panel while the iPad edits the desktop's mapping: the desktop's layers, as the desktop
   * draws them (first drawn first). Tap a row to pick it here and on the desktop; the eye shows or
   * hides it on the desktop.
   */
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import { desktopLink as link } from '../../../mobile/studio/pro/desktopLink.svelte';
  import type { DesktopWarpLayer } from '../../../mobile/studio/pro/desktopWarp';

  const detail = (l: DesktopWarpLayer) =>
    [l.mode === 'mesh' && l.mesh ? `Mesh ${l.mesh.cols} × ${l.mesh.rows}${l.mesh.bezier ? ', curved' : ''}` : 'Corners', l.mask?.enabled && l.mask.shapes.length ? 'mask' : '', l.opacity < 1 ? `${Math.round(l.opacity * 100)}%` : '']
      .filter(Boolean).join(' · ');
  function toggle(l: DesktopWarpLayer) {
    link.pushUndo(l);
    link.setParam(l.id, 'visible', !l.visible);
  }
</script>

<Section title="Desktop layers" icon="link" tone="map" class="pro-box pro-desk-layers" subtitle={String(link.warp.length)}
  info="The layers of the desktop you are linked to. Tap one to edit it on the picture; the desktop picks it too. The eye shows or hides it on the desktop's output.">
  <p style="display: flex; align-items: center; gap: 6px; margin: 0 0 6px; font-size: 12px; color: var(--ga-ink-1);"><i aria-hidden="true" style="width: 8px; height: 8px; border-radius: 50%; background: {link.state === 'linked' ? '#46d18a' : '#e0a040'};"></i>{link.state === 'linked' ? `On ${link.host}` : `Reconnecting to ${link.host}…`}</p>
  {#if !link.warp.length}<p class="ga-note">Waiting for the desktop's layers…</p>{/if}
  <div class="pro-list" role="list">
    {#each link.warp as l, i (l.id)}
      <div role="listitem">
        <div class="pro-row" class:selected={l.id === link.selected} class:off={!l.visible}>
          <button class="pick" aria-pressed={l.id === link.selected} aria-label={`${i + 1}, ${l.name}, ${detail(l)}`} onclick={() => link.selectLayer(l.id)}>
            <span class="text"><strong><em>{i + 1}</em>{l.name}</strong><small>{detail(l)}</small></span>
          </button>
          <button class="pro-icon eye" class:dim={!l.visible} aria-pressed={l.visible} aria-label={`${l.visible ? 'Hide' : 'Show'} ${l.name} on the desktop`} onclick={() => toggle(l)}><Icon name="eye" size={17} /></button>
        </div>
      </div>
    {/each}
  </div>
</Section>

