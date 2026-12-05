/**
 * Dropping .svg files on the canvas or the layer list makes SVG layers, one
 * per file, named after the file. A file that is not a usable SVG says so in
 * a toast instead of leaving a blank layer.
 *
 * Installed once on the window (capture phase), so the canvas and the layer
 * list need no handlers of their own. Drop zones that already take a file
 * for the selected layer (a media layer's source, the SVG panel's artwork)
 * keep doing that: drops inside them are left alone.
 */
import { get } from 'svelte/store';
import { project } from '../stores/layers';
import { showToast } from '../stores/errorToast';
import { isUsableSvgSource } from './svgSourceCheck';

/** Where a dropped .svg makes a new layer. */
export const SVG_DROP_AREAS = '.viewport, .layer-panel';
/** Zones inside those areas that take a dropped file for the selected layer. */
export const SVG_DROP_EXCLUDED = '.media-drop-zone, .source-area, input, textarea, [contenteditable="true"]';

type FileLike = { name: string; type?: string; text(): Promise<string> };
type TransferItemLike = { kind: string; type: string };
type TransferLike = {
  files?: ArrayLike<FileLike> | null;
  items?: ArrayLike<TransferItemLike> | null;
  types?: ArrayLike<string> | null;
  dropEffect?: string;
};

export function isSvgFile(file: { name: string; type?: string }): boolean {
  return file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
}

/** The .svg files in a drop, in order. */
export function svgFilesIn(transfer: TransferLike | null | undefined): FileLike[] {
  const files = transfer?.files;
  if (!files) return [];
  return Array.from(files).filter(isSvgFile);
}

/**
 * During a drag only the items' types are known (not names). True when an
 * item is an SVG file, so the drop zone lights up only for SVGs and other
 * files keep their current handling.
 */
export function dragCarriesSvg(transfer: TransferLike | null | undefined): boolean {
  const items = transfer?.items;
  if (!items) return false;
  return Array.from(items).some((item) => item.kind === 'file' && item.type === 'image/svg+xml');
}

/** Whether `target` is a place where a dropped .svg makes a layer. */
export function isSvgDropTarget(target: EventTarget | null): boolean {
  const el = target as Element | null;
  if (!el || typeof el.closest !== 'function') return false;
  return !!el.closest(SVG_DROP_AREAS) && !el.closest(SVG_DROP_EXCLUDED);
}

const layerNameOf = (fileName: string) => fileName.replace(/\.svg$/i, '').trim() || undefined;

/**
 * Make one SVG layer per usable file. Returns the new layers' ids. Files
 * that are not SVGs the layer can show get a toast and no layer.
 */
export async function addSvgLayersFromFiles(files: FileLike[]): Promise<string[]> {
  const made: string[] = [];
  for (const file of files) {
    let text = '';
    try {
      text = await file.text();
    } catch (err) {
      console.error('Failed to read SVG:', err);
    }
    if (!isUsableSvgSource(text)) {
      showToast(`${file.name} is not a valid SVG file.`, 'error');
      continue;
    }
    const before = get(project).selectedLayerId;
    project.addSVGLayer(layerNameOf(file.name));
    const id = get(project).selectedLayerId;
    // addSVGLayer refuses while the native renderer is not ready for SVG
    // layers (it says so itself); nothing more to do then.
    if (!id || id === before) break;
    project.setSVGSource(id, text);
    made.push(id);
  }
  return made;
}

/** Listen for .svg drops on the window. Returns the uninstaller. */
export function installSvgFileDrop(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
  const onDragOver = (event: Event) => {
    const e = event as DragEvent;
    if (!isSvgDropTarget(e.target) || !dragCarriesSvg(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (event: Event) => {
    const e = event as DragEvent;
    if (!isSvgDropTarget(e.target)) return;
    const files = svgFilesIn(e.dataTransfer);
    if (!files.length) return;
    // Ours: the canvas and the layer rows have nothing to do with a file.
    e.preventDefault();
    e.stopPropagation();
    void addSvgLayersFromFiles(files);
  };
  target.addEventListener('dragover', onDragOver, true);
  target.addEventListener('drop', onDrop, true);
  return () => {
    target.removeEventListener('dragover', onDragOver, true);
    target.removeEventListener('drop', onDrop, true);
  };
}
