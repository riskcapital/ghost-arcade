/**
 * "Show cursor on output" when the render core draws the Live Output window.
 *
 * The browser output window drew the cursor itself from the WebGPU canvas's
 * mouse position (outputSharedTexturePresenter). Under the native driver
 * neither exists, so this follows the mouse over the editor canvas and sends
 * the position and the style from settings to the core, which draws it on
 * the window's surface only (never into recordings, NDI or the LEDs).
 *
 * The editor canvas shows the picture before the Master Warp; the output
 * window shows it after, so the position is moved through the warp to land
 * on the same spot of the picture.
 */
import { settings } from '../stores/settings';
import { submitNativeRendererCommands, type RendererCommand } from '../api/native-renderer';
import { activeMasterWarp, masterWarpPoint, type MasterWarpLike } from '../wled/masterWarpPoints';

type CursorCommand = Extract<RendererCommand, { type: 'set_output_cursor' }>;

export interface CoreCursorInput {
  show: boolean;
  /** Mouse over the canvas, 0..1 from the top-left; null when off it. */
  at: { x: number; y: number } | null;
  style: CursorCommand['style'];
  size: number;
  thickness: number;
  color: string;
  opacity: number;
  warp: MasterWarpLike | null;
}

/** The command for a cursor state (pure, for tests). */
export function coreCursorCommand(input: CoreCursorInput): CursorCommand {
  if (!input.show || !input.at) return { type: 'set_output_cursor', visible: false };
  const warp = activeMasterWarp(input.warp);
  const point = warp ? masterWarpPoint(input.at, warp) : input.at;
  return {
    type: 'set_output_cursor',
    visible: true,
    x: point.x,
    y: point.y,
    style: input.style,
    size: input.size,
    thickness: input.thickness,
    color: input.color,
    opacity: input.opacity,
  };
}

/** Follow the mouse over `canvas()` and keep the core's cursor in step. Returns the teardown. */
export function startCoreOutputCursor(canvas: () => HTMLCanvasElement | null | undefined): () => void {
  let input: CoreCursorInput = {
    show: false, at: null, style: 'crosshair', size: 28, thickness: 2, color: '#ffffff', opacity: 0.85, warp: null,
  };
  let lastSent = '';
  let frame = 0;

  const send = () => {
    frame = 0;
    const command = coreCursorCommand(input);
    const json = JSON.stringify(command);
    if (json === lastSent) return;
    lastSent = json;
    void submitNativeRendererCommands([command]).catch(() => { lastSent = ''; });
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(send);
  };

  const onMove = (event: PointerEvent) => {
    if (!input.show) return;
    const el = canvas();
    const rect = el?.getBoundingClientRect();
    let at: CoreCursorInput['at'] = null;
    if (rect && rect.width > 0 && rect.height > 0) {
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) at = { x, y };
    }
    input = { ...input, at };
    schedule();
  };
  const onLeave = () => {
    input = { ...input, at: null };
    schedule();
  };

  const unsubscribe = settings.subscribe(s => {
    const out = s.output;
    input = {
      ...input,
      show: !!out?.outputShowCursor,
      style: out?.outputCursorStyle ?? 'crosshair',
      size: out?.outputCursorSize ?? 28,
      thickness: out?.outputCursorThickness ?? 2,
      color: out?.outputCursorColor ?? '#ffffff',
      opacity: out?.outputCursorOpacity ?? 0.85,
      warp: (out?.masterWarp ?? null) as MasterWarpLike | null,
      at: out?.outputShowCursor ? input.at : null,
    };
    schedule();
  });
  window.addEventListener('pointermove', onMove, { capture: true, passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);

  return () => {
    unsubscribe();
    window.removeEventListener('pointermove', onMove, { capture: true });
    document.documentElement.removeEventListener('pointerleave', onLeave);
    if (frame) cancelAnimationFrame(frame);
    if (lastSent && JSON.parse(lastSent).visible) {
      void submitNativeRendererCommands([{ type: 'set_output_cursor', visible: false }]).catch(() => {});
    }
  };
}
