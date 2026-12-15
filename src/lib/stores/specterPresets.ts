// The user's own Specter presets: a Specter with its settings (and Look),
// named, with a picture taken from the render core when it was saved.
// Kept on this machine for every project, like saved shaders.
import { writable } from 'svelte/store';
import { generateUUID } from '../utils/uuid';

export interface SpecterPreset {
  id: string;
  name: string;
  shaderId: string;
  lookId?: string;
  params: Record<string, any>;
  /** JPEG data URL. */
  thumbnail?: string;
  createdAt: number;
}

const KEY = 'ga.specterPresets';

/** Settings that point at something only this project has (a layer, a
 *  media item, a file) do not travel to other projects. */
function portableParams(params: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(params ?? {}).filter(([, v]) => v === null || typeof v !== 'object' || Array.isArray(v)));
}

function load(): SpecterPreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw)
      ? raw.filter((p): p is SpecterPreset => !!p && typeof p.id === 'string' && typeof p.shaderId === 'string' && typeof p.name === 'string')
      : [];
  } catch {
    return [];
  }
}

export const specterPresets = writable<SpecterPreset[]>(typeof localStorage === 'undefined' ? [] : load());
specterPresets.subscribe((list) => {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* full or private mode */ }
});

export function saveSpecterPreset(input: Omit<SpecterPreset, 'id' | 'createdAt'>): SpecterPreset {
  const preset: SpecterPreset = {
    id: generateUUID(),
    name: input.name.trim() || 'Specter preset',
    shaderId: input.shaderId,
    ...(input.lookId ? { lookId: input.lookId } : {}),
    params: portableParams(input.params),
    ...(input.thumbnail ? { thumbnail: input.thumbnail } : {}),
    createdAt: Date.now(),
  };
  specterPresets.update((list) => [preset, ...list]);
  return preset;
}

export function removeSpecterPreset(id: string) {
  specterPresets.update((list) => list.filter((p) => p.id !== id));
}
