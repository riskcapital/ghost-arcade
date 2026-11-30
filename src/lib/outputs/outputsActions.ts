/**
 * The one place the Outputs button, Rig setup and the Screens panel open and
 * close Screen windows and read the displays. Opening, the display list and
 * the open-window list live in output/screenConnect.ts (one batch IPC, kept
 * current by the main process's display and window events); this adds
 * Identify.
 */
import { invoke, isDesktopApp } from '../bridge';

export {
  connectedDisplays,
  openScreenWindowIds,
  refreshConnectedDisplays,
  refreshOpenScreenWindows,
  trackScreenWindows,
  openScreens,
  openAllScreens,
  closeScreenWindow,
  type ScreenOpenResult,
  type OpenScreensOutcome,
} from '../output/screenConnect';

/**
 * Flash a big number on every display a Screen can go to, before anything
 * opens. Returns the numbers by display id; empty outside the desktop app.
 */
export async function identifyDisplays(ms = 4000): Promise<{ id: number; number: number }[]> {
  if (!isDesktopApp) return [];
  try {
    const result = await invoke<{ id: number; number: number }[]>('identify_displays', { ms });
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}
