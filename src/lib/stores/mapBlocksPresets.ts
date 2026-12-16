// User-saved custom Map Blocks presets & combos: full wall shape, motion,
// symmetry, material, tint, lighting & optics saved locally across projects
// so they can be reused in the Map Blocks panel and dragged onto the Timeline.
import { writable } from 'svelte/store';
import { generateUUID } from '../utils/uuid';
import {
  normalizeMapBlocksContent,
  type MapBlocksContent,
} from '../forge/mapBlocks';

export interface MapBlocksUserPreset {
  id: string;
  name: string;
  tag: string;
  accent: string;
  content: MapBlocksContent;
  createdAt: number;
}

const KEY = 'ga.mapBlocksPresets';

/** Strip project-local layer IDs so a saved preset travels cleanly to any project or Timeline clip. */
function portableContent(content: MapBlocksContent): MapBlocksContent {
  const c = normalizeMapBlocksContent(content);
  return {
    ...c,
    facadeLayerId: null,
    revealLayerId: null,
  };
}

function defaultTagFor(c: MapBlocksContent): string {
  const sym = c.symmetry === 'off' ? '' : ` · ${c.symmetry}`;
  return `${c.layout} · ${c.behavior}${sym}`;
}

function load(): MapBlocksUserPreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p): p is MapBlocksUserPreset => !!p && typeof p.id === 'string' && typeof p.name === 'string' && !!p.content)
      .map((p) => ({
        id: p.id,
        name: p.name,
        tag: typeof p.tag === 'string' && p.tag ? p.tag : defaultTagFor(normalizeMapBlocksContent(p.content)),
        accent: typeof p.accent === 'string' && p.accent ? p.accent : '#e8eaee',
        content: portableContent(p.content),
        createdAt: Number(p.createdAt) || Date.now(),
      }));
  } catch {
    return [];
  }
}

export const mapBlocksPresets = writable<MapBlocksUserPreset[]>(
  typeof localStorage === 'undefined' ? [] : load(),
);

mapBlocksPresets.subscribe((list) => {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* full or private mode */ }
});

export function saveMapBlocksPreset(
  name: string,
  content: MapBlocksContent,
  opts?: { tag?: string; accent?: string },
): MapBlocksUserPreset {
  const clean = portableContent(content);
  const preset: MapBlocksUserPreset = {
    id: generateUUID(),
    name: name.trim() || 'Custom Map Blocks',
    tag: opts?.tag?.trim() || defaultTagFor(clean),
    accent: opts?.accent || '#e8eaee',
    content: clean,
    createdAt: Date.now(),
  };
  mapBlocksPresets.update((list) => [preset, ...list]);
  return preset;
}

export function updateMapBlocksPreset(id: string, content: MapBlocksContent): void {
  const clean = portableContent(content);
  mapBlocksPresets.update((list) =>
    list.map((p) => (p.id === id ? { ...p, content: clean, tag: defaultTagFor(clean) } : p)),
  );
}

export function renameMapBlocksPreset(id: string, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  mapBlocksPresets.update((list) =>
    list.map((p) => (p.id === id ? { ...p, name: trimmed } : p)),
  );
}

export function duplicateMapBlocksPreset(id: string): MapBlocksUserPreset | null {
  let created: MapBlocksUserPreset | null = null;
  mapBlocksPresets.update((list) => {
    const src = list.find((p) => p.id === id);
    if (!src) return list;
    created = {
      ...src,
      id: generateUUID(),
      name: `${src.name} Copy`,
      content: portableContent(src.content),
      createdAt: Date.now(),
    };
    return [created, ...list];
  });
  return created;
}

export function removeMapBlocksPreset(id: string): void {
  mapBlocksPresets.update((list) => list.filter((p) => p.id !== id));
}
