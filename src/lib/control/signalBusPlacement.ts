/** Where the patch matrix shows, by workspace (kept free of stores so it can be tested). */

/** The workspaces with a bottom drawer slot (workspaces/bottomDrawer.ts). */
export const PATCH_MATRIX_SLOT_VIEWS = ['map', 'perform'] as const;

/**
 * Where the open patch matrix shows in a workspace: in its bottom drawer
 * slot (Map, Perform), or over the window's bottom edge where there is no
 * slot (Timeline, Studio). Null while it is closed.
 */
export function patchMatrixPlacement(open: boolean, view: string): 'slot' | 'overlay' | null {
  if (!open) return null;
  return (PATCH_MATRIX_SLOT_VIEWS as readonly string[]).includes(view) ? 'slot' : 'overlay';
}
