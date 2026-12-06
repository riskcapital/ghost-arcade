/**
 * The signal bus UI's shared state: the "Modulate from…" menu a slider's
 * right-click opens, and the patch matrix drawer.
 *
 * Every parameter slider already says what it drives: its MIDI-learn path
 * (`data-midi-path`), or a `data-line-key` on it or its row, which the
 * Timeline's ◆ reads (show/timeline/lineDiamond.ts). One right-click
 * listener reads the same, so every slider whose parameter the bus can
 * drive gets the menu without each panel wiring its own.
 */
import { get, writable } from 'svelte/store';
import { project } from '../stores/layers';
import type { Project } from '../types';
import { busTargetForAddress, type BusTarget } from './signalBusTargets';
import { controlAddressOf } from '../components/show/timeline/lineDiamond';
import { activeBlock } from '../show/tracks/showBlockEdit';

export interface BusMenuState {
  x: number;
  y: number;
  target: BusTarget;
}

/** The open "Modulate from…" menu, or null. */
export const busMenu = writable<BusMenuState | null>(null);

export type PatchMatrixFilter = 'all' | 'layer' | 'led' | 'stage';

export interface PatchMatrixState {
  open: boolean;
  filter: PatchMatrixFilter;
  /** The route the inspector shows. */
  routeId: string | null;
}

export const patchMatrix = writable<PatchMatrixState>({ open: false, filter: 'all', routeId: null });

export function togglePatchMatrix(): void {
  patchMatrix.update((s) => ({ ...s, open: !s.open }));
}

/** Open the drawer, on a route when given one. */
export function openPatchMatrix(routeId?: string | null): void {
  patchMatrix.update((s) => ({ ...s, open: true, routeId: routeId ?? s.routeId }));
}

export { PATCH_MATRIX_SLOT_VIEWS, patchMatrixPlacement } from './signalBusPlacement';

/** What panel controls carry to say what they drive (lineDiamond.ts). */
export const CONTROL_SELECTOR = '[data-line-key], [data-midi-path^="map:"]';

/** The slider a right-click landed on, when it is a range input. */
function sliderAt(node: EventTarget | null): HTMLInputElement | null {
  if (!(node instanceof Element)) return null;
  const el = node.closest('input[type="range"]');
  return el instanceof HTMLInputElement ? el : null;
}

/** The element carrying a slider's address: the slider, or the row around it. */
export function controlElementOf(slider: Element): Element | null {
  return slider.closest(CONTROL_SELECTOR);
}

/** The bus target a slider drives, or null. */
export function sliderBusTarget(
  slider: Element,
  p: Pick<Project, 'layers' | 'mappingComposition' | 'wledControllers' | 'wledEffects' | 'selectedLayerId'>,
  activeBlockClipId: string | null = currentBlockClipId(),
): BusTarget | null {
  const holder = controlElementOf(slider);
  const address = holder ? controlAddressOf(holder) : null;
  if (!address) return null;
  return busTargetForAddress(address, { selectedLayerId: p.selectedLayerId ?? null, activeBlockClipId }, p);
}

function currentBlockClipId(): string | null {
  return get(activeBlock)?.clipId ?? null;
}

/**
 * Listen for right-clicks on sliders (App, once). A right-click another
 * menu already took (its handler called preventDefault) is left alone.
 */
export function installSliderBusMenu(): () => void {
  if (typeof document === 'undefined') return () => {};
  const onContextMenu = (e: MouseEvent) => {
    if (e.defaultPrevented) return;
    const slider = sliderAt(e.target);
    if (!slider) return;
    const target = sliderBusTarget(slider, get(project));
    if (!target) return;
    e.preventDefault();
    busMenu.set({ x: e.clientX, y: e.clientY, target });
  };
  document.addEventListener('contextmenu', onContextMenu);
  return () => document.removeEventListener('contextmenu', onContextMenu);
}
