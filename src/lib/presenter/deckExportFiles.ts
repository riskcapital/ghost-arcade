/**
 * Saving a deck's exports: the file is made (deckExport.ts), then saved where
 * the person picks (the desktop app) or downloaded (a browser).
 */
import { invoke, isDesktopApp } from '../bridge';
import { deckPowerPoint, deckPrintPage, deckWebPage, printPageSize } from './deckExport';
import { slideBackdropStillAt } from './deckThumbs';
import { deckVideoUrl } from './deckPage';
import type { PresentationDeck } from './deckTypes';

export type DeckExportKind = 'html' | 'pdf' | 'pdf-notes' | 'pptx';

const FORMATS: Record<DeckExportKind, { ext: string; filter: string; mime: string }> = {
  html: { ext: 'html', filter: 'Web page', mime: 'text/html' },
  pdf: { ext: 'pdf', filter: 'PDF', mime: 'application/pdf' },
  'pdf-notes': { ext: 'pdf', filter: 'PDF', mime: 'application/pdf' },
  pptx: { ext: 'pptx', filter: 'PowerPoint', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
};

function fileName(deck: PresentationDeck, kind: DeckExportKind): string {
  const base = (deck.name || 'Presentation').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Presentation';
  return `${base}${kind === 'pdf-notes' ? ' (notes)' : ''}.${FORMATS[kind].ext}`;
}

/** A picture PowerPoint can open: PNG and JPEG as they are; others drawn again as PNG. */
async function officePicture(src: string): Promise<string | null> {
  if (/^data:image\/(png|jpeg);/.test(src)) return src;
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 1;
    canvas.height = img.naturalHeight || 1;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

async function save(name: string, kind: DeckExportKind, content: string | Uint8Array): Promise<'saved' | 'canceled'> {
  const format = FORMATS[kind];
  if (isDesktopApp) {
    const picked = await invoke<{ canceled: boolean; filePath: string | null }>('save_project_dialog', {
      title: 'Export presentation',
      defaultPath: name,
      filters: [{ name: format.filter, extensions: [format.ext] }],
    });
    if (picked.canceled || !picked.filePath) return 'canceled';
    const r = typeof content === 'string'
      ? await invoke<{ success: boolean; error?: string }>('save_file_text', { path: picked.filePath, content })
      : await invoke<{ success: boolean; error?: string }>('save_file_bytes', { path: picked.filePath, bytes: content });
    if (!r?.success) throw new Error(r?.error || 'The file could not be saved.');
    return 'saved';
  }
  const blob = new Blob([content as BlobPart], { type: format.mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'saved';
}

/** The deck's videos, read for a PowerPoint file. Very large ones are left as their name. */
const VIDEO_LIMIT = 300 * 1024 * 1024;
/** All the videos in one web page, as text (base64 is a third bigger than the files). */
const WEB_VIDEO_LIMIT = 200 * 1024 * 1024;
async function officeVideos(deck: PresentationDeck): Promise<Map<string, { data: string; extn: string }>> {
  const out = new Map<string, { data: string; extn: string }>();
  for (const s of deck.slides) for (const e of s.elements) {
    if (e.kind !== 'video') continue;
    try {
      const res = await fetch(deckVideoUrl(e.src));
      if (!res.ok) continue;
      const size = Number(res.headers.get('content-length') || 0);
      if (size > VIDEO_LIMIT) { res.body?.cancel().catch(() => {}); continue; }
      const blob = await res.blob();
      if (blob.size > VIDEO_LIMIT) continue;
      const extn = (e.src.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
      const mime = extn === 'mov' ? 'video/quicktime' : extn === 'webm' ? 'video/webm' : 'video/mp4';
      const b64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
      out.set(e.id, { data: `${mime};base64,${b64}`, extn });
    } catch { /* the file is not here: its name goes in instead */ }
  }
  return out;
}

/** Make and save one export of a deck. */
export async function exportDeck(deck: PresentationDeck, kind: DeckExportKind): Promise<'saved' | 'canceled'> {
  const name = fileName(deck, kind);
  if (kind === 'html') {
    // Videos go inside the page, up to a size a browser opens comfortably.
    const read = await officeVideos(deck);
    const videos = new Map<string, string>();
    let size = 0;
    for (const [id, v] of read) {
      if (size + v.data.length > WEB_VIDEO_LIMIT) continue;
      size += v.data.length;
      videos.set(id, `data:${v.data}`);
    }
    return save(name, kind, deckWebPage(deck, videos));
  }
  if (kind === 'pptx') {
    const stills = deck.slides.map((_s, i) => slideBackdropStillAt(deck, i, 1920));
    const pictures = new Map<string, string>();
    for (const s of deck.slides) for (const e of s.elements) {
      if (e.kind !== 'image') continue;
      const pic = await officePicture(e.src);
      if (pic) pictures.set(e.id, pic);
    }
    const videos = await officeVideos(deck);
    return save(name, kind, await deckPowerPoint(deck, { stills, pictures, videos }));
  }
  if (!isDesktopApp) throw new Error('PDF export needs the desktop app.');
  const notes = kind === 'pdf-notes';
  const size = printPageSize(deck, notes);
  const stills = deck.slides.map((_s, i) => slideBackdropStillAt(deck, i, size.width));
  const html = deckPrintPage(deck, stills, { notes });
  type Printed = { ok: boolean; bytes?: Uint8Array; error?: string };
  const r: Printed = await invoke<Printed>('deck_print_pdf', { html, width: size.width, height: size.height })
    .catch((err): Printed => ({ ok: false, error: /not allowed|No handler/i.test(String(err)) ? 'Restart Ghost Arcade once to turn on PDF export.' : String(err?.message || err) }));
  if (!r.ok || !r.bytes) throw new Error(r.error || 'The PDF could not be made.');
  return save(name, kind, r.bytes);
}
