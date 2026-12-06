/**
 * The bottom drawer slot in Perform and Map (above the Hardware & Sensors
 * dock in Perform, above the status bar in Map). One drawer at a time; the
 * Patch Matrix (W2-4) is the first user:
 *
 *   openBottomDrawer({ id: 'patch-matrix', component: PatchMatrix, props: {…}, height: 280 })
 *   closeBottomDrawer()
 *
 * `workspaces` limits where it shows (default both). The slot renders the
 * component full width; the drawer brings its own header and close button.
 */
import { writable } from 'svelte/store';
import type { Component } from 'svelte';

export type DrawerWorkspace = 'map' | 'perform';

export interface BottomDrawer {
  id: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component: Component<any>;
  props?: Record<string, unknown>;
  /** CSS px; the slot clamps it to half the window. */
  height?: number;
  workspaces?: readonly DrawerWorkspace[];
}

export const bottomDrawer = writable<BottomDrawer | null>(null);

export function openBottomDrawer(drawer: BottomDrawer): void {
  bottomDrawer.set(drawer);
}

export function closeBottomDrawer(id?: string): void {
  bottomDrawer.update((d) => (!d || (id && d.id !== id) ? d : null));
}

export function toggleBottomDrawer(drawer: BottomDrawer): void {
  bottomDrawer.update((d) => (d?.id === drawer.id ? null : drawer));
}
