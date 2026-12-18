/**
 * The desktop's output, small and a few times a second, for a paired iPad editing the mapping
 * (Ghost Arcade Pro's "Edit the desktop"): the iPad draws the outlines over the real picture.
 *
 * The iPad asks with `output_preview_request { on: true, width }` and repeats it every couple of
 * seconds while it is looking; the stream stops by itself a few seconds after the last ask (or on
 * `on: false`), so a closed or dropped iPad costs the desktop nothing. Frames go out as
 * `output_preview_frame { jpeg (base64), width, height }`, and a frame is skipped while the socket is
 * still sending the last one.
 */
import { isElectron } from '$lib/bridge';
import { NATIVE_ENGINE_ONLY } from '$lib/stores/settings';
import { acquireNativeCompositeMirror, type CompositeMirrorHandle } from './nativeCompositeMirror';

const EXPIRE_MS = 6000;
const FPS = 8;
const MAX_BUFFERED = 384 * 1024;

export const previewWidth = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(960, Math.max(160, v))) : 640);

type Send = (msg: Record<string, unknown>) => void;

let mirror: CompositeMirrorHandle | null = null;
let browserTimer: ReturnType<typeof setInterval> | null = null;
let expireTimer: ReturnType<typeof setTimeout> | null = null;
let out: HTMLCanvasElement | null = null;
let encoding = false;
let width = 640;
let socket: () => WebSocket | null = () => null;

function stop() {
  mirror?.release();
  mirror = null;
  if (browserTimer) clearInterval(browserTimer);
  browserTimer = null;
  if (expireTimer) clearTimeout(expireTimer);
  expireTimer = null;
}

/** Scale `src` to the asked width and send it as a JPEG, unless the last frame is still going out. */
function sendFrame(src: CanvasImageSource & { width: number; height: number }, send: Send) {
  const ws = socket();
  if (encoding || !ws || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_BUFFERED) return;
  if (!src.width || !src.height) return;
  const w = Math.min(width, src.width), h = Math.max(1, Math.round((w * src.height) / src.width));
  out ??= document.createElement('canvas');
  if (out.width !== w) out.width = w;
  if (out.height !== h) out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(src, 0, 0, w, h);
  encoding = true;
  out.toBlob(async (blob) => {
    try {
      if (!blob || !mirror && !browserTimer) return;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      send({ type: 'output_preview_frame', jpeg: btoa(bin), width: w, height: h });
    } finally {
      encoding = false;
    }
  }, 'image/jpeg', 0.62);
}

/** A paired iPad asked for (or stopped asking for) the output picture. */
export function handleOutputPreviewRequest(msg: { on?: unknown; width?: unknown }, getSocket: () => WebSocket | null) {
  socket = getSocket;
  const send: Send = (m) => { const ws = socket(); if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
  if (msg.on !== true) { stop(); return; }
  width = previewWidth(msg.width);
  if (expireTimer) clearTimeout(expireTimer);
  expireTimer = setTimeout(stop, EXPIRE_MS);
  // A new width while already streaming resizes the read, not just the send.
  if (mirror) mirror.update({ maxDim: Math.max(512, width) });
  if (mirror || browserTimer) return;
  if (isElectron && NATIVE_ENGINE_ONLY) {
    // The core's composited output (the browser canvas is only an underlay here).
    const m = acquireNativeCompositeMirror({ maxDim: Math.max(512, width), fps: FPS, onFrame: () => m && sendFrame(m.canvas, send) });
    mirror = m;
  } else {
    browserTimer = setInterval(() => {
      const c = (document.querySelector('canvas.main-canvas') || document.querySelector('.canvas-container canvas')) as HTMLCanvasElement | null;
      if (c) sendFrame(c, send);
    }, Math.round(1000 / FPS));
  }
}

/** The desktop's socket closed: nobody is looking any more. */
export const stopOutputPreview = stop;
