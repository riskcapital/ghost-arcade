// GPU shaders the user starred in the shader browser, kept on this machine.
import { writable } from 'svelte/store';

const KEY = 'ga.gpuShaderFavourites';

function load(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const gpuShaderFavourites = writable<string[]>(typeof localStorage === 'undefined' ? [] : load());
gpuShaderFavourites.subscribe((ids) => {
  try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* private mode */ }
});

export function toggleGpuShaderFavourite(id: string) {
  gpuShaderFavourites.update((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
}
