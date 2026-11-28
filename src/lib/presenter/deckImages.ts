/**
 * Pictures for decks: a chosen file resized and kept in the deck as a data
 * URL, so the deck plays anywhere without the original file.
 */

/** A picture file as a data URL whose long side is at most maxEdge. */
export async function pictureFileToDataUrl(file: File, maxEdge = 1920): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not read the picture.');
    ctx.drawImage(bitmap, 0, 0, w, h);
    // WebP keeps transparency and is small; JPEG where WebP is not written.
    const webp = canvas.toDataURL('image/webp', 0.86);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.88);
  } finally {
    bitmap.close();
  }
}

/** Ask for a picture file. Resolves null when the person cancels. */
export function choosePictureFile(): Promise<File | null> {
  return chooseFile('image/png,image/jpeg,image/webp,image/gif,image/avif');
}

export function chooseFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
