import type { Layer, Project } from '../types';

/** Geometry a drawing layer takes from the surface it was drawn over (`drawOverLayerId`). */
const DRAW_OVER_KEYS = ['corners', 'warpMode', 'meshGrid', 'cornerPerspective'] as const;
/**
 * Drawing layers made over a mapped surface (a linked iPad's "New Light Painting on …") follow that
 * surface: its warp is theirs, in the same edit and so the same undo step. A drawing layer whose
 * surface was deleted keeps the last geometry. Only changed layers are copied.
 */
export function keepDrawingsOnSurfaces(project: Project): Project {
  if (!project.layers.some((l) => l.drawOverLayerId)) return project;
  const byId = new Map(project.layers.map((l) => [l.id, l]));
  let changed = false;
  const layers = project.layers.map((l) => {
    const over = l.drawOverLayerId ? byId.get(l.drawOverLayerId) : undefined;
    if (!over || over.id === l.id || DRAW_OVER_KEYS.every((k) => l[k] === over[k])) return l;
    changed = true;
    const next = { ...l } as Layer;
    for (const k of DRAW_OVER_KEYS) (next as unknown as Record<string, unknown>)[k] = over[k];
    return next;
  });
  return changed ? { ...project, layers } : project;
}

