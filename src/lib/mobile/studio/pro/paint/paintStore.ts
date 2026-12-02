/**
 * Where paintings are kept on this iPad: each painting as JSON in the media store (IndexedDB, it can
 * be megabytes of Pencil samples), and a small index (name, date, thumbnail) in localStorage for the
 * Paint studio's home.
 */
import { deleteAssets, getAsset, putAsset } from '../../assets';
import { normalizePaintDoc, type PaintDoc } from './paintDoc';

export type PaintingInfo = { id: string; name: string; updated: number; thumb: string; strokes: number };
const INDEX = 'ga-pro-paintings-v1';
const assetId = (id: string) => `painting-${id}`;
/** A painting's reference photo, in the media store. */
export const referenceAssetId = (id: string) => `painting-ref-${id}`;

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const store = (): Store | undefined => {
  try { return (globalThis as { localStorage?: Store }).localStorage; } catch { return undefined; }
};

export function listPaintings(): PaintingInfo[] {
  try {
    const raw = JSON.parse(store()?.getItem(INDEX) ?? '[]');
    return (Array.isArray(raw) ? raw : []).filter((p) => p && typeof p.id === 'string').map((p) => ({
      id: p.id, name: String(p.name || 'Painting').slice(0, 80), updated: Number(p.updated) || 0,
      thumb: typeof p.thumb === 'string' && p.thumb.startsWith('data:image/') ? p.thumb : '', strokes: Number(p.strokes) || 0,
    })).sort((a, b) => b.updated - a.updated);
  } catch { return []; }
}

function writeIndex(list: PaintingInfo[]) {
  try { store()?.setItem(INDEX, JSON.stringify(list.slice(0, 200))); } catch { /* full: the painting itself is still saved */ }
}

export async function savePainting(doc: PaintDoc, thumb = ''): Promise<void> {
  await putAsset(assetId(doc.id), new Blob([JSON.stringify(doc)], { type: 'application/json' }));
  const list = listPaintings().filter((p) => p.id !== doc.id);
  const old = listPaintings().find((p) => p.id === doc.id);
  list.unshift({ id: doc.id, name: doc.name, updated: Date.now(), thumb: thumb || old?.thumb || '', strokes: doc.layers.reduce((n, l) => n + l.strokes.length, 0) });
  writeIndex(list);
}

export async function loadPainting(id: string): Promise<PaintDoc | null> {
  const blob = await getAsset(assetId(id));
  if (!blob) return null;
  try { return normalizePaintDoc(JSON.parse(await blob.text())); } catch { return null; }
}

export async function deletePainting(id: string): Promise<void> {
  await deleteAssets([assetId(id), referenceAssetId(id)]);
  writeIndex(listPaintings().filter((p) => p.id !== id));
}

/** The asset ids paintings use (the media store's clean-up keeps them). */
export const paintingAssetIds = () => new Set(listPaintings().flatMap((p) => [assetId(p.id), referenceAssetId(p.id)]));

/** A photo for a painting's reference layer, made smaller (at most 2560 px) and stored as JPEG. */
export async function saveReference(id: string, file: Blob): Promise<void> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 2560 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('The photo could not be read.'))), 'image/jpeg', 0.88));
  await putAsset(referenceAssetId(id), blob);
}
export const loadReference = (id: string) => getAsset(referenceAssetId(id));
export const deleteReference = (id: string) => deleteAssets([referenceAssetId(id)]);
