/**
 * Map Blocks as VJ clips. A clip keeps its own saved geometry: the whole
 * Map Blocks state it was made with (grid, depth, finish, motion, music
 * motion), copied, so it plays the same wall on any deck row and output,
 * and editing it never changes another clip, a layer or a preset.
 *
 * The room cannot show another layer from a clip (a clip belongs to no
 * project layer), so a copied wall that showed a layer in its room gets the
 * glow chamber instead, and mapped images are dropped.
 */
import type { VJClip } from '../stores/vjClipLauncher';
import {
  MAP_BLOCKS_LOOKS,
  defaultClipTimingForBehavior,
  mapBlocksLookContent,
  normalizeMapBlocksContent,
  type MapBlocksContent,
} from '../forge/mapBlocks';
import type { MapBlocksUserPreset } from '../stores/mapBlocksPresets';
import { generateUUID } from '../utils/uuid';

/** Folder of the rendered look pictures (scripts/build-map-blocks-thumbs.mjs). */
export const MAP_BLOCKS_THUMB_DIR = './map-blocks-looks';

/** The looks that have a rendered picture: every featured look. */
export const MAP_BLOCKS_PICTURED_LOOKS: readonly string[] = MAP_BLOCKS_LOOKS.filter((l) => l.featured).map((l) => l.id);

/** The picture of a built-in look, or undefined (a user preset or a custom wall). */
export function mapBlocksLookThumb(lookId: string | null | undefined): string | undefined {
  return lookId && MAP_BLOCKS_PICTURED_LOOKS.includes(lookId) ? `${MAP_BLOCKS_THUMB_DIR}/${lookId}.jpg` : undefined;
}

/** A deep, complete copy that plays without any project layer. */
export function portableMapBlocksContent(content: unknown): MapBlocksContent {
  const c = normalizeMapBlocksContent(JSON.parse(JSON.stringify(content ?? {})));
  return {
    ...c,
    facadeLayerId: null,
    revealLayerId: null,
    room: c.room === 'layer' ? 'glow' : c.room,
  };
}

/** A Map Blocks clip with its own copy of `content`. */
export function mapBlocksClip(opts: {
  name: string;
  content: unknown;
  lookId?: string | null;
  sourceLayerId?: string;
  id?: string;
}): VJClip {
  const content = portableMapBlocksContent(opts.content);
  const lookId = opts.lookId ?? content.look ?? undefined;
  return {
    id: opts.id ?? generateUUID(),
    type: 'map-blocks',
    name: opts.name.trim() || 'Map Blocks',
    src: `map-blocks://${lookId ?? 'custom'}`,
    thumbnail: mapBlocksLookThumb(lookId),
    mapBlocksContent: content,
    ...(lookId ? { mapBlocksLookId: lookId } : {}),
    ...(opts.sourceLayerId ? { sourceLayerId: opts.sourceLayerId } : {}),
  };
}

/** A clip of a built-in look, or null for an unknown id. */
export function mapBlocksClipFromLook(lookId: string): VJClip | null {
  const look = MAP_BLOCKS_LOOKS.find((l) => l.id === lookId);
  return look ? mapBlocksClip({ name: look.label, content: mapBlocksLookContent(look.id), lookId: look.id }) : null;
}

/** A clip of a saved preset (its whole wall). */
export function mapBlocksClipFromPreset(preset: MapBlocksUserPreset): VJClip {
  return mapBlocksClip({ name: preset.name, content: { ...preset.content, look: `user:${preset.id}` }, lookId: `user:${preset.id}` });
}

/** The Media Library / Map Blocks panel drag payload as a clip, or null. */
export function mapBlocksClipFromPayload(payload: { name?: unknown; mapBlocksContent?: unknown; mapBlocksLookId?: unknown }): VJClip | null {
  if (!payload.mapBlocksContent || typeof payload.mapBlocksContent !== 'object') return null;
  const lookId = typeof payload.mapBlocksLookId === 'string' && payload.mapBlocksLookId ? payload.mapBlocksLookId : null;
  const name = typeof payload.name === 'string' ? payload.name : 'Map Blocks';
  return mapBlocksClip({ name, content: payload.mapBlocksContent, lookId });
}

/** The Timeline clip motion that suits a clip's wall (for recording onto a row). */
export function mapBlocksClipTiming(content: MapBlocksContent) {
  return defaultClipTimingForBehavior(content.behavior);
}
