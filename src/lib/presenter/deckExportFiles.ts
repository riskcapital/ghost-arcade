/**
 * Saving a deck's exports: the file is made (deckExport.ts), then saved where
 * the person picks (the desktop app) or downloaded (a browser).
 */
import { invoke, isDesktopApp } from '../bridge';
import { deckPowerPoint, deckPrintPage, deckWebPage, printPageSize } from './deckExport';
import { slideBackdropStillAt } from './deckThumbs';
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

/** Make and save one export of a deck. */
export async function exportDeck(deck: PresentationDeck, kind: DeckExportKind): Promise<'saved' | 'canceled'> {
  const name = fileName(deck, kind);
  if (kind === 'html') return save(name, kind, deckWebPage(deck));
  if (kind === 'pptx') {
    const stills = deck.slides.map((_s, i) => slideBackdropStillAt(deck, i, 1920));
    const pictures = new Map<string, string>();
    for (const s of deck.slides) for (const e of s.elements) {
      if (e.kind !== 'image') continue;
      const pic = await officePicture(e.src);
      if (pic) pictures.set(e.id, pic);
    }
    return save(name, kind, await deckPowerPoint(deck, { stills, pictures }));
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
