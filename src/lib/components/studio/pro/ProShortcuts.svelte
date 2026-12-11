<script lang="ts">
  /** The keyboard shortcuts, shown while Command is held (or with ?), from the same table the keys use. */
  import Icon from '../StudioIcon.svelte';
  import { PRO_SHORTCUTS } from '../../../mobile/studio/pro/proKeyboard';
  let { onclose }: { onclose: () => void } = $props();
  /** Paint keeps its own keys, and the Pencil and fingers have gestures of their own. */
  const MORE: { group: string; lines: { keys: string; action: string }[] }[] = [
    { group: 'Paint', lines: [
      { keys: '[  ]', action: 'Smaller or larger brush' }, { keys: 'E', action: 'Eraser' }, { keys: 'V', action: 'Select and move strokes' },
      { keys: 'B', action: 'Brushes' }, { keys: '0', action: 'Fit the painting' }, { keys: '⌘Z  ⇧⌘Z', action: 'Undo, redo' },
    ] },
    { group: 'Pencil and touch', lines: [
      { keys: 'Two-finger tap', action: 'Undo (Paint)' }, { keys: 'Three-finger tap', action: 'Redo (Paint)' },
      { keys: 'Hold at the end', action: 'Stroke becomes a line or ellipse' },
      { keys: 'Double-tap, squeeze', action: 'Map: swap Points and Draw. Paint: as set in Settings → Apple Pencil' },
      { keys: 'Squeeze (Paint)', action: 'Quick palette at the tip' },
      { keys: 'Two fingers on a selection', action: 'Move, scale and turn it (Paint)' },
    ] },
  ];
</script>

<div class="pro-sheet-scrim" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="pro-shortcuts" role="dialog" aria-label="Keyboard and Pencil shortcuts" tabindex="-1">
    <header><span class="ga-chip small" data-tone="neutral" aria-hidden="true"><Icon name="controls" size={15} /></span><strong>Keyboard and Pencil shortcuts</strong><button class="pro-icon" aria-label="Close keyboard shortcuts" onclick={onclose}><Icon name="close" size={18} /></button></header>
    <div class="columns">
      {#each PRO_SHORTCUTS as group}
        <section>
          <h4>{group.group}</h4>
          {#each group.lines as line}<p><kbd>{line.keys}</kbd><span>{line.action}</span></p>{/each}
        </section>
      {/each}
      {#each MORE as group}
        <section>
          <h4>{group.group}</h4>
          {#each group.lines as line}<p><kbd>{line.keys}</kbd><span>{line.action}</span></p>{/each}
        </section>
      {/each}
    </div>
  </div>
</div>
