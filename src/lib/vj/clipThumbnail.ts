/**
 * A VJ cell's own picture: an image the user picks, or a grab of the clip as
 * it looks now (a clip built from a plain color and effects has no picture of
 * its own). Saved on the clip as a small JPEG data URL, so it travels with the
 * project like any other clip thumbnail.
 */
import { get } from 'svelte/store';
import { invoke, isDesktopApp } from '$lib/bridge';
import { vjClipLauncher, type VJClip, type VJDeck } from '$lib/stores/vjClipLauncher';

export const CLIP_THUMB_WIDTH = 320;
export const CLIP_THUMB_HEIGHT = 180;

/** Draw a picture into a 16:9 thumbnail, cropped to fill (like the cells show it). */
export function thumbnailFrom(source: CanvasImageSource, width: number, height: number): string | null {
  if (!(width > 0) || !(height > 0)) return null;
  const out = document.createElement('canvas');
  out.width = CLIP_THUMB_WIDTH;
  out.height = CLIP_THUMB_HEIGHT;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  const scale = Math.max(CLIP_THUMB_WIDTH / width, CLIP_THUMB_HEIGHT / height);
  const w = width * scale;
  const h = height * scale;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, CLIP_THUMB_WIDTH, CLIP_THUMB_HEIGHT);
  ctx.drawImage(source, (CLIP_THUMB_WIDTH - w) / 2, (CLIP_THUMB_HEIGHT - h) / 2, w, h);
  return out.toDataURL('image/jpeg', 0.85);
}

/** Ask for an image file and make it a thumbnail. Null when cancelled or unreadable. */
export function pickImageThumbnail(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      try {
        const bitmap = await createImageBitmap(file);
        const url = thumbnailFrom(bitmap, bitmap.width, bitmap.height);
        bitmap.close();
        resolve(url);
      } catch {
        resolve(null);
      }
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** The core layer a deck row plays on (vjClipLauncher builds these ids). */
export function vjRowLayerId(layerIndex: number, deck: VJDeck, crossfaderEnabled: boolean): string {
  return `vj-layer-${layerIndex}${crossfaderEnabled ? `-${deck}` : ''}`;
}

/** True while this clip is what its row is playing. */
export function clipIsPlaying(clip: VJClip, layerIndex: number, deck: VJDeck): boolean {
  const state = get(vjClipLauncher);
  const rows = deck === 'B' ? state.bankBLayerStates : state.layerStates;
  return !!state.isLive && rows?.[layerIndex]?.activeClip?.id === clip.id;
}

/**
 * The clip's row as the render core draws it, effects and all. Null when the
 * core has no frame for it (the clip is not playing, or this is not the
 * desktop app).
 */
export async function grabPlayingClip(layerIndex: number, deck: VJDeck): Promise<string | null> {
  if (!isDesktopApp) return null;
  const state = get(vjClipLauncher);
  try {
    const snap = await invoke('native_renderer_get_frame_snapshot', {
      layer_id: vjRowLayerId(layerIndex, deck, !!state.crossfaderEnabled),
      include_pixels: true,
      width: CLIP_THUMB_WIDTH * 2,
      height: CLIP_THUMB_HEIGHT * 2,
      max_dim: CLIP_THUMB_WIDTH * 2,
      encoding: 'jpeg',
      quality: 90,
      reply_bytes: true,
    }) as { width?: number; height?: number; jpeg_bytes?: Uint8Array; jpeg_b64?: string } | null;
    const bytes = snap?.jpeg_bytes ?? (snap?.jpeg_b64 ? Uint8Array.from(atob(snap.jpeg_b64), (c) => c.charCodeAt(0)) : null);
    if (!bytes) return null;
    const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
    const url = thumbnailFrom(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    return url;
  } catch {
    return null;
  }
}

/** Save a thumbnail on the clip in its cell. */
export function setClipThumbnail(layerIndex: number, columnIndex: number, deck: VJDeck, thumbnail: string): VJClip | null {
  const state = get(vjClipLauncher);
  const grid = deck === 'B' ? state.bankBClipGrid : state.clipGrid;
  const clip = grid?.[layerIndex]?.[columnIndex];
  if (!clip) return null;
  const next = { ...clip, thumbnail };
  vjClipLauncher.setClip(layerIndex, columnIndex, next, deck);
  return next;
}
