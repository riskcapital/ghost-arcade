<script lang="ts" generics="T extends string | number">
  /**
   * A row of mutually exclusive choices: rotation steps, a hub's tabs.
   * `tabs` draws it as the tab bar at the top of a section.
   */
  let {
    options,
    value,
    ariaLabel = undefined,
    tabs = false,
    onchange,
  }: {
    options: ReadonlyArray<{ value: T; label: string; title?: string }>;
    value: T;
    ariaLabel?: string;
    tabs?: boolean;
    onchange: (value: T) => void;
  } = $props();
</script>

<div class="gs-seg" class:tabs role={tabs ? 'tablist' : 'radiogroup'} aria-label={ariaLabel}>
  {#each options as option (option.value)}
    <button
      type="button"
      class="gs-seg-btn"
      class:on={option.value === value}
      role={tabs ? 'tab' : 'radio'}
      aria-selected={tabs ? option.value === value : undefined}
      aria-checked={tabs ? undefined : option.value === value}
      title={option.title}
      onclick={() => onchange(option.value)}
    >{option.label}</button>
  {/each}
</div>
