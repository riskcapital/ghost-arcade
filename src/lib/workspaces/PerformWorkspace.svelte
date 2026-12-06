<script lang="ts">
  /**
   * Perform workspace: the VJ panel (decks, clips, Looks on stage) as a full
   * screen overlay, and the "VJ Live" button that brings it back while it
   * is minimised and still live.
   */
  import VJModePanel from '../components/VJModePanel.svelte';
  import { vjClipLauncher } from '../stores/vjClipLauncher';

  type FileAction = 'new' | 'open' | 'save' | 'saveAs' | 'importPresets' | 'undo' | 'redo';

  interface Props {
    /** The VJ panel's File menu, handled by the editor. */
    onFileAction: (action: FileAction) => void;
  }

  let { onFileAction }: Props = $props();
</script>

<VJModePanel {onFileAction} />

<!-- VJ Live indicator & reopen button (when minimized) -->
{#if $vjClipLauncher.isLive && !$vjClipLauncher.isOpen}
  <button class="vj-reopen-btn" onclick={() => vjClipLauncher.setOpen(true)}>
    <span class="live-dot-pulse"></span>
    VJ Live — Open Panel
  </button>
{/if}

<style>
  .vj-reopen-btn {
    position: fixed;
    top: 12px;
    right: 12px;
    z-index: 200;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    background: rgba(20, 20, 24, 0.9);
    backdrop-filter: blur(8px);
    border: 1px solid rgba(255, 60, 60, 0.4);
    border-radius: 8px;
    color: #ff6b6b;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s;
  }

  .vj-reopen-btn:hover {
    background: rgba(255, 60, 60, 0.15);
    border-color: rgba(255, 60, 60, 0.6);
    color: #ff8888;
  }

  .live-dot-pulse {
    width: 8px;
    height: 8px;
    background: #ff3333;
    border-radius: 50%;
    animation: livePulse 1.5s infinite ease-in-out;
  }

  @keyframes livePulse {
    0%, 100% { opacity: 1; box-shadow: 0 0 4px #ff3333; }
    50% { opacity: 0.4; box-shadow: 0 0 8px #ff3333; }
  }
</style>
