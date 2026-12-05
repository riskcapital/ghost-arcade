// Plugin layers that older builds could save but this build no longer ships.
//
// A saved project, preset or clip-launcher cell may still name one of these
// effect types. On the way in the plugin source is dropped: a layer keeps its
// name, geometry, mask and effects and opens as an empty layer; a clip cell
// opens empty. One warning is logged per session.

const RETIRED_EFFECT_TYPES: ReadonlySet<string> = new Set(['milkdrop']);

let warned = false;

function noteRetired(effectType: string, where: string): void {
  if (warned) return;
  warned = true;
  console.warn(`[plugins] "${effectType}" is no longer available; the ${where} that used it was opened empty.`);
}

/** The retired effect type a stored source names, or null. */
function retiredTypeOf(source: unknown): string | null {
  if (!source || typeof source !== 'object') return null;
  const effectType = (source as { effectSource?: { effectType?: unknown } }).effectSource?.effectType;
  return typeof effectType === 'string' && RETIRED_EFFECT_TYPES.has(effectType) ? effectType : null;
}

export function isRetiredEffectType(effectType: unknown): boolean {
  return typeof effectType === 'string' && RETIRED_EFFECT_TYPES.has(effectType);
}

/**
 * A stored layer whose source is a retired plugin comes back with no source
 * (an empty layer). Any other layer is returned unchanged.
 */
export function dropRetiredLayerSource<T>(layer: T): T {
  const source = (layer as { source?: unknown } | null | undefined)?.source;
  const retired = retiredTypeOf(source);
  if (!retired) return layer;
  noteRetired(retired, 'layer');
  return { ...(layer as object), source: null } as T;
}

/** True when a stored clip-launcher clip plays a retired plugin. */
export function isRetiredEffectClip(clip: unknown): boolean {
  const retired = retiredTypeOf(clip);
  if (!retired) return false;
  noteRetired(retired, 'clip');
  return true;
}

/** Test hook: let the next retired item log again. */
export function resetRetiredEffectWarning(): void {
  warned = false;
}
