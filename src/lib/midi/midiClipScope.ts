/**
 * Clip-scoped mappings ("This clip only").
 *
 * A clip setting (a shader's speed, an SVG's depth, a video's rate) is
 * mapped by row: `vj:<row>:shader:speed` controls whichever clip is playing
 * on that row. A mapping with a `clipId` only acts while THAT clip is the
 * one playing on its row, so every clip can have its own knob layout on the
 * same controller, as in Resolume's clip-target option.
 */
import type { VJClipLauncherState } from '../stores/vjClipLauncher';
import type { MidiMapping } from './midiTypes';

const CLIP_SETTING = /^(vj|vj-b):(\d+):(shader|splat|svg|model3d|js|video|plugin)(?::|$)/i;

/** The row a clip-setting path acts on, or null for any other path. */
export function clipSettingRow(path: string): { bank: 'A' | 'B'; row: number } | null {
  const m = CLIP_SETTING.exec(path);
  return m ? { bank: m[1].toLowerCase() === 'vj-b' ? 'B' : 'A', row: Number(m[2]) } : null;
}

export function isClipSettingPath(path: string): boolean {
  return clipSettingRow(path) !== null;
}

/** The id of the clip playing on the row this path acts on, if any. */
export function playingClipIdFor(path: string, state: Pick<VJClipLauncherState, 'layerStates' | 'bankBLayerStates'>): string | undefined {
  const at = clipSettingRow(path);
  if (!at) return undefined;
  const rows = at.bank === 'B' ? state.bankBLayerStates : state.layerStates;
  return rows[at.row]?.activeClip?.id ?? undefined;
}

/** Whether a mapping may act now: unscoped mappings always may. */
export function clipScopeAllows(
  mapping: Pick<MidiMapping, 'path' | 'clipId'>,
  state: Pick<VJClipLauncherState, 'layerStates' | 'bankBLayerStates'>,
): boolean {
  if (!mapping.clipId || !isClipSettingPath(mapping.path)) return true;
  return playingClipIdFor(mapping.path, state) === mapping.clipId;
}

/** A clip's name, wherever it sits in either deck's grid. */
export function clipNameById(
  state: Pick<VJClipLauncherState, 'clipGrid' | 'bankBClipGrid'>,
  id: string,
): string | null {
  for (const grid of [state.clipGrid, state.bankBClipGrid]) {
    for (const row of grid ?? []) for (const clip of row ?? []) {
      if (clip?.id === id) return (clip as { name?: string }).name || 'Clip';
    }
  }
  return null;
}
