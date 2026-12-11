'use strict';

/**
 * When the editor preview's native pump may park, and what wakes it.
 *
 * The pump parks the display link once the core's frame counter has stopped
 * moving, so a still scene costs no presents. Parking used to happen 1 s after
 * the last new frame, and only the 250 ms bookkeeping tick could notice the
 * next one: the first change after a pause (dragging a handle on a still
 * image, nudging a value) reached the screen 250-500 ms late.
 *
 * Two rules close that gap without giving up the idle saving:
 *  - input in the editor (a press, a key, the wheel, a drag) restarts the
 *    display link at once, before the core has even rendered the change;
 *  - after input the link stays up for a few seconds, so a pause in the
 *    middle of an edit does not park it between two moves.
 */

/** The core frame counter has to be still for this long before parking. */
const NATIVE_PREVIEW_IDLE_PAUSE_MS = 1000;
/** After editor input the display link stays up at least this long. */
const NATIVE_PREVIEW_INPUT_HOLD_MS = 4000;

const WAKE_INPUT_TYPES = new Set([
  'mouseDown', 'pointerDown', 'mouseWheel', 'keyDown', 'rawKeyDown',
  'touchStart', 'gestureScrollBegin', 'gesturePinchBegin', 'gestureTapDown',
]);
const DRAG_INPUT_TYPES = new Set(['mouseMove', 'pointerMove']);
const BUTTON_MODIFIERS = ['leftbuttondown', 'middlebuttondown', 'rightbuttondown'];

/** Whether an Electron `input-event` should wake a parked preview. A bare
 *  hover does not: moving the mouse over the app is not an edit, and waking
 *  on it would keep the display link running whenever the pointer moves. */
function isPreviewWakeInput(inputEvent) {
  const type = inputEvent?.type;
  if (typeof type !== 'string') return false;
  if (WAKE_INPUT_TYPES.has(type)) return true;
  if (type === 'touchMove') return true;
  if (!DRAG_INPUT_TYPES.has(type)) return false;
  const modifiers = Array.isArray(inputEvent.modifiers) ? inputEvent.modifiers : [];
  return BUTTON_MODIFIERS.some(button => modifiers.includes(button));
}

/** Whether the pump should park its display link on this tick. */
function shouldParkPreview({ textureFrameChanged, staleForMs, sinceInputMs }) {
  if (textureFrameChanged) return false;
  if (!(staleForMs > NATIVE_PREVIEW_IDLE_PAUSE_MS)) return false;
  // No input yet (Infinity / NaN) counts as long ago.
  return !(sinceInputMs <= NATIVE_PREVIEW_INPUT_HOLD_MS);
}

module.exports = {
  NATIVE_PREVIEW_IDLE_PAUSE_MS,
  NATIVE_PREVIEW_INPUT_HOLD_MS,
  isPreviewWakeInput,
  shouldParkPreview,
};
