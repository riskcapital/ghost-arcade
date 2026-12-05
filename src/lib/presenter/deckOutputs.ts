/**
 * From a deck's stage to the outputs that show it.
 *
 * Each stage screen becomes a Screen (an output region of the master canvas)
 * sent to a display, over NDI, or left off until the room is ready. The
 * project canvas takes the stage's size so the deck covers it exactly.
 * Nobody setting up a presentation has to know what a crop or a master
 * canvas is.
 */
import { get } from 'svelte/store';
import { invoke, isDesktopApp } from '../bridge';
import { displayFingerprint, resolveStoredDisplay } from '../output/displayAssignment';
import { project } from '../stores/layers';
import { createDefaultSlice, settings, type OutputSlice } from '../stores/settings';
import { recordDiscreteAction } from '../stores/historyHooks';
import { deckStage, screensInOrder } from './deckStage';
import type { PresentationDeck } from './deckTypes';

export interface DisplayInfo {
  id: number;
  label: string;
  name?: string;
  width: number;
  height: number;
  x: number;
  y: number;
  isPrimary: boolean;
  scaleFactor: number;
  /** The computer's own panel (a laptop's). */
  internal?: boolean;
}

/** Where one stage screen goes. */
export type ScreenTarget = { kind: 'display'; displayId: number } | { kind: 'ndi' } | { kind: 'none' };

/** Screens made by stage setup carry this id prefix. */
export const STAGE_SCREEN_PREFIX = 'stage-';

export async function listDisplays(): Promise<DisplayInfo[]> {
  if (!isDesktopApp) return [];
  try {
    return ((await invoke('get_displays')) as DisplayInfo[]) || [];
  } catch {
    return [];
  }
}

/** Flash a number on every display. Returns display id to number. */
export async function identifyDisplays(): Promise<Map<number, number>> {
  if (!isDesktopApp) return new Map();
  try {
    const list = ((await invoke('identify_displays', { ms: 4000 })) as { id: number; number: number }[]) || [];
    return new Map(list.map((d) => [d.id, d.number]));
  } catch {
    return new Map();
  }
}

/**
 * Displays numbered as identifyDisplays shows them (and as Rig setup does,
 * src/lib/outputs/displayMap.ts): the operator's own screen (the built-in
 * panel, else the primary) has no number; the others go left to right.
 */
export function displayNumbers(displays: DisplayInfo[]): Map<number, number> {
  const control = displays.find((d) => d.internal) ?? displays.find((d) => d.isPrimary) ?? displays[0];
  const sorted = displays
    .filter((d) => d.id !== control?.id)
    .sort((a, b) => (a.x - b.x) || (a.y - b.y) || (a.id - b.id));
  return new Map(sorted.map((d, i) => [d.id, i + 1]));
}

/**
 * A first guess: the screens, left to right, on the displays other than the
 * one the presenter's laptop uses, left to right. The rest wait.
 */
export function guessTargets(deck: PresentationDeck, displays: DisplayInfo[]): Record<string, ScreenTarget> {
  const outside = displays.filter((d) => !d.isPrimary).sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const out: Record<string, ScreenTarget> = {};
  const stage = deckStage(deck);
  const reserveForSpeaker = stage.speakerMonitor && outside.length > stage.screens.length ? 1 : 0;
  screensInOrder(stage).forEach((s, i) => {
    const d = outside[i];
    out[s.id] = d ? { kind: 'display', displayId: d.id } : { kind: 'none' };
  });
  if (reserveForSpeaker) out.__speaker = { kind: 'display', displayId: outside[outside.length - 1].id };
  return out;
}

/** The Screens the stage asks for, in the order the room has them. */
export function stageSlices(deck: PresentationDeck, targets: Record<string, ScreenTarget>, displays: DisplayInfo[]): OutputSlice[] {
  const stage = deckStage(deck);
  return screensInOrder(stage).map((s) => {
    const target = targets[s.id] ?? { kind: 'none' };
    const display = target.kind === 'display' ? displays.find((d) => d.id === target.displayId) : undefined;
    const slice = createDefaultSlice(`${STAGE_SCREEN_PREFIX}${s.id}`, s.name, s.name.replace(/\s+/g, ''), s.rect.x, s.rect.w);
    return {
      ...slice,
      cropY: s.rect.y,
      cropH: s.rect.h,
      enabled: target.kind !== 'none',
      targetType: display ? 'display' : 'sender',
      displayId: display?.id ?? null,
      displayFingerprint: display ? displayFingerprint(display) : null,
      ...(target.kind === 'ndi' ? { outputType: 'ndi' as const } : {}),
    };
  });
}

/**
 * Make the outputs for a deck's stage: the project canvas at the stage's
 * size and one Screen per stage screen. The stage's own Screens from an
 * earlier setup are replaced; every other Screen (a warp, an LED send) stays.
 * One undo step.
 */
export function setUpStageOutputs(deck: PresentationDeck, targets: Record<string, ScreenTarget>, displays: DisplayInfo[]): void {
  const { width, height } = deck.aspect;
  const $project = get(project);
  if ($project.width !== width || $project.height !== height) project.setProjectDimensions(width, height);
  const slices = stageSlices(deck, targets, displays);
  settings.update((s) => ({
    ...s,
    output: {
      ...s.output,
      slices: [...s.output.slices.filter((x) => !x.id.startsWith(STAGE_SCREEN_PREFIX)), ...slices],
      masterCanvasWidth: width,
      masterCanvasHeight: height,
    },
  }));
  recordDiscreteAction();
}

/** The Screens set up by hand, which stage setup leaves as they are. */
export function otherScreens(): OutputSlice[] {
  return get(settings).output.slices.filter((s) => !s.id.startsWith(STAGE_SCREEN_PREFIX));
}

/**
 * Put the stage's Screens on their displays. Returns how many opened, and
 * the first problem met.
 */
export async function openStageOutputs(): Promise<{ opened: number; error: string | null }> {
  if (!isDesktopApp) return { opened: 0, error: null };
  const displays = await listDisplays();
  const slices = get(settings).output.slices.filter((s) => s.id.startsWith(STAGE_SCREEN_PREFIX) && s.enabled && s.targetType === 'display' && s.displayId != null);
  let opened = 0;
  let error: string | null = null;
  for (const s of slices) {
    const target = resolveStoredDisplay(displays, s.displayId ?? null, s.displayFingerprint ?? null);
    if (!target) { error ??= `${s.name}: its display is not connected.`; continue; }
    try {
      const result = await invoke<{ ok: boolean; error?: string }>('output_open_slice_window', { sliceId: s.id, displayId: target.id });
      if (result?.ok) opened++;
      else error ??= result?.error || `${s.name} could not open.`;
    } catch (e) {
      error ??= e instanceof Error ? e.message : String(e);
    }
  }
  if (opened > 0) window.dispatchEvent(new CustomEvent('ghost:slice-windows-changed'));
  return { opened, error };
}
