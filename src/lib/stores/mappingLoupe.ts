/** Whether dragging a mapping point shows the magnifying loupe (kept per computer). */
import { writable } from 'svelte/store';

const KEY = 'ga.mappingLoupe';
function initial(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}
export const mappingLoupeEnabled = writable<boolean>(initial());
mappingLoupeEnabled.subscribe((on) => {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* storage blocked */ }
});
