/** The workspace view model, free of store imports (see workspaceView.ts). */

export type WorkspaceView = 'map' | 'perform' | 'timeline' | 'studio';

export const WORKSPACE_VIEWS: readonly { id: WorkspaceView; label: string; key: string }[] = [
  { id: 'map', label: 'Map', key: '1' },
  { id: 'perform', label: 'Perform', key: '2' },
  { id: 'timeline', label: 'Timeline', key: '3' },
  { id: 'studio', label: 'Studio', key: '4' },
];

/** The editors the Timeline's Automation lanes open: their trays belong to
 *  the Timeline workspace (the Show document, Sequencer, Keyframes). */
export interface AutomationTrays { sequencer: boolean; keyframes: boolean }
const NO_TRAYS: AutomationTrays = { sequencer: false, keyframes: false };

export function viewOf(
  vj: { isOpen: boolean },
  show: { isOpen: boolean; doc: string },
  studio: boolean,
  trays: AutomationTrays = NO_TRAYS,
): WorkspaceView {
  if (vj.isOpen) return 'perform';
  if (studio) return 'studio';
  if (show.isOpen || trays.sequencer || trays.keyframes) return 'timeline';
  return 'map';
}

/** Ctrl/Cmd + 1–4 pick a workspace (free in 2.3.0). */
export function workspaceForShortcut(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): WorkspaceView | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return null;
  return WORKSPACE_VIEWS.find((v) => v.key === e.key)?.id ?? null;
}
