/**
 * Stage lines: one painting over the whole output (Ghost Arcade Pro), so a line drawn across
 * several surfaces carries across them. It is painted in the Paint studio at the output's size, on
 * a guide of the surfaces' outlines (the reference photo), and goes to the projector as it is drawn.
 */
import type { Surface } from '../../model';
import { surfaceOutline } from '../../mapping/surfaceShape';
import { newLayer, newPaintDoc, type PaintDoc } from './paintDoc';

export const STAGE_LINES_NAME = 'Stage lines';

/** A new lines painting at the output's size. */
export function newStageLines(width: number, height: number): PaintDoc {
  const doc = newPaintDoc(STAGE_LINES_NAME, Math.round(width), Math.round(height));
  return { ...doc, layers: [newLayer('Lines')] };
}

/** The surfaces' outlines, numbered, on black: what the lines are traced over. */
export async function surfaceGuide(surfaces: readonly Surface[], width: number, height: number): Promise<Blob> {
  const k = Math.min(1, 1920 / Math.max(width, height));
  const w = Math.max(64, Math.round(width * k)), h = Math.max(64, Math.round(height * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d')!;
  x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  x.lineJoin = 'round';
  surfaces.forEach((s, i) => {
    if (!s.enabled) return;
    const pts = surfaceOutline(s);
    if (pts.length < 3) return;
    x.beginPath();
    pts.forEach((p, j) => (j ? x.lineTo(p.x * w, p.y * h) : x.moveTo(p.x * w, p.y * h)));
    x.closePath();
    x.fillStyle = 'rgba(90, 120, 170, 0.28)'; x.fill();
    x.strokeStyle = 'rgba(160, 200, 255, 0.9)'; x.lineWidth = Math.max(2, w / 640); x.stroke();
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length * w, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length * h;
    x.fillStyle = 'rgba(200, 225, 255, 0.85)'; x.font = `600 ${Math.round(h / 22)}px system-ui, sans-serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(s.name || `Surface ${i + 1}`, cx, cy);
  });
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('The surface guide could not be drawn.'))), 'image/png'));
}
