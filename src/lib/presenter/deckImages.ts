/**
 * Pictures for decks: a chosen file resized and kept in the deck as a data
 * URL, so the deck plays anywhere without the original file.
 */
import { getPathForFile } from '$lib/bridge';

/** A picture file as a data URL whose long side is at most maxEdge. */
export async function pictureFileToDataUrl(file: File, maxEdge = 1920): Promise<string> {
  if (isSvg(file)) return svgFileToDataUrl(file, maxEdge);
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

/** A picture already in a data URL (one from a PowerPoint), resized the same way. */
export async function shrinkPicture(src: string, maxEdge = 1920): Promise<string> {
  const blob = await (await fetch(src)).blob();
  const ext = blob.type.split('/')[1]?.replace('svg+xml', 'svg') ?? 'png';
  return pictureFileToDataUrl(new File([blob], `picture.${ext}`, { type: blob.type }), maxEdge);
}

export function isSvg(file: File): boolean {
  return file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
}

/**
 * An SVG (a logo, usually) drawn at a good size and kept as a picture, so it
 * stays sharp and never carries scripts into the deck.
 */
async function svgFileToDataUrl(file: File, maxEdge: number): Promise<string> {
  const url = URL.createObjectURL(new Blob([await file.text()], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w0 = img.naturalWidth || 1024;
    const h0 = img.naturalHeight || 1024;
    const scale = Math.min(maxEdge, 1600) / Math.max(w0, h0);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not read the picture.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const webp = canvas.toDataURL('image/webp', 0.92);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Ask for a picture file. Resolves null when the person cancels. */
export function choosePictureFile(): Promise<File | null> {
  return chooseFile('image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml,.svg');
}

/**
 * A video file the user picks, as its path on this computer (the app may
 * read a file the user picked). Null when cancelled; an error when the file
 * has no path (outside the desktop app).
 */
export async function chooseVideoFile(): Promise<{ path: string; name: string } | null> {
  const file = await chooseFile('video/mp4,video/webm,video/quicktime,.mp4,.m4v,.mov,.webm,.mkv');
  if (!file) return null;
  const path = getPathForFile(file);
  if (!path) throw new Error('Videos can be added in the Ghost Arcade app, from a file on this computer.');
  return { path, name: file.name };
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
