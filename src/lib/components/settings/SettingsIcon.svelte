<script lang="ts">
  /**
   * Line icons for Settings, drawn inline in the Lucide style (24-unit grid,
   * round caps, stroke in the current colour) so no icon package is needed.
   */
  import type { IconName } from './sections';

  let { name, size = 16 }: { name: IconName; size?: number } = $props();
</script>

<svg
  class="gs-icon"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {#if name === 'palette'}
    <path d="M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4.4-4.6 4.4h-2a1.7 1.7 0 0 0-1.2 2.9 1.7 1.7 0 0 1-1.2 2.7z" />
    <circle cx="7.5" cy="11" r="1" fill="currentColor" stroke="none" />
    <circle cx="10" cy="6.8" r="1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="6.8" r="1" fill="currentColor" stroke="none" />
    <circle cx="17.6" cy="11" r="1" fill="currentColor" stroke="none" />
  {:else if name === 'sliders-horizontal'}
    <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" />
  {:else if name === 'monitor'}
    <rect x="2" y="3" width="20" height="14" rx="2" />
    <path d="M8 21h8M12 17v4" />
  {:else if name === 'cast'}
    <path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
    <path d="M2 12a9 9 0 0 1 8 8M2 16a5 5 0 0 1 4 4M2 20h.01" />
  {:else if name === 'circle-dot'}
    <circle cx="12" cy="12" r="9.5" />
    <circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none" />
  {:else if name === 'gauge'}
    <path d="m12 14 4-4" />
    <path d="M3.34 19a10 10 0 1 1 17.32 0" />
  {:else if name === 'clock'}
    <circle cx="12" cy="12" r="10" />
    <path d="M12 6v6l4 2" />
  {:else if name === 'piano'}
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <path d="M7 4v9M12 4v9M17 4v9M5 13h4M10 13h4M15 13h4M7 13v7M12 13v7M17 13v7" />
  {:else if name === 'radio'}
    <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5M19.1 4.9C23 8.8 23 15.1 19.1 19" />
    <circle cx="12" cy="12" r="2" />
  {:else if name === 'keyboard'}
    <rect x="2" y="5" width="20" height="14" rx="2" />
    <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h.01M12 13h.01M16 13h.01M7 16h10" />
  {:else if name === 'scan-face'}
    <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
    <path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01" />
  {:else if name === 'activity'}
    <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
  {:else if name === 'person-standing'}
    <circle cx="12" cy="4.5" r="1.5" />
    <path d="m9 21 3-7 3 7M6 9l6 1.5L18 9M12 10.5V14" />
  {:else if name === 'lightbulb'}
    <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" />
    <path d="M9 18h6M10 22h4" />
  {:else if name === 'sliders-vertical'}
    <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4" />
  {:else if name === 'projector'}
    <path d="M5 7 3 5M9 6V3M13 7l2-2" />
    <circle cx="9" cy="13" r="3" />
    <path d="M11.8 12H20a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h2.2M16 16h2" />
  {:else if name === 'calendar-clock'}
    <path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5M16 2v4M8 2v4M3 10h5" />
    <circle cx="16" cy="16" r="6" />
    <path d="M16 14v2l1.5 1.2" />
  {:else if name === 'sparkles'}
    <path d="M9.9 15.5A2 2 0 0 0 8.5 14l-6.1-1.6a.5.5 0 0 1 0-1L8.5 9.9A2 2 0 0 0 9.9 8.5l1.6-6.1a.5.5 0 0 1 1 0L14 8.5a2 2 0 0 0 1.5 1.4l6.1 1.6a.5.5 0 0 1 0 1L15.5 14a2 2 0 0 0-1.4 1.5l-1.6 6.1a.5.5 0 0 1-1 0z" />
    <path d="M20 3v4M22 5h-4" />
  {:else if name === 'key-round'}
    <path d="M2.6 17.4A2 2 0 0 0 2 18.8V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.2a2 2 0 0 0 1.4-.6l.8-.8a6.5 6.5 0 1 0-4-4z" />
    <circle cx="16.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
  {:else if name === 'wrench'}
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z" />
  {:else if name === 'search'}
    <circle cx="11" cy="11" r="7.5" />
    <path d="m21 21-4.3-4.3" />
  {:else if name === 'x'}
    <path d="M18 6 6 18M6 6l12 12" />
  {:else if name === 'chevron-right'}
    <path d="m9 18 6-6-6-6" />
  {:else if name === 'arrow-up-right'}
    <path d="M7 17 17 7M7 7h10v10" />
  {/if}
</svg>
