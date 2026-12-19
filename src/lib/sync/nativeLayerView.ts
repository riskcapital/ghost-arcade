/**
 * The Interactive Studio's picture of its own layer, zero copy.
 *
 * The core copies the layer's source, as it just drew it for the output, into
 * a shared GPU texture (its layer view); main hands that texture to this
 * window and the preload gives out a VideoFrame of it per draw. Drawing that
 * frame is a GPU-to-GPU copy: the stage is simulated and rendered once, with
 * no readback, no JPEG and no second instance, and the editor shows every
 * frame the output does.
 *
 * Where the texture cannot be shared (no shared-texture API, Linux), the
 * painter answers null and the caller keeps the readback preview.
 */

interface LayerViewBridge {
  available: boolean;
  attach(force: boolean, layer: string | null): Promise<{ ok: boolean; unchanged?: boolean; stopped?: boolean; reason?: string } | null>;
  frame(kind: 'layer'): VideoFrame | null;
  detach(kind: 'layer'): void;
}

function bridge(): LayerViewBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as { simSharedTexture?: LayerViewBridge }).simSharedTexture;
  return b && b.available ? b : null;
}

export type LayerViewCanvas = Pick<HTMLCanvasElement, 'width' | 'height' | 'isConnected' | 'getContext'>;

export interface NativeLayerViewOptions {
  /** The layer the output draws the edited scene on ('' for none). */
  layerId: () => string;
  /** Whether the editor wants the picture now (open, on its page, the layer live). */
  live: () => boolean;
}

/** Attach attempts in a row before the painter gives up for this window. */
const MAX_FAILURES = 5;
/** How often a live view asks main whether the core replaced the texture (a resized layer). */
const RECHECK_MS = 1000;
/** Before the first frame: how soon to ask again. */
const RETRY_MS = 250;

export interface NativeLayerView {
  /** Draw the layer's current frame into `canvas`: true when drawn, false when
   *  not (yet), null when this window cannot share the texture (use the readback). */
  paint(canvas: LayerViewCanvas): boolean | null;
  /** Stop the core's layer view and let the texture go. */
  release(): void;
  /** Frames drawn (diagnostics and tests). */
  readonly frames: number;
}

export function createNativeLayerView(options: NativeLayerViewOptions, getBridge: () => LayerViewBridge | null = bridge): NativeLayerView {
  let watching = '';
  let attached = false;
  let attaching = false;
  let failures = 0;
  let nextAttach = 0;
  let frames = 0;
  const stop = () => {
    const b = getBridge();
    if (!b || !watching) return;
    watching = '';
    attached = false;
    b.detach('layer');
    void b.attach(false, null).catch(() => {});
  };
  return {
    get frames() {
      return frames;
    },
    release: stop,
    paint(canvas) {
      const b = getBridge();
      if (!b || failures >= MAX_FAILURES) return null;
      const id = options.layerId();
      if (!id || !options.live()) {
        stop();
        return false;
      }
      if (id !== watching) {
        if (watching) b.detach('layer');
        watching = id;
        attached = false;
        nextAttach = 0;
      }
      const now = performance.now();
      if (!attaching && now >= nextAttach) {
        attaching = true;
        nextAttach = now + (attached ? RECHECK_MS : RETRY_MS);
        void b.attach(!attached, id).then(
          (r) => {
            attaching = false;
            if (id !== watching) return;
            if (r?.ok) {
              attached = true;
              failures = 0;
            } else if (r?.reason !== 'layer view not drawn yet') {
              attached = false;
              failures += 1;
            }
          },
          () => {
            attaching = false;
            failures += 1;
          },
        );
      }
      if (!attached || !canvas.isConnected) return false;
      const frame = b.frame('layer');
      if (!frame) return false;
      try {
        const w = frame.displayWidth;
        const h = frame.displayHeight;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
        if (!ctx) return false;
        ctx.drawImage(frame, 0, 0);
        frames += 1;
        return true;
      } finally {
        frame.close();
      }
    },
  };
}
