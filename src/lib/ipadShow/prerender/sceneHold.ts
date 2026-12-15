/**
 * Export for iPad, pre-render: the temporary scenes, and putting the user's
 * scene back.
 *
 * A single layer is pre-rendered from a scene that exists only in what the
 * native sync sends to the core (its per-frame layer hook): the project, its
 * presets, the undo history and the autosave never see it. The output's
 * composition effects (Mapping FX, the Timeline's Effects row, VJ FX,
 * macros) are left out of that scene too, because the iPad applies its own
 * output effects on top of the surface.
 *
 * The Show video moves the Show, which recalls presets into the editor as it
 * plays. The project is taken as it was before and put back afterwards, so
 * the file saves byte for byte as before.
 */
import { get } from 'svelte/store';
import type { Layer } from '../../types';
import { project } from '../../stores/layers';
import { mappingSolo } from '../../stores/mappingSolo';
import { getActiveNativeRendererSync, type NativeRendererSync } from '../../sync/nativeRendererSync';
import { submitNativeRendererCommands } from '../../api/native-renderer';
import { isolateScene } from './plan';

type FrameLayers = ((layers: Layer[]) => Layer[]) | null;

/** The sync's fields this module reaches (private there; checked at run time). */
interface SyncInternals {
  frameLayers?: FrameLayers;
  compositeFxResident?: boolean;
  compositeEffectGraphCommand?: (width: number, height: number) => unknown;
}

function activeSync(): NativeRendererSync {
  const sync = getActiveNativeRendererSync();
  if (!sync) throw new Error('The render core is not running, so nothing can be pre-rendered.');
  return sync;
}

/**
 * Send the core a scene of `subject` alone (isolated, every other layer
 * hidden, no output effects) until the returned release is called. Nothing
 * in the project changes.
 */
export async function holdIsolatedScene(subject: Layer): Promise<() => void> {
  const sync = activeSync();
  const internals = sync as unknown as SyncInternals;
  if (!('frameLayers' in internals) || typeof internals.compositeEffectGraphCommand !== 'function') {
    throw new Error('This build\'s render sync can\'t show a layer on its own, so it can\'t be pre-rendered.');
  }
  const previous: FrameLayers = internals.frameLayers ?? null;
  // Isolate first, then the hook the editor set (it expands instruments into
  // their voices, which then follow the subject's visibility).
  const isolate = (layers: Layer[]) => {
    const scene = isolateScene(layers, subject);
    return previous ? previous(scene) : scene;
  };
  sync.setFrameLayers(isolate);

  // No output effects: the chain is rebuilt on every flush, so "no chain"
  // while held, and the core's resident chain cleared once.
  internals.compositeEffectGraphCommand = () => null;
  internals.compositeFxResident = false;
  await submitNativeRendererCommands([{ type: 'clear_composite_graph' } as never]).catch(() => { /* core without a composite graph */ });

  // A solo on another layer would hide the subject.
  const solo = get(mappingSolo);
  if (solo !== null) mappingSolo.set(null);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    // The prototype's method again (the override is an own property).
    delete internals.compositeEffectGraphCommand;
    if (internals.frameLayers === isolate) sync.setFrameLayers(previous);
    if (solo !== null && get(mappingSolo) === null) mappingSolo.set(solo);
    sync.requestFrame();
  };
}

/**
 * Take the project as it is now; the returned restore puts exactly that back
 * (the same objects, so it saves byte for byte as before) when anything
 * changed it in between. Restoring writes no undo step.
 */
export function holdProject(): () => void {
  const before = get(project);
  return () => {
    if (get(project) !== before) project.set(before);
  };
}
