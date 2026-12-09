<script lang="ts">
  /**
   * A context menu at the pointer: right-click or two-finger click with a trackpad or mouse, touch
   * and hold with a finger. Arrow keys move through the items, Escape or a press anywhere else
   * closes it.
   */
  import { onMount, tick } from 'svelte';
  import Icon from '../StudioIcon.svelte';
  import MapIcon from '../mapping/MapIcon.svelte';
  import type { MenuItem } from '../../../mobile/studio/pro/proMenus';

  let { x, y, title = '', items, onpick, onclose }: { x: number; y: number; title?: string; items: MenuItem[]; onpick: (id: string) => void; onclose: () => void } = $props();
  const MAP_ICONS = new Set(['duplicate', 'up', 'down']);
  let menu: HTMLDivElement;
  let place = $state({ left: 0, top: 0 });

  onMount(() => {
    const r = menu.getBoundingClientRect();
    place = { left: Math.max(8, Math.min(x, innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, innerHeight - r.height - 8)) };
    void tick().then(() => menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true }));
    const away = (e: PointerEvent) => { if (!menu.contains(e.target as Node)) onclose(); };
    const gone = () => onclose();
    // Wait for the press that opened the menu to finish before listening for one elsewhere.
    const timer = setTimeout(() => window.addEventListener('pointerdown', away, true), 0);
    window.addEventListener('resize', gone);
    return () => { clearTimeout(timer); window.removeEventListener('pointerdown', away, true); window.removeEventListener('resize', gone); };
  });
  function key(e: KeyboardEvent) {
    if (!menu) return; // already closed by the workspace's Escape
    const buttons = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onclose(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      buttons[(at + step + buttons.length) % buttons.length]?.focus();
    }
  }
</script>

<div class="pro-menu" role="menu" tabindex="-1" aria-label={title || 'Actions'} bind:this={menu} style:left={`${place.left}px`} style:top={`${place.top}px`} onkeydown={key} oncontextmenu={(e) => e.preventDefault()}>
  {#if title}<p class="pro-menu-title">{title}</p>{/if}
  {#each items as item (item.id)}
    {#if item.rule}<hr />{/if}
    <button role="menuitem" class:danger={item.danger} disabled={item.disabled} onclick={() => { const pick = onpick, id = item.id; onclose(); pick(id); }}>
      {#if MAP_ICONS.has(item.icon)}<MapIcon name={item.icon} size={17} />{:else}<Icon name={item.icon} size={17} />{/if}
      <span>{item.label}</span>
      {#if item.keys}<kbd>{item.keys}</kbd>{/if}
    </button>
  {/each}
</div>
