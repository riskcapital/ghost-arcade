/**
 * The context menus of the iPad pro workspace (right-click, two-finger click, or touch and hold):
 * which items a surface or a deck layer offers and whether each can be used now.
 */
import type { Show } from '../model';
import { maxSurfaces } from './proSurfaces';

export type MenuItem = {
  id: string;
  label: string;
  /** StudioIcon or MapIcon name. */
  icon: string;
  /** Key shown at the right, as printed on the keyboard. */
  keys?: string;
  disabled?: boolean;
  /** Removes something: drawn apart, in the record colour. */
  danger?: boolean;
  /** Draw a rule above this item. */
  rule?: boolean;
};

export function surfaceMenu(show: Pick<Show, 'surfaces'>, index: number): MenuItem[] {
  const s = show.surfaces[index];
  if (!s) return [];
  const last = show.surfaces.length - 1;
  return [
    { id: 'duplicate', label: 'Duplicate', icon: 'duplicate', keys: '⌘D', disabled: show.surfaces.length >= maxSurfaces() },
    { id: 'rename', label: 'Rename', icon: 'point' },
    { id: 'lock', label: s.locked ? 'Unlock' : 'Lock', icon: s.locked ? 'unlock' : 'lock' },
    { id: 'hide', label: s.enabled ? 'Hide' : 'Show', icon: 'eye' },
    { id: 'forward', label: 'Bring forward', icon: 'up', disabled: index >= last, rule: true },
    { id: 'backward', label: 'Send backward', icon: 'down', disabled: index <= 0 },
    { id: 'deck', label: 'Show the deck mix', icon: 'mixer', disabled: !s.clipId, rule: true },
    { id: 'delete', label: 'Delete', icon: 'trash', keys: 'Delete', danger: true, rule: true },
  ];
}

export function layerMenu(show: Pick<Show, 'layers'>, row: number): MenuItem[] {
  const l = show.layers[row];
  if (!l) return [];
  return [
    { id: 'controls', label: 'Clip and effects', icon: 'sliders' },
    { id: 'mute', label: l.enabled ? 'Mute' : 'Unmute', icon: 'blackout' },
    { id: 'solo', label: l.solo ? 'Solo off' : 'Solo', icon: 'eye' },
    { id: 'clear', label: 'Stop the clip', icon: 'close', disabled: !l.clipId, danger: true, rule: true },
  ];
}
