/**
 * The media library of the iPad pro workspace: what each tab holds, search, and the cost badge on
 * every visual. Pure, so the counts and filters are tested without a page.
 */
import type { MobileShader } from '../../standaloneShaderList';
import type { Clip } from '../model';
import type { SurfaceChoice } from '../surfaceClips';
import { mobileHeavyShaderPaths, mobileShaderBudgets } from '../shaderPerformance';
import gpuCost from '../../../../../native-mobile/shader-gpu-cost.json';

export type LibraryTab = 'visuals' | 'voices' | 'media' | 'paintings';

/** A painting saved on this iPad, as the library lists it. */
export type LibraryPainting = { id: string; name: string; thumb: string };

/** How hard a visual works this iPad: Light, Medium or Heavy (drawn smaller on slower iPads). */
export type LibraryCost = 'L' | 'M' | 'XL';

export type LibraryItem = {
  key: string;
  name: string;
  kind: 'deck' | 'shader' | 'voice' | 'video' | 'image' | 'painting';
  choice: SurfaceChoice;
  shaderId?: string;
  clip?: Clip;
  /** A painting: its clip is added to the set when it is first placed. */
  paintingId?: string;
  cost?: LibraryCost;
  /** Moves with the music. */
  audio: boolean;
};

export const LIBRARY_TABS: { id: LibraryTab; label: string; icon: string }[] = [
  { id: 'visuals', label: 'Visuals', icon: 'fx' },
  { id: 'voices', label: 'Audio voices', icon: 'wave' },
  { id: 'media', label: 'Your media', icon: 'camera' },
  { id: 'paintings', label: 'Paintings', icon: 'paint' },
];

/** Time of one 1280 × 720 frame on the bench Mac, by shader path (native-mobile/shader-gpu-cost.json). */
const MEASURED: Record<string, number> = (gpuCost as { ms: Record<string, number> }).ms;

/**
 * The cost badge of a library shader. Measured frame time ranks it (the numbers come from a Mac, so
 * only the order matters); a shader with a mobile budget is never Light; a heavy one is always Heavy.
 */
export function shaderCost(path: string): LibraryCost {
  if (mobileHeavyShaderPaths.has(path)) return 'XL';
  const ms = MEASURED[path];
  const budgeted = path in mobileShaderBudgets;
  if (ms === undefined) return budgeted ? 'M' : 'L';
  if (ms > 3) return 'XL';
  if (ms > 0.6 || budgeted) return 'M';
  return 'L';
}

export const COST_NAMES: Record<LibraryCost, string> = { L: 'Light', M: 'Medium', XL: 'Heavy' };

const matches = (name: string, query: string) => !query.trim() || name.toLowerCase().includes(query.trim().toLowerCase());

const DECK: LibraryItem = { key: 'deck', name: 'Deck mix', kind: 'deck', choice: { deck: true }, audio: false };

function shaderItem(s: MobileShader): LibraryItem {
  const voice = s.category === 'voices' || !!s.voice;
  return { key: `shader:${s.id}`, name: s.name, kind: voice ? 'voice' : 'shader', choice: { shader: s.id }, shaderId: s.id, cost: shaderCost(s.path), audio: voice || s.audioNative };
}

function mediaItem(clip: Clip): LibraryItem {
  return { key: `clip:${clip.id}`, name: clip.name, kind: clip.kind === 'video' ? 'video' : 'image', choice: { clip: clip.id }, clip, audio: false };
}

/** The clip a painting plays as (the same id the studio gives it when it goes on a surface). */
export const paintingClipOf = (p: LibraryPainting): Clip => ({ id: `painting-${p.id}`.slice(0, 120), name: p.name, kind: 'painting', paintingId: p.id, ...(p.thumb ? { thumbnail: p.thumb } : {}) });

function paintingItem(p: LibraryPainting): LibraryItem {
  const clip = paintingClipOf(p);
  return { key: `painting:${p.id}`, name: p.name, kind: 'painting', choice: { clip: clip.id }, clip, paintingId: p.id, audio: false };
}

/**
 * The tiles of one tab, searched by name. Visuals start with Deck mix (whatever plays in Play) so a
 * surface can always go back to the deck; voices are the Music Studio visuals that follow a sound.
 */
export function libraryItems(tab: LibraryTab, shaders: MobileShader[], media: Clip[], query = '', paintings: LibraryPainting[] = []): LibraryItem[] {
  if (tab === 'paintings') return paintings.filter((p) => matches(p.name, query)).map(paintingItem);
  if (tab === 'media') return media.filter((c) => (c.kind === 'video' || c.kind === 'image') && !c.copyOf && matches(c.name, query)).map(mediaItem);
  const voices = tab === 'voices';
  const list = shaders.filter((s) => (s.category === 'voices' || !!s.voice) === voices && matches(s.name, query)).map(shaderItem);
  return voices || !matches(DECK.name, query) ? list : [DECK, ...list];
}

/** How many tiles each tab holds (without search), for the tab labels. */
export function libraryCounts(shaders: MobileShader[], media: Clip[], paintings: LibraryPainting[] = []): Record<LibraryTab, number> {
  const voices = shaders.filter((s) => s.category === 'voices' || !!s.voice).length;
  return { visuals: shaders.length - voices, voices, media: media.filter((c) => (c.kind === 'video' || c.kind === 'image') && !c.copyOf).length, paintings: paintings.length };
}

/** True when an item is what the surface shows now. */
export function isCurrentItem(item: LibraryItem, surface: { clipId?: string } | undefined, clips: Clip[]): boolean {
  if (!surface) return false;
  if (item.kind === 'deck') return !surface.clipId;
  const clip = surface.clipId ? clips.find((c) => c.id === surface.clipId) : undefined;
  if (!clip) return false;
  if (item.clip) return item.clip.id === (clip.copyOf ?? clip.id); // a surface's own copy counts as its source
  return clip.kind === 'shader' && !clip.assetId && clip.shaderId === item.shaderId;
}
