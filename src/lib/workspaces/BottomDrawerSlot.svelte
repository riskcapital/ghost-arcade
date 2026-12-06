<script lang="ts">
  /** Where a bottom drawer (bottomDrawer.ts) mounts in Perform and Map. */
  import { bottomDrawer, type DrawerWorkspace } from './bottomDrawer';

  let { workspace }: { workspace: DrawerWorkspace } = $props();

  const drawer = $derived($bottomDrawer && (!$bottomDrawer.workspaces || $bottomDrawer.workspaces.includes(workspace)) ? $bottomDrawer : null);
</script>

{#if drawer}
  {@const Drawer = drawer.component}
  <div class="ga-bottom-drawer" style:height="min({drawer.height ?? 280}px, 50vh)" data-bottom-drawer={drawer.id} data-bottom-drawer-slot={workspace}>
    <Drawer {...drawer.props ?? {}} />
  </div>
{/if}

<style>
  .ga-bottom-drawer {
    flex: 0 0 auto;
    min-height: 0;
    overflow: hidden;
    border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: var(--ga-panel, #0b0d11);
  }
</style>
