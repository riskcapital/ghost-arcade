<script lang="ts">
  /** A small drawing of a stage: its screens on a floor line, and a speaker monitor when there is one. */
  import type { DeckScreen } from '../../presenter/deckTypes';

  interface Props {
    width: number;
    height: number;
    screens: DeckScreen[];
    speakerMonitor?: boolean;
    /** Draw this screen stronger than the others. */
    highlight?: string | null;
  }
  let { width, height, screens, speakerMonitor = false, highlight = null }: Props = $props();

  const VW = 160;
  const VH = 76;
  // The stage fits a box above the floor, keeping its shape.
  const box = $derived.by(() => {
    const aspect = width / Math.max(1, height);
    let w = VW - 16;
    let h = w / aspect;
    if (h > 44) { h = 44; w = h * aspect; }
    return { x: (VW - w) / 2, y: 8 + (44 - h) / 2, w, h };
  });
</script>

<svg viewBox="0 0 {VW} {VH}" class="pic" aria-hidden="true">
  {#each screens as s (s.id)}
    <rect
      x={box.x + s.rect.x * box.w + 0.75}
      y={box.y + s.rect.y * box.h + 0.75}
      width={Math.max(1, s.rect.w * box.w - 1.5)}
      height={Math.max(1, s.rect.h * box.h - 1.5)}
      rx="1.5"
      class:hi={highlight === s.id}
      class:dim={!!highlight && highlight !== s.id}
    />
  {/each}
  <line x1="10" y1="64" x2={VW - 10} y2="64" class="floor" />
  {#if speakerMonitor}
    <path d="M70 70 L74 62 L86 62 L90 70 Z" class="mon" />
  {/if}
</svg>

<style>
  .pic { width: 100%; height: auto; display: block; }
  rect { fill: color-mix(in srgb, var(--ga-icon, #5278ff) 32%, transparent); stroke: var(--ga-icon, #5278ff); stroke-width: 1; }
  rect.dim { fill: transparent; stroke: var(--ga-line-3, rgba(245, 236, 222, 0.22)); }
  rect.hi { fill: color-mix(in srgb, var(--ga-icon, #5278ff) 60%, transparent); }
  .floor { stroke: var(--ga-line-3, rgba(245, 236, 222, 0.22)); stroke-width: 1; }
  .mon { fill: var(--ga-ink-2, #89857e); }
</style>
