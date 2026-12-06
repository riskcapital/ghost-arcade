<script lang="ts">
  /**
   * Perform workspace: the VJ panel (decks, clips, Looks on stage) as a full
   * screen overlay. While the set plays in the background the workspace
   * switch's Perform button carries the live dot (WorkspaceSwitch.svelte).
   */
  import VJModePanel from '../components/VJModePanel.svelte';

  type FileAction = 'new' | 'open' | 'save' | 'saveAs' | 'importPresets' | 'undo' | 'redo';

  interface Props {
    /** The VJ panel's File menu, handled by the editor. */
    onFileAction: (action: FileAction) => void;
  }

  let { onFileAction }: Props = $props();
</script>

<VJModePanel {onFileAction} />
