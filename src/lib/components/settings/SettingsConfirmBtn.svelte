<script lang="ts">
  /**
   * A button that asks before it acts. The first press swaps it for the
   * question and a confirm/cancel pair, in place, so nothing pops up and a
   * stray click never does the destructive thing.
   */
  let {
    buttonText,
    questionText = '',
    confirmText = 'Yes, do it',
    cancelText = 'Cancel',
    danger = false,
    disabled = false,
    onconfirm,
  }: {
    buttonText: string;
    questionText?: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
    disabled?: boolean;
    onconfirm: () => void | Promise<void>;
  } = $props();

  let asking = $state(false);
  let busy = $state(false);

  async function confirm() {
    busy = true;
    try {
      await onconfirm();
    } finally {
      busy = false;
      asking = false;
    }
  }
</script>

{#if asking}
  <span class="gs-confirm" role="group">
    {#if questionText}<span class="gs-confirm-q">{questionText}</span>{/if}
    <button type="button" class="secondary-btn" class:gs-danger-btn={danger} disabled={busy} onclick={confirm}>{confirmText}</button>
    <button type="button" class="text-btn" disabled={busy} onclick={() => (asking = false)}>{cancelText}</button>
  </span>
{:else}
  <button type="button" class="secondary-btn" class:gs-danger-outline={danger} {disabled} onclick={() => (asking = true)}>{buttonText}</button>
{/if}
