<script lang="ts">
  /**
   * The signal bus's UI, mounted once: the right-click "Modulate from…"
   * menu on sliders, the marks on patched sliders, and the patch matrix
   * drawer (opened from the menu or the status bar's Patch pill).
   *
   * The open patch matrix goes in the bottom drawer slot in Map and Perform
   * (workspaces/bottomDrawer.ts); Timeline and Studio have no slot, so there
   * it floats over the bottom of the window, above the status bar.
   */
  import { onDestroy, onMount, tick } from 'svelte';
  import { get } from 'svelte/store';
  import { installSliderBusMenu, patchMatrix, patchMatrixPlacement, PATCH_MATRIX_SLOT_VIEWS } from '../../control/signalBusUi';
  import { workspaceView } from '../../stores/workspaceView';
  import { bottomDrawer, closeBottomDrawer, openBottomDrawer } from '../../workspaces/bottomDrawer';
  import ModulateMenu from './ModulateMenu.svelte';
  import SignalBusMarkers from './SignalBusMarkers.svelte';
  import PatchMatrixDrawer from './PatchMatrixDrawer.svelte';

  const DRAWER_ID = 'patch-matrix';
  const DRAWER_HEIGHT = 330;

  onMount(() => installSliderBusMenu());

  $: placement = patchMatrixPlacement($patchMatrix.open, $workspaceView);
  $: syncSlot(placement === 'slot');

  function syncSlot(inSlot: boolean) {
    const current = get(bottomDrawer);
    if (inSlot) {
      if (current?.id !== DRAWER_ID) {
        openBottomDrawer({ id: DRAWER_ID, component: PatchMatrixDrawer, props: { docked: true }, height: DRAWER_HEIGHT, workspaces: PATCH_MATRIX_SLOT_VIEWS });
      }
    } else if (current?.id === DRAWER_ID) {
      closeBottomDrawer(DRAWER_ID);
    }
  }

  // Floating, it sits on the status bar where one shows (Timeline), and on
  // the window's bottom edge where the workspace covers it (Studio). Workspaces
  // settle their layout a beat after switching, so it re-measures while open.
  let floatBottom = 0;
  let floatTimer: ReturnType<typeof setInterval> | null = null;
  $: if (placement === 'overlay') { void $workspaceView; startFloat(); } else stopFloat();

  function startFloat() {
    void tick().then(measureFloatBottom);
    if (!floatTimer) floatTimer = setInterval(measureFloatBottom, 500);
  }

  function stopFloat() {
    if (floatTimer) clearInterval(floatTimer);
    floatTimer = null;
  }

  function measureFloatBottom() {
    let inset = 0;
    for (const bar of document.querySelectorAll<HTMLElement>('footer.statusbar')) {
      const r = bar.getBoundingClientRect();
      if (r.height <= 0 || r.width <= 0) continue;
      // The top thing there, the matrix itself aside.
      const hit = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).find((e) => !e.closest('.pm-drawer'));
      if (hit && bar.contains(hit)) inset = Math.max(inset, Math.ceil(window.innerHeight - r.top));
    }
    if (inset !== floatBottom) floatBottom = inset;
  }

  onDestroy(stopFloat);

  // Another drawer took the slot: the matrix is closed (the Patch pill says so).
  onMount(() => bottomDrawer.subscribe((d) => {
    if (d && d.id !== DRAWER_ID && get(patchMatrix).open && patchMatrixPlacement(true, get(workspaceView)) === 'slot') {
      patchMatrix.update((s) => ({ ...s, open: false }));
    }
  }));
</script>

<SignalBusMarkers />
{#if placement === 'overlay'}<PatchMatrixDrawer {floatBottom} />{/if}
<ModulateMenu />
