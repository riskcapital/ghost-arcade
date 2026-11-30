<script lang="ts">
  /** The one on/off switch in Settings. */
  let {
    checked = false,
    disabled = false,
    id = undefined,
    ariaLabel = undefined,
    small = false,
    onchange,
  }: {
    checked?: boolean;
    disabled?: boolean;
    id?: string;
    ariaLabel?: string;
    /** The compact size, for tables and dense lists. */
    small?: boolean;
    onchange?: (checked: boolean) => void;
  } = $props();
</script>

<label class="toggle" class:small>
  <input
    type="checkbox"
    {id}
    {checked}
    {disabled}
    aria-label={ariaLabel}
    onchange={(e) => onchange?.(e.currentTarget.checked)}
  />
  <span class="toggle-slider"></span>
</label>
