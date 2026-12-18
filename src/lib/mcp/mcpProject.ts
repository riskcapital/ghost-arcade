/**
 * The project file for AI clients, through App's own save (App.svelte
 * registers it): an agent can save where the person already saved, never
 * choose a new place on disk.
 */
export interface ProjectInfo { name: string; path: string | null; unsaved: boolean }
interface Handlers { info: () => ProjectInfo; save: () => Promise<boolean> }
let handlers: Handlers | null = null;

export function registerMcpProjectHandlers(next: Handlers | null): void {
  handlers = next;
}

export function projectInfo(): ProjectInfo | null {
  return handlers ? handlers.info() : null;
}

export async function saveProject(): Promise<{ ok: boolean; reason?: string; path?: string }> {
  if (!handlers) return { ok: false, reason: 'Saving is not available right now (the editor is not ready).' };
  const info = handlers.info();
  if (!info.path) return { ok: false, reason: 'This project has never been saved. The person saves it once from the app (File > Save as); after that an AI client can save it.' };
  const saved = await handlers.save();
  return saved ? { ok: true, path: info.path } : { ok: false, reason: 'The save did not complete.' };
}
