import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  NATIVE_PREVIEW_IDLE_PAUSE_MS,
  NATIVE_PREVIEW_INPUT_HOLD_MS,
  isPreviewWakeInput,
  shouldParkPreview,
} = require('../../../electron/native-preview-idle.cjs');

describe('native preview idle parking', () => {
  it('parks once the core frame has been still and there was no recent input', () => {
    expect(shouldParkPreview({ textureFrameChanged: false, staleForMs: NATIVE_PREVIEW_IDLE_PAUSE_MS + 1, sinceInputMs: Infinity })).toBe(true);
  });

  it('never parks on a new frame or before the idle delay', () => {
    expect(shouldParkPreview({ textureFrameChanged: true, staleForMs: 60_000, sinceInputMs: Infinity })).toBe(false);
    expect(shouldParkPreview({ textureFrameChanged: false, staleForMs: NATIVE_PREVIEW_IDLE_PAUSE_MS, sinceInputMs: Infinity })).toBe(false);
  });

  it('keeps the display link up for a while after editor input', () => {
    const stale = NATIVE_PREVIEW_IDLE_PAUSE_MS + 500;
    expect(shouldParkPreview({ textureFrameChanged: false, staleForMs: stale, sinceInputMs: 100 })).toBe(false);
    expect(shouldParkPreview({ textureFrameChanged: false, staleForMs: stale, sinceInputMs: NATIVE_PREVIEW_INPUT_HOLD_MS })).toBe(false);
    expect(shouldParkPreview({ textureFrameChanged: false, staleForMs: stale, sinceInputMs: NATIVE_PREVIEW_INPUT_HOLD_MS + 1 })).toBe(true);
  });

  it('treats an unknown input time as long ago', () => {
    expect(shouldParkPreview({ textureFrameChanged: false, staleForMs: 5000, sinceInputMs: Number.NaN })).toBe(true);
  });
});

describe('native preview wake input', () => {
  it('wakes on presses, keys, the wheel and touches', () => {
    for (const type of ['mouseDown', 'pointerDown', 'keyDown', 'rawKeyDown', 'mouseWheel', 'touchStart', 'touchMove']) {
      expect(isPreviewWakeInput({ type })).toBe(true);
    }
  });

  it('wakes on a drag but not a bare hover', () => {
    expect(isPreviewWakeInput({ type: 'mouseMove', modifiers: ['leftbuttondown'] })).toBe(true);
    expect(isPreviewWakeInput({ type: 'pointerMove', modifiers: ['shift', 'rightbuttondown'] })).toBe(true);
    expect(isPreviewWakeInput({ type: 'mouseMove', modifiers: [] })).toBe(false);
    expect(isPreviewWakeInput({ type: 'mouseMove' })).toBe(false);
  });

  it('ignores releases and other events', () => {
    for (const type of ['mouseUp', 'keyUp', 'mouseEnter', 'mouseLeave', 'char', undefined]) {
      expect(isPreviewWakeInput({ type })).toBe(false);
    }
    expect(isPreviewWakeInput(null)).toBe(false);
  });
});
